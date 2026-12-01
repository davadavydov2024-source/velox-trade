import { randomUUID, createHash } from "crypto";
import { put } from "@vercel/blob";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { dmChatId, postMessage, previewOf, isDmBlocked } from "@/lib/messenger/server";
import { ALLOWED_REACTIONS, MAX_MESSAGE_TEXT, MessageKind, MessengerAccount, MessengerChat } from "@/lib/messenger/types";
import { FedHttpError, PEER_ID, entitiesToMarkup, fedBytes, fedCall, fedEnabled, fedUpload, markupToEntities } from "@/lib/messenger/federationClient";

/**
 * Связь miligram ↔ Notify (личные диалоги, после взаимного подтверждения).
 *  federationLinks/{uid}__{notifyId}   — активная/отозванная связь
 *  federationRequests/{requestId}      — заявки (in: из Notify, out: из miligram), живут сутки
 *  federationMap/{chatId}__{notifyId}  — id сообщения Notify -> id (или несколько) наших сообщений; дедуп повторов
 *  federationOutbox/{eventId}          — исходящие события, которые не удалось доставить (повтор тем же eventId)
 * Собеседник из Notify показан в miligram «теневым» аккаунтом ntf_<id>, чат — обычный dm, поэтому весь интерфейс работает как есть.
 */

const db = () => adminDb();
export const shadowUid = (notifyId: string) => `ntf_${notifyId}`;
export const linkId = (uid: string, notifyId: string) => `${uid}__${notifyId}`;
const REQUEST_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FILE = 16 * 1024 * 1024;

export interface FedLink { uid: string; notifyId: string; chatId: string; requestId: string; status: "active" | "revoked"; createdAt: number; avatarHash?: string; bannerHash?: string; remoteAvatar?: string }
export interface FedRequest { uid: string; notifyId: string; direction: "in" | "out"; status: "pending" | "accepted" | "declined" | "expired"; createdAt: number; expiresAt: number }

// ---------- Связи ----------

export async function getLink(uid: string, notifyId: string): Promise<FedLink | null> {
  const s = await db().collection("federationLinks").doc(linkId(uid, notifyId)).get();
  return s.exists ? (s.data() as FedLink) : null;
}
export async function activeLink(uid: string, notifyId: string): Promise<FedLink | null> {
  const l = await getLink(uid, notifyId);
  return l?.status === "active" ? l : null;
}
export async function linksOf(uid: string): Promise<FedLink[]> {
  const s = await db().collection("federationLinks").where("uid", "==", uid).where("status", "==", "active").limit(50).get();
  return s.docs.map((d) => d.data() as FedLink);
}

/** Создаёт теневой аккаунт, чат и запись связи (идемпотентно), затем подтягивает профиль Notify и отдаёт свой. */
export async function activateLink(uid: string, notifyId: string, requestId: string): Promise<FedLink> {
  const sh = shadowUid(notifyId);
  const chatId = dmChatId(uid, sh);
  const now = Date.now();
  const accRef = db().collection("messengerAccounts").doc(sh);
  if (!(await accRef.get()).exists) {
    await accRef.set({ uid: sh, handle: `notify_${notifyId}`.slice(0, 24), displayName: `Notify ${notifyId}`, photoURL: null, bio: "", createdAt: now, lastSeenAt: 0, showLastSeen: false, banned: false } satisfies MessengerAccount);
  }
  const chatRef = db().collection("messengerChats").doc(chatId);
  const chatSnap = await chatRef.get();
  const fed = { peer: PEER_ID, notifyId };
  if (!chatSnap.exists) await chatRef.set({ type: "dm", members: [uid, sh], admins: [], createdBy: uid, updatedAt: now, readBy: {}, pinnedMessageIds: [], fed });
  else await chatRef.update({ fed });
  await db().collection("messengerUserChats").doc(uid).collection("chats").doc(chatId).set({ unread: 0 }, { merge: true });
  const link: FedLink = { uid, notifyId, chatId, requestId, status: "active", createdAt: now };
  const prev = await getLink(uid, notifyId);
  await db().collection("federationLinks").doc(linkId(uid, notifyId)).set(prev ? { ...prev, ...link, createdAt: prev.createdAt } : link);
  await syncRemoteProfile(uid, notifyId).catch((e) => console.error("federation profile read:", (e as Error)?.message));
  await pushProfile(uid).catch((e) => console.error("federation profile push:", (e as Error)?.message));
  return (await getLink(uid, notifyId))!;
}

/** Пользователь miligram запрашивает связь с аккаунтом Notify. */
export async function requestLink(uid: string, notifyId: string): Promise<"requested" | "linked"> {
  const existing = await activeLink(uid, notifyId);
  if (existing) return "linked";
  // Notify уже прислал нам заявку — это явное согласие обеих сторон
  const inc = await db().collection("federationRequests").where("uid", "==", uid).where("status", "==", "pending").limit(50).get();
  const theirs = inc.docs.find((d) => d.data().notifyId === notifyId && d.data().direction === "in" && d.data().expiresAt > Date.now());
  if (theirs) { await acceptRequest(uid, theirs.id); return "linked"; }
  const requestId = randomUUID();
  const now = Date.now();
  await db().collection("federationRequests").doc(requestId).set({ uid, notifyId, direction: "out", status: "pending", createdAt: now, expiresAt: now + REQUEST_TTL_MS } satisfies FedRequest);
  try {
    await fedCall("/links/request", { userId: notifyId, viewerId: uid, requestId }); // 202 без сведений о локальном аккаунте
  } catch (e) {
    await db().collection("federationRequests").doc(requestId).delete().catch(() => {});
    throw e;
  }
  return "requested";
}

/** Принять заявку, пришедшую из Notify (link.requested). */
export async function acceptRequest(uid: string, requestId: string): Promise<FedLink> {
  const ref = db().collection("federationRequests").doc(requestId);
  const r = (await ref.get()).data() as FedRequest | undefined;
  if (!r || r.uid !== uid || r.direction !== "in") throw new Error("Заявка не найдена");
  if (r.expiresAt < Date.now()) throw new Error("Заявка просрочена");
  await fedCall("/links/confirm", { userId: r.notifyId, viewerId: uid, confirmed: true, requestId });
  await ref.update({ status: "accepted" });
  return activateLink(uid, r.notifyId, requestId);
}

export async function declineRequest(uid: string, requestId: string): Promise<void> {
  const ref = db().collection("federationRequests").doc(requestId);
  const r = (await ref.get()).data() as FedRequest | undefined;
  if (!r || r.uid !== uid || r.direction !== "in") throw new Error("Заявка не найдена");
  await fedCall("/links/confirm", { userId: r.notifyId, viewerId: uid, confirmed: false, requestId }).catch((e) => { if (!(e instanceof FedHttpError && e.status === 404)) throw e; });
  await ref.update({ status: "declined" });
}

/** Отозвать согласие в miligram: confirmed:false с UUID текущей связи; доставка останавливается сразу. */
export async function revokeLink(uid: string, notifyId: string): Promise<void> {
  const link = await getLink(uid, notifyId);
  if (!link || link.status !== "active") return;
  await db().collection("federationLinks").doc(linkId(uid, notifyId)).update({ status: "revoked" }); // сначала стоп, потом сообщаем
  await fedCall("/links/confirm", { userId: notifyId, viewerId: uid, confirmed: false, requestId: link.requestId }).catch((e) => { if (!(e instanceof FedHttpError && e.status === 404)) console.error("federation revoke:", e?.message); });
}

/** Сверка исходящих заявок, если событие link.confirmed ещё не пришло. */
export async function reconcileOutgoing(uid: string): Promise<void> {
  const s = await db().collection("federationRequests").where("uid", "==", uid).where("status", "==", "pending").limit(20).get();
  for (const d of s.docs.filter((x) => x.data().direction === "out").slice(0, 3)) {
    const r = d.data() as FedRequest;
    if (r.expiresAt < Date.now()) { await d.ref.update({ status: "expired" }); continue; }
    try {
      const { data } = await fedCall<{ status?: string }>("/links/request/status", { userId: r.notifyId, viewerId: uid, requestId: d.id });
      if (data?.status === "accepted") { await d.ref.update({ status: "accepted" }); await activateLink(uid, r.notifyId, d.id); }
      else if (data?.status === "declined") await d.ref.update({ status: "declined" });
    } catch (e) { console.error("federation status:", (e as Error)?.message); }
  }
}

// ---------- Профили ----------

/** Профиль собеседника из Notify -> теневой аккаунт (имя, описание, аватар, «в сети»). */
export async function syncRemoteProfile(uid: string, notifyId: string): Promise<void> {
  const { data } = await fedCall<{ profile?: Record<string, any>; media?: Record<string, boolean> }>("/profiles/read", { userId: notifyId, viewerId: uid });
  const p = data?.profile;
  if (!p) return;
  const upd: Record<string, unknown> = { displayName: String(p.nickname || `Notify ${notifyId}`).slice(0, 64), bio: String(p.about ?? "").slice(0, 512) };
  const seen = typeof p.lastSeenAt === "string" ? Date.parse(p.lastSeenAt) : NaN;
  upd.showLastSeen = !!(p.online || Number.isFinite(seen) || p.lastSeenApprox);
  upd.lastSeenAt = p.online ? Date.now() : Number.isFinite(seen) ? seen : 0;
  const link = await getLink(uid, notifyId);
  if (p.avatarAssetId && p.avatarAssetId !== link?.remoteAvatar && data.media?.avatar !== false) {
    try {
      const bytes = await fedBytes("/profiles/media/read", { userId: notifyId, viewerId: uid, field: "avatar" });
      upd.photoURL = await storeBytes(shadowUid(notifyId), `avatar-${String(p.avatarAssetId).slice(0, 40)}`, bytes);
      await db().collection("federationLinks").doc(linkId(uid, notifyId)).set({ remoteAvatar: p.avatarAssetId }, { merge: true });
    } catch (e) { console.error("federation avatar:", (e as Error)?.message); }
  } else if (!p.avatarAssetId) upd.photoURL = null;
  await db().collection("messengerAccounts").doc(shadowUid(notifyId)).set(upd, { merge: true });
}

const approx = (ms: number) => { const d = (Date.now() - ms) / 86_400_000; return d < 3 ? "recently" : d < 7 ? "week" : d < 30 ? "month" : "long"; };

/** Свой профиль miligram -> Notify, для каждого подтверждённого собеседника (с учётом приватности «был(а) в сети»). */
export async function pushProfile(uid: string): Promise<void> {
  if (!fedEnabled()) return;
  const links = await linksOf(uid);
  if (!links.length) return;
  const acc = (await db().collection("messengerAccounts").doc(uid).get()).data() as MessengerAccount | undefined;
  if (!acc || acc.banned) return;
  const hide = acc.showLastSeen === false;
  const profile: Record<string, unknown> = {
    nickname: acc.displayName.slice(0, 64),
    username: acc.handle.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 64),
    about: (acc.bio ?? "").slice(0, 512),
    verified: !!acc.verified,
    online: !hide && Date.now() - (acc.lastSeenAt ?? 0) <= 90_000,
    lastSeenAt: hide || !acc.lastSeenAt ? null : new Date(acc.lastSeenAt).toISOString(),
    lastSeenApprox: hide || !acc.lastSeenAt ? null : approx(acc.lastSeenAt),
    statusEmoji: acc.status?.kind === "emoji" ? acc.status.emoji : null,
    avatarAssetId: null, bannerAssetId: null, statusAssetId: null,
  };
  for (const l of links) {
    try {
      const body = { ...profile };
      const patch: Record<string, string> = {};
      for (const [field, url, hashKey, assetField] of [["avatar", acc.photoURL, "avatarHash", "avatarAssetId"], ["banner", acc.bannerURL, "bannerHash", "bannerAssetId"]] as const) {
        if (!url) continue;
        const hash = createHash("sha1").update(url).digest("hex").slice(0, 20);
        const assetId = `${field}-${hash}`;
        if ((l as any)[hashKey] !== hash) { await uploadFromUrl(l.notifyId, uid, assetId, url); patch[hashKey] = hash; }
        body[assetField] = assetId;
      }
      await fedCall("/profiles/update", { userId: l.notifyId, viewerId: uid, profile: body });
      if (Object.keys(patch).length) await db().collection("federationLinks").doc(linkId(uid, l.notifyId)).set(patch, { merge: true });
    } catch (e) { console.error("federation profile update:", (e as Error)?.message); }
  }
}

const touched = new Map<string, number>();
/** Дёшево вызывается из presence/profile: не чаще раза в минуту на аккаунт (на экземпляр сервера). */
export function touchProfile(uid: string): void {
  if (!fedEnabled()) return;
  const now = Date.now();
  if (now - (touched.get(uid) ?? 0) < 60_000) return;
  touched.set(uid, now);
  void pushProfile(uid).catch(() => {});
}

// ---------- Файлы ----------

async function storeBytes(ownerUid: string, name: string, bytes: Buffer, contentType?: string): Promise<string> {
  const res = await put(`messenger/${ownerUid}/${name}`, bytes, { access: "public", addRandomSuffix: true, ...(contentType ? { contentType } : {}) });
  return res.url;
}

async function uploadFromUrl(notifyId: string, uid: string, assetId: string, url: string): Promise<{ size: number; mime: string }> {
  const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`файл недоступен (${r.status})`);
  const bytes = Buffer.from(await r.arrayBuffer());
  if (bytes.length > MAX_FILE) throw new Error("файл больше 16 МиБ");
  await fedUpload(notifyId, uid, assetId, bytes);
  return { size: bytes.length, mime: r.headers.get("content-type")?.split(";")[0] || "application/octet-stream" };
}

function sniff(b: Buffer): { ext: string; mime: string } | null {
  const h = (s: string, o = 0) => b.subarray(o, o + s.length).toString("latin1") === s;
  if (b[0] === 0x89 && h("PNG", 1)) return { ext: "png", mime: "image/png" };
  if (b[0] === 0xff && b[1] === 0xd8) return { ext: "jpg", mime: "image/jpeg" };
  if (h("GIF8")) return { ext: "gif", mime: "image/gif" };
  if (h("RIFF") && h("WEBP", 8)) return { ext: "webp", mime: "image/webp" };
  if (h("ftyp", 4)) return { ext: "mp4", mime: "video/mp4" };
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { ext: "webm", mime: "video/webm" };
  if (h("OggS")) return { ext: "ogg", mime: "audio/ogg" };
  if (h("RIFF") && h("WAVE", 8)) return { ext: "wav", mime: "audio/wav" };
  if (h("%PDF")) return { ext: "pdf", mime: "application/pdf" };
  return null;
}

// ---------- Входящие: Notify -> miligram ----------

interface FedEvent { type: string; eventId: string; senderId: string; recipientId: string; [k: string]: any }
type Ref = { origin?: string; id?: string } | null | undefined;

async function loadChatFor(uid: string, notifyId: string): Promise<{ chat: MessengerChat; sender: { uid: string; account: MessengerAccount } } | null> {
  if (!(await activeLink(uid, notifyId))) return null;
  const sh = shadowUid(notifyId);
  const [c, a] = await db().getAll(db().collection("messengerChats").doc(dmChatId(uid, sh)), db().collection("messengerAccounts").doc(sh));
  if (!c.exists || !a.exists) return null;
  return { chat: { id: c.id, ...c.data() } as MessengerChat, sender: { uid: sh, account: a.data() as MessengerAccount } };
}

const mapRef = (chatId: string, notifyId: string) => db().collection("federationMap").doc(`${chatId}__${notifyId}`);

/** Ссылка из события -> id нашего сообщения. origin "recipient" — id сервиса получателя (то есть наш), "sender" — id Notify. */
async function resolveRef(chat: MessengerChat, ref: Ref): Promise<string | null> {
  if (!ref || typeof ref.id !== "string" || !ref.id || ref.id.includes("/")) return null;
  if (ref.origin === "recipient") return (await db().collection("messengerChats").doc(chat.id).collection("messages").doc(ref.id).get()).exists ? ref.id : null;
  if (ref.origin === "sender") { const m = (await mapRef(chat.id, ref.id).get()).data(); return Array.isArray(m?.ids) && m!.ids[0] ? m!.ids[0] : null; }
  return null;
}

/** Ссылка на сообщение для исходящего события: наше сообщение — origin "sender", сообщение Notify — origin "recipient". */
function refForOutgoing(msg: FirebaseFirestore.DocumentData | undefined, msgId: string): { origin: string; id: string } | null {
  if (!msg) return null;
  if (typeof msg.fedId === "string") return { origin: "recipient", id: msg.fedId };
  return { origin: "sender", id: msgId };
}

async function onMessageCreated(ev: FedEvent): Promise<void> {
  const ctx = await loadChatFor(ev.recipientId, ev.senderId);
  if (!ctx) return; // связи нет — событие игнорируем и подтверждаем
  const { chat, sender } = ctx;
  if (await isDmBlocked(chat, ev.recipientId)) return; // получатель заблокировал собеседника
  const key = mapRef(chat.id, String(ev.messageId));
  try { await key.create({ ids: [], eventId: ev.eventId, at: Date.now() }); } catch { if ((((await key.get()).data()?.ids) ?? []).length) return; } // повтор уже обработанного события

  const markup = typeof ev.text === "string" && ev.text ? entitiesToMarkup(ev.text, ev.entities).slice(0, MAX_MESSAGE_TEXT) : "";
  const atts: any[] = Array.isArray(ev.attachments) ? ev.attachments.slice(0, 5) : [];
  if (!markup && !atts.length) return;
  const reply = await resolveRef(chat, ev.replyTo);
  let replyTo: { msgId: string; from: string; preview: string; thumb?: string } | undefined;
  if (reply) {
    const m = (await db().collection("messengerChats").doc(chat.id).collection("messages").doc(reply).get()).data();
    if (m && !m.deletedForAll) replyTo = { msgId: reply, from: m.from, preview: previewOf(m.kind, m.text) };
  }
  const forwardedFrom = ev.forwarded === true ? { name: sender.account.displayName } : undefined;
  const silent = ev.silent === true;
  const ids: string[] = [];
  const imgUrls: string[] = [];
  const parts: { kind: MessageKind; mediaUrl?: string; extra?: Record<string, unknown> }[] = [];

  for (let i = 0; i < atts.length; i++) {
    const a = atts[i];
    let bytes: Buffer;
    try { bytes = await fedBytes("/media/read", { userId: ev.senderId, viewerId: ev.recipientId, messageId: String(ev.messageId), index: i + 1 }); }
    catch (e) { if (e instanceof FedHttpError && e.permanent) continue; throw e; } // файл недоступен — остальное не теряем; временный сбой — повтор события
    const type = sniff(bytes);
    const kind: string = String(a.kind);
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : undefined);
    const dims = { ...(num(a.width) ? { width: num(a.width) } : {}), ...(num(a.height) ? { height: num(a.height) } : {}) };
    if (["image", "gif", "sticker", "emoji", "video"].includes(kind) && type && /^(image|video)\//.test(type.mime)) {
      imgUrls.push(await storeBytes(sender.uid, `${ev.messageId}-${i}.${type.ext}`, bytes, type.mime));
    } else if (kind === "voice" && type?.mime.startsWith("audio/")) {
      parts.push({ kind: "voice", mediaUrl: await storeBytes(sender.uid, `${ev.messageId}-${i}.${type.ext}`, bytes, type.mime), extra: { ...(num(a.duration) ? { duration: num(a.duration) } : {}), ...(Array.isArray(a.waveform) ? { waveform: a.waveform.filter((x: unknown) => typeof x === "number").slice(0, 100) } : {}) } });
    } else if (kind === "circle" && type?.mime.startsWith("video/")) {
      parts.push({ kind: "videoNote", mediaUrl: await storeBytes(sender.uid, `${ev.messageId}-${i}.${type.ext}`, bytes, type.mime), extra: { ...dims, ...(num(a.duration) ? { duration: num(a.duration) } : {}) } });
    } else {
      // обычные файлы отдаются для скачивания; опасные сигнатуры не принимаем
      const safe = type ? type.mime : "application/octet-stream";
      parts.push({ kind: "file", mediaUrl: await storeBytes(sender.uid, `${ev.messageId}-${i}.${type?.ext ?? "bin"}`, bytes, safe), extra: { fileName: String(a.name || "file").slice(0, 120), fileSize: bytes.length } });
    }
  }
  if (imgUrls.length) parts.unshift({ kind: "image", mediaUrl: imgUrls[0], extra: { ...(imgUrls.length > 1 ? { mediaUrls: imgUrls } : {}) } });
  if (!parts.length && !markup) return;

  const first = parts[0];
  if (!first) ids.push(await postMessage({ chat, sender, kind: "text", text: markup, replyTo, forwardedFrom, silent, extra: { fedId: String(ev.messageId) } }));
  else {
    ids.push(await postMessage({ chat, sender, kind: first.kind, text: markup || undefined, mediaUrl: first.mediaUrl, replyTo, forwardedFrom, silent, extra: { ...first.extra, fedId: String(ev.messageId) } }));
    for (const p of parts.slice(1)) ids.push(await postMessage({ chat, sender, kind: p.kind, mediaUrl: p.mediaUrl, forwardedFrom, silent, extra: { ...p.extra, fedId: String(ev.messageId) } }));
  }
  await key.set({ ids, eventId: ev.eventId, at: Date.now() }, { merge: true });
  await db().collection("messengerChats").doc(chat.id).update({ "fed.lastInNotifyId": String(ev.messageId) });
}

async function onMessageEdited(ev: FedEvent): Promise<void> {
  const ctx = await loadChatFor(ev.recipientId, ev.senderId);
  if (!ctx) return;
  const ids: string[] = (await mapRef(ctx.chat.id, String(ev.messageId)).get()).data()?.ids ?? [];
  if (!ids[0]) return;
  const ref = db().collection("messengerChats").doc(ctx.chat.id).collection("messages").doc(ids[0]);
  const m = (await ref.get()).data();
  if (!m || m.deletedForAll || m.from !== ctx.sender.uid) return; // править можно только сообщение своего автора
  const text = entitiesToMarkup(String(ev.text ?? ""), ev.entities).slice(0, MAX_MESSAGE_TEXT);
  await ref.update({ text, editedAt: Date.now() });
  if (ctx.chat.lastMessage?.at === m.createdAt) await db().collection("messengerChats").doc(ctx.chat.id).update({ "lastMessage.text": previewOf(m.kind, text) });
}

async function onMessageDeleted(ev: FedEvent): Promise<void> {
  const ctx = await loadChatFor(ev.recipientId, ev.senderId);
  if (!ctx) return;
  const ids: string[] = (await mapRef(ctx.chat.id, String(ev.messageId)).get()).data()?.ids ?? [];
  if (!ids.length) return;
  const col = db().collection("messengerChats").doc(ctx.chat.id).collection("messages");
  const snaps = await db().getAll(...ids.map((i) => col.doc(i)));
  const batch = db().batch();
  let lastGone = false;
  for (const s of snaps) {
    const m = s.data();
    if (!m || m.deletedForAll || m.from !== ctx.sender.uid) continue;
    batch.update(s.ref, { deletedForAll: true, text: FieldValue.delete(), mediaUrl: FieldValue.delete(), mediaUrls: FieldValue.delete(), poll: FieldValue.delete(), sticker: FieldValue.delete(), reactions: {} });
    if (ctx.chat.lastMessage?.at === m.createdAt) lastGone = true;
  }
  await batch.commit();
  await db().collection("messengerChats").doc(ctx.chat.id).update({ pinnedMessageIds: FieldValue.arrayRemove(...ids), ...(lastGone ? { "lastMessage.text": "Сообщение удалено" } : {}) });
}

async function onReaction(ev: FedEvent): Promise<void> {
  const ctx = await loadChatFor(ev.recipientId, ev.senderId);
  if (!ctx) return;
  const msgId = await resolveRef(ctx.chat, ev.target);
  if (!msgId) return;
  const ref = db().collection("messengerChats").doc(ctx.chat.id).collection("messages").doc(msgId);
  const emoji = typeof ev.emoji === "string" ? ev.emoji.replace(/\uFE0F/g, "") : null;
  const allowed = (ALLOWED_REACTIONS as readonly string[]).find((r) => r.replace(/\uFE0F/g, "") === emoji) ?? null; // «❤» и «❤️» — одна реакция
  await db().runTransaction(async (tx) => {
    const m = (await tx.get(ref)).data();
    if (!m || m.deletedForAll) return;
    const next: Record<string, string[]> = {};
    for (const [e, list] of Object.entries((m.reactions ?? {}) as Record<string, string[]>)) { const l = list.filter((u) => u !== ctx.sender.uid); if (l.length) next[e] = l; } // у собеседника из Notify одна реакция
    if (allowed) next[allowed] = [...(next[allowed] ?? []), ctx.sender.uid];
    tx.update(ref, { reactions: next });
  });
}

async function onRead(ev: FedEvent): Promise<void> {
  const ctx = await loadChatFor(ev.recipientId, ev.senderId);
  if (!ctx || ev.target?.origin !== "recipient") return;
  const msgId = await resolveRef(ctx.chat, ev.target);
  if (!msgId) return;
  const m = (await db().collection("messengerChats").doc(ctx.chat.id).collection("messages").doc(msgId).get()).data();
  if (!m) return;
  const cur = ctx.chat.readBy?.[ctx.sender.uid] ?? 0;
  if (m.createdAt > cur) await db().collection("messengerChats").doc(ctx.chat.id).update({ [`readBy.${ctx.sender.uid}`]: m.createdAt }); // позиция только вперёд
}

async function onTyping(ev: FedEvent): Promise<void> {
  if (typeof ev.expiresAt === "number" && ev.expiresAt < Date.now()) return;
  if (!(await activeLink(ev.recipientId, ev.senderId))) return;
  await db().collection("messengerChats").doc(dmChatId(ev.recipientId, shadowUid(ev.senderId))).collection("typing").doc(shadowUid(ev.senderId)).set({ at: Date.now() });
}

/** Звонки в miligram пока не поддерживаются: честно сообщаем Notify, чтобы абонент не ждал ответа. */
async function onCallInvite(ev: FedEvent): Promise<void> {
  if (typeof ev.expiresAt === "number" && ev.expiresAt < Date.now()) return;
  await fedCall("/calls", { type: "call.end", eventId: `mg.call.${ev.callId}.end`, senderId: ev.recipientId, recipientId: ev.senderId, callId: ev.callId, reason: "failed" }).catch((e) => console.error("federation call.end:", (e as Error)?.message));
}

async function onLinkRequested(ev: FedEvent): Promise<void> {
  if (typeof ev.requestId !== "string") return;
  const now = Date.now();
  const ref = db().collection("federationRequests").doc(ev.requestId);
  if ((await ref.get()).exists) return;
  const acc = await db().collection("messengerAccounts").doc(ev.recipientId).get();
  if (!acc.exists || acc.data()?.banned) return;
  await ref.set({ uid: ev.recipientId, notifyId: ev.senderId, direction: "in", status: "pending", createdAt: now, expiresAt: now + REQUEST_TTL_MS } satisfies FedRequest);
}

async function onLinkConfirmed(ev: FedEvent): Promise<void> {
  const r = (await db().collection("federationRequests").doc(String(ev.requestId)).get()).data() as FedRequest | undefined;
  if (!r || r.direction !== "out") return;
  await db().collection("federationRequests").doc(String(ev.requestId)).update({ status: "accepted" });
  await activateLink(r.uid, r.notifyId, String(ev.requestId)); // подтверждаем событие только после сохранения связи
}

async function onLinkRevoked(ev: FedEvent): Promise<void> {
  const cands = [linkId(ev.recipientId, ev.senderId), linkId(ev.senderId, ev.recipientId)];
  for (const id of cands) {
    const ref = db().collection("federationLinks").doc(id);
    const l = (await ref.get()).data() as FedLink | undefined;
    if (l?.status === "active") await ref.update({ status: "revoked" });
  }
  if (typeof ev.requestId === "string") await db().collection("federationRequests").doc(ev.requestId).update({ status: "declined" }).catch(() => {});
}

async function onProfileChanged(ev: FedEvent): Promise<void> {
  if (!(await activeLink(ev.recipientId, ev.senderId))) return;
  await syncRemoteProfile(ev.recipientId, ev.senderId);
}

const HANDLERS: Record<string, (ev: FedEvent) => Promise<void>> = {
  "message.created": onMessageCreated, "message.edited": onMessageEdited, "message.deleted": onMessageDeleted, "message.reaction": onReaction, "message.read": onRead,
  "chat.typing": onTyping, "call.invite": onCallInvite,
  "link.requested": onLinkRequested, "link.confirmed": onLinkConfirmed, "link.revoked": onLinkRevoked, "profile.changed": onProfileChanged,
};

/** true — событие можно подтверждать (обработано или безнадёжно). Временный сбой бросает исключение, и событие придёт снова. */
export async function processEvent(ev: FedEvent): Promise<boolean> {
  const h = HANDLERS[ev?.type];
  if (!h || typeof ev.eventId !== "string") return true; // неизвестные и сигналы звонка (кроме invite) пропускаем
  const failRef = db().collection("federationFails").doc(createHash("sha1").update(ev.eventId).digest("hex"));
  try {
    await h(ev);
    return true;
  } catch (e) {
    const n = ((await failRef.get()).data()?.n ?? 0) + 1;
    await failRef.set({ n, at: Date.now(), type: ev.type, err: String((e as Error)?.message).slice(0, 200) });
    if (n >= 6) { console.error("federation: событие отброшено после 6 сбоев", ev.type, ev.eventId, (e as Error)?.message); return true; }
    throw e;
  }
}

// ---------- Исходящие: miligram -> Notify ----------

type JobType = "created" | "edited" | "deleted" | "reaction";
interface Job { type: JobType; uid: string; notifyId: string; chatId: string; msgId: string; eventId: string; emoji?: string | null; attempts: number; nextAt: number; createdAt: number }

const outboxCol = () => db().collection("federationOutbox");

async function buildAndSend(job: Job): Promise<void> {
  const link = await activeLink(job.uid, job.notifyId);
  if (!link) return; // связь отозвана — доставку прекращаем
  const base = { eventId: job.eventId, senderId: job.uid, recipientId: job.notifyId };
  const col = db().collection("messengerChats").doc(job.chatId).collection("messages");
  const m = (await col.doc(job.msgId).get()).data();

  if (job.type === "deleted") { await fedCall("/events", { ...base, type: "message.deleted", messageId: job.msgId }); return; }
  if (!m) return;
  if (job.type === "reaction") {
    const target = refForOutgoing(m, job.msgId);
    if (target) await fedCall("/events", { ...base, type: "message.reaction", target, emoji: job.emoji ?? null });
    return;
  }
  if (m.deletedForAll || m.e2e) return;
  const { text, entities } = markupToEntities(typeof m.text === "string" ? m.text : "");
  if (job.type === "edited") { await fedCall("/events", { ...base, type: "message.edited", messageId: job.msgId, text, entities }); return; }

  // created: сначала файлы, потом событие с теми же assetId (повтор загрузки допустим)
  const attachments: Record<string, unknown>[] = [];
  const urls: string[] = Array.isArray(m.mediaUrls) && m.mediaUrls.length ? m.mediaUrls : m.mediaUrl ? [m.mediaUrl] : [];
  const kindOf = (u: string) => (m.kind === "voice" ? "voice" : m.kind === "videoNote" ? "circle" : m.kind === "file" ? "file" : m.kind === "sticker" ? "sticker" : /\.(mp4|webm|mov|m4v)(\?|$)/i.test(u) ? "video" : "image");
  for (let i = 0; i < Math.min(urls.length, 5); i++) {
    if (m.kind === "sticker" && !/\.(png|jpe?g|webp|gif)(\?|$)/i.test(urls[i])) continue; // векторные стикеры без общего набора ресурсов не передаются
    const assetId = `${job.msgId}-${i}`;
    const { size, mime } = await uploadFromUrl(job.notifyId, job.uid, assetId, urls[i]);
    attachments.push({ assetId, kind: kindOf(urls[i]), size, mime, ...(m.width ? { width: m.width } : {}), ...(m.height ? { height: m.height } : {}), ...(m.duration ? { duration: m.duration } : {}), ...(Array.isArray(m.waveform) ? { waveform: m.waveform } : {}), ...(m.kind === "file" && m.fileName ? { name: m.fileName } : {}) });
  }
  // У Notify нет событий для опросов, подарков и векторных стикеров — отправляем их обычным текстом, чтобы собеседник видел суть
  let outText = text, outEntities = entities;
  const fallback = fallbackText(m, text, attachments.length > 0);
  if (fallback) { outText = fallback; outEntities = []; }
  if (!outText && !attachments.length) return;
  let replyTo: { origin: string; id: string } | null = null;
  if (m.replyTo?.msgId) replyTo = refForOutgoing((await col.doc(m.replyTo.msgId).get()).data(), m.replyTo.msgId);
  await fedCall("/events", {
    ...base, type: "message.created", messageId: job.msgId, text: outText, ...(outEntities.length ? { entities: outEntities } : {}), ...(replyTo ? { replyTo } : {}),
    ...(m.silent ? { silent: true } : {}), ...(attachments.length ? { attachments } : {}), ...(m.forwardedFrom ? { forwarded: true } : {}), sentAt: new Date(m.createdAt).toISOString(),
  });
}

/** Текстовая замена для сообщений, которые Notify не умеет показывать как есть. null — отправлять как обычно. */
function fallbackText(m: FirebaseFirestore.DocumentData, plain: string, hasAttachments: boolean): string | null {
  if (m.kind === "poll" && m.poll) {
    const opts = (m.poll.options as { text: string }[]).map((o, i) => `${i + 1}. ${o.text}`).join("\n");
    return `📊 Опрос: ${m.poll.question}\n${opts}\n(голосовать можно в miligram)`.slice(0, MAX_MESSAGE_TEXT);
  }
  if (m.kind === "gift") return `🎁 Подарок${plain ? `: ${plain}` : ""}`.slice(0, MAX_MESSAGE_TEXT);
  if (m.kind === "giveaway" && m.giveaway) return `🎁 Розыгрыш: ${m.giveaway.title}${m.giveaway.prize ? `\nПриз: ${m.giveaway.prize}` : ""}`.slice(0, MAX_MESSAGE_TEXT);
  if (m.kind === "sticker" && !hasAttachments) return `${m.sticker?.emoji ?? "🖼"} Стикер`;
  return null;
}

async function runJob(job: Job): Promise<"done" | "retry" | "drop"> {
  try { await buildAndSend(job); return "done"; }
  catch (e) {
    if (e instanceof FedHttpError && e.permanent) { console.error("federation: событие отклонено", job.type, e.status, JSON.stringify(e.body)?.slice(0, 200)); return "drop"; }
    console.error("federation send:", (e as Error)?.message);
    return "retry";
  }
}

async function enqueue(job: Omit<Job, "attempts" | "nextAt" | "createdAt">): Promise<void> {
  if (!fedEnabled()) return;
  const full: Job = { ...job, attempts: 0, nextAt: 0, createdAt: Date.now() };
  // если в этом чате уже есть недоставленное — не обгоняем его: создание должно уйти раньше правки/удаления
  const queued = await outboxCol().where("chatId", "==", job.chatId).limit(1).get();
  if (queued.empty && (await runJob(full)) !== "retry") return;
  await outboxCol().doc(job.eventId.replace(/[/]/g, "_")).set({ ...full, nextAt: Date.now() + 5000 });
}

/** Повторная доставка недоставленного (cron). Порядок внутри чата сохраняется. */
export async function flushOutbox(budgetMs = 20_000): Promise<number> {
  if (!fedEnabled()) return 0;
  const end = Date.now() + budgetMs;
  const snap = await outboxCol().orderBy("createdAt").limit(100).get();
  const blocked = new Set<string>();
  let sent = 0;
  for (const d of snap.docs) {
    const job = d.data() as Job;
    if (Date.now() > end) break;
    if (blocked.has(job.chatId) || job.nextAt > Date.now()) { blocked.add(job.chatId); continue; }
    const r = await runJob(job);
    if (r === "retry" && job.attempts < 12) {
      await d.ref.update({ attempts: job.attempts + 1, nextAt: Date.now() + Math.min(5000 * 2 ** job.attempts, 600_000) });
      blocked.add(job.chatId);
    } else { await d.ref.delete(); if (r === "done") sent++; }
  }
  return sent;
}

/** Ссылка на связь, если чат — диалог с Notify. */
function fedOf(chat: { fed?: { peer?: string; notifyId?: string }; members: string[] }, uid: string): string | null {
  const id = chat.fed?.peer === PEER_ID ? chat.fed.notifyId : undefined;
  return id && chat.members.includes(uid) ? id : null;
}

/** Хуки для маршрутов мессенджера. Сбой федерации никогда не ломает обычную отправку. */
export async function fedAfterSend(chat: MessengerChat & { fed?: any }, uid: string, msgId: string): Promise<void> {
  const nid = fedOf(chat, uid); if (!nid || chat.secret) return;
  await enqueue({ type: "created", uid, notifyId: nid, chatId: chat.id, msgId, eventId: `mg.c.${msgId}` }).catch((e) => console.error("federation enqueue:", e?.message));
}
export async function fedAfterEdit(chat: MessengerChat & { fed?: any }, uid: string, msgId: string, editedAt: number): Promise<void> {
  const nid = fedOf(chat, uid); if (!nid) return;
  await enqueue({ type: "edited", uid, notifyId: nid, chatId: chat.id, msgId, eventId: `mg.e.${msgId}.${editedAt}` }).catch((e) => console.error("federation enqueue:", e?.message));
}
export async function fedAfterDelete(chat: MessengerChat & { fed?: any }, uid: string, msgIds: string[]): Promise<void> {
  const nid = fedOf(chat, uid); if (!nid) return;
  for (const id of msgIds) await enqueue({ type: "deleted", uid, notifyId: nid, chatId: chat.id, msgId: id, eventId: `mg.d.${id}` }).catch((e) => console.error("federation enqueue:", e?.message));
}
export async function fedAfterReact(chat: MessengerChat & { fed?: any }, uid: string, msgId: string, current: string | null): Promise<void> {
  const nid = fedOf(chat, uid); if (!nid) return;
  await enqueue({ type: "reaction", uid, notifyId: nid, chatId: chat.id, msgId, emoji: current, eventId: `mg.r.${msgId}.${Date.now()}` }).catch((e) => console.error("federation enqueue:", e?.message));
}
/** «Прочитано»: позиция — последнее входящее сообщение Notify. Не ставится в очередь (устаревает), в режиме призрака не вызывается. */
export async function fedAfterRead(chat: MessengerChat & { fed?: any }, uid: string): Promise<void> {
  const nid = fedOf(chat, uid); const last = chat.fed?.lastInNotifyId;
  if (!nid || !last || !fedEnabled() || !(await activeLink(uid, nid))) return;
  await fedCall("/events", { type: "message.read", eventId: `mg.rd.${chat.id}.${Date.now()}`, senderId: uid, recipientId: nid, target: { origin: "recipient", id: String(last) } }).catch((e) => console.error("federation read:", (e as Error)?.message));
}
export async function fedAfterTyping(chat: MessengerChat & { fed?: any }, uid: string): Promise<void> {
  const nid = fedOf(chat, uid); if (!nid || !fedEnabled() || !(await activeLink(uid, nid))) return;
  const now = Date.now();
  await fedCall("/typing", { type: "chat.typing", eventId: `mg.t.${chat.id}.${now}`, senderId: uid, recipientId: nid, expiresAt: now + 4000 }).catch(() => {});
}

// ---------- Опрос очереди ----------

const LOCK = () => db().collection("federationState").doc("pump");
async function takeLock(ms: number): Promise<boolean> {
  return db().runTransaction(async (tx) => {
    const d = (await tx.get(LOCK())).data();
    if (d?.until > Date.now()) return false;
    tx.set(LOCK(), { until: Date.now() + ms });
    return true;
  });
}

/** Один проход: забрать события, обработать, подтвердить сохранённые. Возвращает сколько событий обработано. */
export async function pullOnce(): Promise<number> {
  const { data } = await fedCall<{ events?: FedEvent[] }>("/events/pull", { limit: 50 });
  const events = data?.events ?? [];
  const ack: string[] = [];
  for (const ev of events) {
    try { if (await processEvent(ev)) ack.push(String(ev.eventId)); }
    catch (e) { console.error("federation event:", ev?.type, (e as Error)?.message); }
  }
  if (ack.length) await fedCall("/events/ack", { eventIds: ack }).catch((e) => console.error("federation ack:", (e as Error)?.message));
  return events.length;
}

/**
 * Опрос «по требованию» — его дёргает открытое приложение (не чаще раза в 2 с на весь сервис), поэтому внешний cron не обязателен.
 * Если сейчас работает цикл pump(), он и так опрашивает очередь — пропускаем.
 */
export async function pullThrottled(): Promise<void> {
  if (!fedEnabled()) return;
  const take = await db().runTransaction(async (tx) => {
    const [st, lock] = await Promise.all([tx.get(db().collection("federationState").doc("ondemand")), tx.get(LOCK())]);
    if ((lock.data()?.until ?? 0) > Date.now() || Date.now() - (st.data()?.at ?? 0) < 2000) return false;
    tx.set(db().collection("federationState").doc("ondemand"), { at: Date.now() });
    return true;
  });
  if (!take) return;
  try { await pullOnce(); await flushOutbox(3000); } catch (e) { console.error("federation sync:", (e as Error)?.message); }
}

/** Цикл для cron: опрашивает раз в ~2 с до дедлайна (лимит Notify — 120 запросов в минуту на сервис), повторяет недоставленное. */
export async function pump(durationMs = 50_000): Promise<{ events: number; sent: number; skipped?: boolean }> {
  if (!fedEnabled()) return { events: 0, sent: 0, skipped: true };
  if (!(await takeLock(durationMs + 10_000))) return { events: 0, sent: 0, skipped: true };
  const end = Date.now() + durationMs;
  let events = 0, sent = 0, wait = 2000;
  try {
    sent += await flushOutbox(8000);
    while (Date.now() < end) {
      try {
        const n = await pullOnce();
        events += n; wait = 2000;
        if (n >= 50) continue; // очередь не пуста — сразу следующая страница
      } catch (e) {
        if (e instanceof FedHttpError && e.status === 401) throw e; // ключ/часы — повтор бессмыслен
        wait = Math.min(wait * 2, 20_000); // при сбое — увеличиваем интервал и соблюдаем retryAfter
        if (e instanceof FedHttpError && e.retryAfterMs) wait = Math.max(wait, e.retryAfterMs);
        console.error("federation pull:", (e as Error)?.message);
      }
      await new Promise((r) => setTimeout(r, Math.min(wait, Math.max(0, end - Date.now()))));
    }
    sent += await flushOutbox(5000);
  } finally {
    await LOCK().set({ until: 0 }).catch(() => {});
  }
  return { events, sent };
}
