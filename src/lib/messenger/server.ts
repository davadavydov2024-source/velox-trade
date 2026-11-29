import { NextRequest, NextResponse } from "next/server";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "crypto";
import { randomToken as secureRandomToken } from "@/lib/secureRandom";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { sendWebPush } from "@/lib/webPushServer";
import { DEFAULT_PERMISSIONS, type MessengerAccount, type MessengerChat, type MessageKind } from "./types";

export const HANDLE_RE = /^[a-z][a-z0-9_]{3,23}$/;
export const GATE_TTL_MS = 15 * 60 * 1000;

export function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

export type MessengerAuth = { uid: string; account: MessengerAccount };

function bearer(req: NextRequest): string | null {
  const h = req.headers.get("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7) : null;
}

/** Любой вошедший пользователь Firebase (аккаунта мессенджера может ещё не быть — для /join). */
export async function requireFirebaseUid(req: NextRequest): Promise<string | null> {
  const token = bearer(req);
  if (!token) return null;
  const decoded = await adminAuth().verifyIdToken(token).catch(() => null);
  return decoded?.uid ?? null;
}

/** Вошедший пользователь С аккаунтом мессенджера и без бана. */
export async function requireMessenger(req: NextRequest, opts: { allowPending?: boolean } = {}): Promise<MessengerAuth | { error: NextResponse }> {
  const uid = await requireFirebaseUid(req);
  if (!uid) return { error: fail("Нужно войти в аккаунт", 401) };
  const snap = await adminDb().collection("messengerAccounts").doc(uid).get();
  if (!snap.exists) return { error: fail("Аккаунт мессенджера не создан", 403) };
  const account = snap.data() as MessengerAccount;
  if (account.banned) return { error: fail("Доступ к мессенджеру закрыт", 403) };
  // Если клиент прислал id своего устройства (заголовок X-Miligram-Device) — завершённый сеанс больше не пускаем
  const dev = req.headers.get("x-miligram-device");
  if (dev && DEVICE_RE.test(dev)) {
    const fl = await sessionFlags(uid, dev);
    if (fl.revoked) return { error: NextResponse.json({ error: "Сеанс завершён. Войди заново.", revoked: true }, { status: 401 }) };
    if (fl.pending && !opts.allowPending) return { error: NextResponse.json({ error: "Подтверди вход кодом", needCode: true }, { status: 403 }) };
  }
  return { uid, account };
}

// ---- Код доступа и токен «шлюза» (HMAC, без хранения в базе) ----

const sha = (s: string) => createHash("sha256").update(s).digest();
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha(a), sha(b));
}

/** Секрет подписи токенов (билеты загрузки, токен шлюза). Отдельной переменной не требует: берётся MESSENGER_GATE_SECRET или уже существующий BLOB_READ_WRITE_TOKEN. */
export function signingSecret(): string | null {
  const s = process.env.MESSENGER_GATE_SECRET || process.env.BLOB_READ_WRITE_TOKEN;
  return s && s.length >= 16 ? createHash("sha256").update("miligram:" + s).digest("hex") : null;
}
const gateSecret = signingSecret;

/** Регистрация открыта для всех, пока на Vercel НЕ задан MESSENGER_ACCESS_CODE (по умолчанию — открыта, без пароля). */
export function registrationOpen(): boolean {
  return true; // секретного кода доступа больше нет: переменная MESSENGER_ACCESS_CODE игнорируется
}

export function accessCodeConfigured(): boolean {
  return !!process.env.MESSENGER_ACCESS_CODE && !!gateSecret();
}

/** Прошёл ли «шлюз»: если регистрация открыта — токен не нужен, иначе нужен верный gateToken. */
export function gatePassed(token: unknown): boolean {
  return registrationOpen() || verifyGateToken(token);
}

export function checkAccessCode(code: string): boolean {
  const real = process.env.MESSENGER_ACCESS_CODE;
  return !!real && safeEqual(code.trim(), real.trim());
}

export function signGateToken(): string {
  const exp = Date.now() + GATE_TTL_MS;
  const nonce = randomBytes(8).toString("hex");
  const body = `${exp}.${nonce}`;
  const sig = createHmac("sha256", gateSecret()!).update(body).digest("hex");
  return `${body}.${sig}`;
}

export function verifyGateToken(token: unknown): boolean {
  const secret = gateSecret();
  if (!secret || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [exp, nonce, sig] = parts;
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  const expected = createHmac("sha256", secret).update(`${exp}.${nonce}`).digest("hex");
  return safeEqual(sig, expected);
}

// ---- Аккаунты ----

/** Создаёт аккаунт мессенджера и резервирует @handle (уникальность — через messengerHandles). */
export async function createAccount(uid: string, handle: string, displayName: string, photoURL: string | null = null) {
  if (RESERVED_HANDLES.has(handle)) throw new Error("handle-taken");
  const db = adminDb();
  const handleRef = db.collection("messengerHandles").doc(handle);
  const accRef = db.collection("messengerAccounts").doc(uid);
  const now = Date.now();
  await db.runTransaction(async (tx) => {
    if ((await tx.get(handleRef)).exists) throw new Error("handle-taken");
    tx.set(handleRef, { uid });
    tx.set(accRef, { uid, handle, displayName, photoURL, bio: "", createdAt: now, lastSeenAt: now, showLastSeen: true, banned: false } satisfies MessengerAccount);
  });
}

export async function uidByHandle(handle: string): Promise<string | null> {
  const snap = await adminDb().collection("messengerHandles").doc(handle.toLowerCase().replace(/^@/, "")).get();
  const uid = snap.exists ? snap.data()!.uid : null; // у публичных каналов в этом документе chatId, а не uid
  return typeof uid === "string" ? uid : null;
}

// ---- Чаты и сообщения ----

export const dmChatId = (a: string, b: string) => [a, b].sort().join("_");

export async function loadChat(chatId: unknown, uid: string): Promise<{ chat: MessengerChat } | { error: NextResponse }> {
  if (typeof chatId !== "string" || !chatId || chatId.includes("/")) return { error: fail("chatId обязателен") };
  const snap = await adminDb().collection("messengerChats").doc(chatId).get();
  if (!snap.exists) return { error: fail("Чат не найден", 404) };
  const chat = { id: snap.id, ...snap.data() } as MessengerChat;
  if (!chat.members.includes(uid)) return { error: fail("Нет доступа к этому чату", 403) };
  return { chat };
}

/** Картинки принимаем только из нашего хранилища Vercel Blob — чужие ссылки (трекеры, фишинг) не пускаем. */
export function isOwnMediaUrl(u: unknown): u is string {
  if (typeof u !== "string" || u.length > 600) return false;
  try {
    const url = new URL(u);
    return url.protocol === "https:" && url.hostname.endsWith(".public.blob.vercel-storage.com");
  } catch {
    return false;
  }
}

export function previewOf(kind: MessageKind, text?: string): string {
  if (kind === "image") return text?.trim() ? `📷 ${text.trim().slice(0, 80)}` : "📷 Фото";
  if (kind === "voice") return "🎤 Голосовое сообщение";
  if (kind === "videoNote") return "📹 Видеосообщение";
  if (kind === "file") return "📎 Файл";
  if (kind === "sticker") return "🖼 Стикер";
  if (kind === "gift") return "🎁 Подарок";
  if (kind === "poll") return `📊 ${(text ?? "Опрос").slice(0, 100)}`;
  return (text ?? "").trim().slice(0, 120);
}

interface PostOpts {
  chat: MessengerChat;
  sender: MessengerAuth;
  kind: MessageKind;
  text?: string;
  mediaUrl?: string;
  replyTo?: { msgId: string; from: string; preview: string; thumb?: string };
  forwardedFrom?: { name: string; uid?: string };
  extra?: Record<string, unknown>; // duration, waveform, width, height, sticker, poll
  silent?: boolean; // отправить без уведомления
  e2e?: { v: 1; iv: string; ct: string }; // секретный чат: шифртекст вместо text
}

const PUSH_CAP = 1000; // в больших каналах пушим не больше этого числа подписчиков за пост

interface StreakState { count: number; day: string; senders: string[] }

const dayKey = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * 🔥 «Огонёк» — серия дней подряд, когда оба собеседника писали друг другу, как в новом Telegram и в TikTok.
 * Засчитывается день, в который отметились ОБА — тогда счётчик растёт на 1. Пропуск дня или молчание
 * одного из двоих в предыдущий день сбрасывает серию.
 */
function nextStreak(prev: StreakState | undefined, today: string, from: string): StreakState {
  if (!prev) return { count: 0, day: today, senders: [from] };
  if (prev.day === today) {
    const senders = prev.senders.includes(from) ? prev.senders : [...prev.senders, from];
    const justClosed = senders.length >= 2 && prev.senders.length < 2;
    return { count: justClosed ? prev.count + 1 : prev.count, day: today, senders };
  }
  const gap = daysBetween(prev.day, today);
  if (gap === 1 && prev.senders.length >= 2) return { count: prev.count, day: today, senders: [from] };
  return { count: 0, day: today, senders: [from] };
}

/** Единая точка записи сообщения: сообщение + lastMessage + счётчики непрочитанных/упоминаний + пуши. */
export async function postMessage(o: PostOpts): Promise<string> {
  const db = adminDb();
  const { chat, sender } = o;
  const now = Date.now();
  const chatRef = db.collection("messengerChats").doc(chat.id);
  const msgRef = chatRef.collection("messages").doc();

  const data: Record<string, unknown> = { from: sender.uid, kind: o.kind, reactions: {}, createdAt: now };
  if (o.text) data.text = o.text;
  if (o.e2e && chat.secret) data.e2e = o.e2e; // сервер хранит только шифртекст
  if (o.mediaUrl) data.mediaUrl = o.mediaUrl;
  if (o.replyTo) data.replyTo = o.replyTo;
  if (o.forwardedFrom) data.forwardedFrom = o.forwardedFrom;
  if (o.extra) Object.assign(data, o.extra);
  if (chat.type === "channel") data.views = 0;
  if (chat.autoDeleteSec) data.expireAt = now + chat.autoDeleteSec * 1000;
  const preview = chat.secret ? "🔒 Сообщение" : previewOf(o.kind, o.text); // в секретном чате превью и пуш не раскрывают содержимое

  // 🔥 Огонёк: считаем только для личных переписок (не «избранное» и не служебные чаты) и не для системных сообщений
  let streakPatch: StreakState | undefined;
  if (chat.type === "dm" && !chat.secret && o.kind !== "system" && !chat.service && new Set(chat.members).size > 1) {
    const prevSnap = await chatRef.get();
    const prev = prevSnap.data()?.streak as StreakState | undefined;
    streakPatch = nextStreak(prev, dayKey(now), sender.uid);
  }

  // @упоминания (только в группах): находим участников по @handle
  const mentionUids: string[] = [];
  if (o.text && chat.type === "group") {
    const found = Array.from(new Set((o.text.match(/@([a-zA-Z][a-zA-Z0-9_]{3,23})/g) ?? []).map((h) => h.slice(1).toLowerCase()))).slice(0, 10);
    if (found.length) {
      const docs = await db.getAll(...found.map((h) => db.collection("messengerHandles").doc(h)));
      docs.forEach((d) => {
        const u = d.data()?.uid;
        if (typeof u === "string" && u !== sender.uid && chat.members.includes(u) && !mentionUids.includes(u)) mentionUids.push(u);
      });
    }
  }
  if (mentionUids.length) data.mentions = mentionUids;

  const others = chat.members.filter((m) => m !== sender.uid);
  const unreadRef = (uid: string) => db.collection("messengerUserChats").doc(uid).collection("chats").doc(chat.id);
  const unreadPatch = (uid: string) => ({ unread: FieldValue.increment(1), markedUnread: false, ...(mentionUids.includes(uid) ? { mentions: FieldValue.increment(1) } : {}) });

  // Первая пачка: сообщение + чат + первые 400 счётчиков; остальное (большие каналы) — следующими пачками (лимит батча Firestore — 500).
  const first = db.batch();
  first.set(msgRef, data);
  first.update(chatRef, { lastMessage: { text: preview, kind: o.kind, from: sender.uid, at: now }, updatedAt: now, [`readBy.${sender.uid}`]: now, ...(streakPatch ? { streak: streakPatch } : {}) });
  others.slice(0, 400).forEach((uid) => first.set(unreadRef(uid), unreadPatch(uid), { merge: true }));
  await first.commit();
  for (let i = 400; i < others.length; i += 400) {
    const b = db.batch();
    others.slice(i, i + 400).forEach((uid) => b.set(unreadRef(uid), unreadPatch(uid), { merge: true }));
    await b.commit();
  }

  // Пуши: не для «без звука» (кроме упоминаний) и не при тихой отправке; сбой пуша не ломает отправку.
  if (o.silent) return msgRef.id;
  try {
    const targets = others.slice(0, PUSH_CAP);
    const settings = await db.getAll(...targets.map(unreadRef));
    const base = chat.type === "dm" ? sender.account.displayName : `${sender.account.displayName} в ${chat.title ?? "чате"}`;
    await Promise.allSettled(
      targets.map((uid, i) => {
        const st = settings[i].data();
        const mentioned = mentionUids.includes(uid);
        const muted = !!(st?.muted && (!st.mutedUntil || st.mutedUntil > now));
        if (muted && !mentioned) return Promise.resolve();
        const title = mentioned ? `${sender.account.displayName} упомянул(а) вас в ${chat.title ?? "чате"}` : base;
        return sendWebPush(uid, { title: title.slice(0, 120), body: preview, url: `/m/app?chat=${chat.id}` }, "messages");
      })
    );
  } catch (err) {
    console.error("messenger push error:", err);
  }
  return msgRef.id;
}

// ---- Медиа, блокировки, права в каналах ----

/** Файл загружен самим пользователем через upload-ticket (путь messenger/<uid>/...). */
export function ownsMedia(url: string, uid: string): boolean {
  try {
    return new URL(url).pathname.startsWith(`/messenger/${uid}/`);
  } catch {
    return false;
  }
}

/** Оставляет только безопасные числовые метаданные медиа. */
export function cleanMediaMeta(b: any, kind: MessageKind): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 10) / 10 : undefined);
  if (kind === "voice" || kind === "videoNote") {
    const d = num(b?.duration, kind === "voice" ? 600 : 60);
    if (d !== undefined) out.duration = d;
  }
  if (kind === "voice" && Array.isArray(b?.waveform)) {
    out.waveform = b.waveform.slice(0, 64).map((n: unknown) => Math.max(0, Math.min(255, Math.round(Number(n) || 0))));
  }
  if (kind === "image" || kind === "videoNote") {
    const w = num(b?.width, 10000);
    const h = num(b?.height, 10000);
    if (w !== undefined) out.width = Math.round(w);
    if (h !== undefined) out.height = Math.round(h);
  }
  return out;
}

/** В личном чате: заблокировал ли кто-то из двоих другого. */
export async function isDmBlocked(chat: MessengerChat, uid: string): Promise<boolean> {
  if (chat.type !== "dm") return false;
  const other = chat.members.find((m) => m !== uid);
  if (!other) return false; // «Избранное»
  const db = adminDb();
  const [a, b] = await db.getAll(db.collection("messengerBlocks").doc(uid).collection("blocked").doc(other), db.collection("messengerBlocks").doc(other).collection("blocked").doc(uid));
  return a.exists || b.exists;
}

/** Канал: писать могут только админы. Возвращает текст ошибки или null. */
export function canPost(chat: MessengerChat, uid: string): string | null {
  if (chat.type === "channel" && !chat.admins.includes(uid)) return "В канале пишут только админы";
  return null;
}

// ---- Права в группах и каналах (как в Telegram) ----

export type Action =
  | "sendMessages" | "sendMedia" | "sendStickers" | "sendPolls" | "addMembers" | "pinMessages" | "changeInfo"
  | "deleteMessages" | "banUsers" | "inviteUsers" | "addAdmins" | "postMessages" | "editMessages";

const ADMIN_ONLY = new Set<Action>(["deleteMessages", "banUsers", "inviteUsers", "addAdmins", "postMessages", "editMessages"]);

/** Может ли uid сделать action в чате. Создатель — всё; админ — по своим правам (по умолчанию все, кроме addAdmins); участник — по правам группы и своим ограничениям. */
export function canDo(chat: MessengerChat, uid: string, action: Action): boolean {
  if (!chat.members.includes(uid)) return false;
  if (chat.type === "dm") return ["sendMessages", "sendMedia", "sendStickers", "sendPolls", "pinMessages"].includes(action);
  if (chat.createdBy === uid) return true;
  let act: Action = action;
  if (chat.type === "channel" && action.startsWith("send")) act = "postMessages"; // в канале пишут только админы
  if (act === "addMembers") act = "inviteUsers";
  const isAdmin = chat.admins.includes(uid);
  const rights = (chat.adminRights?.[uid] ?? {}) as Record<string, boolean | undefined>;
  if (isAdmin && (rights[act] ?? act !== "addAdmins")) return true;
  if (ADMIN_ONLY.has(act) || chat.type === "channel") return action === "addMembers" && chat.type === "group" ? !!{ ...DEFAULT_PERMISSIONS, ...(chat.permissions ?? {}) }.addMembers : false;
  const perms = { ...DEFAULT_PERMISSIONS, ...(chat.permissions ?? {}) } as Record<string, boolean>;
  const r = chat.restricted?.[uid] as Record<string, any> | undefined;
  if (r && r.until > Date.now() && r[action] === false) return false;
  return !!perms[action];
}

export const isChatAdmin = (chat: MessengerChat, uid: string) => chat.createdBy === uid || chat.admins.includes(uid);

// ---- Служебный аккаунт «MiliGram Push» (как чат «Telegram» с уведомлениями о входе и рассылками) ----

export const SERVICE_UID = "miligram";
export const RESERVED_HANDLES = new Set(["miligram", "miligrampush", "admin", "support", "velox", "moderator", "telegram", "official", "velox_dating", "dating"]);
export const DEVICE_RE = /^[A-Za-z0-9_-]{16,64}$/;

let svcCache: MessengerAuth | null = null;
export async function ensureServiceAccount(): Promise<MessengerAuth> {
  if (svcCache) return svcCache;
  const db = adminDb();
  const ref = db.collection("messengerAccounts").doc(SERVICE_UID);
  const snap = await ref.get();
  let account = snap.data() as MessengerAccount | undefined;
  if (!account) {
    const now = Date.now();
    account = { uid: SERVICE_UID, handle: "miligram", displayName: "MiliGram Push", photoURL: "/miligram/icon-192.png", bio: "Официальные уведомления MiliGram", createdAt: now, lastSeenAt: now, showLastSeen: false, banned: false, verified: true };
    await ref.set(account);
    await db.collection("messengerHandles").doc("miligram").set({ uid: SERVICE_UID }, { merge: true });
  }
  svcCache = { uid: SERVICE_UID, account };
  return svcCache;
}

/** Служебное сообщение пользователю от «MiliGram Push»: создаёт закреплённый служебный чат (если его нет), пушит, считает непрочитанное. */
export async function sendServiceMessage(uid: string, text: string, opts: { silent?: boolean; extra?: Record<string, unknown> } = {}): Promise<{ chatId: string; msgId: string }> {
  const svc = await ensureServiceAccount();
  const ref = adminDb().collection("messengerChats").doc(dmChatId(SERVICE_UID, uid));
  let snap = await ref.get();
  if (!snap.exists) {
    await ref.set({ type: "dm", members: [SERVICE_UID, uid], admins: [], createdBy: SERVICE_UID, service: true, updatedAt: Date.now(), readBy: {}, pinnedMessageIds: [] });
    snap = await ref.get();
  }
  const chat = { id: ref.id, ...snap.data() } as MessengerChat;
  const msgId = await postMessage({ chat, sender: svc, kind: "text", text: text.slice(0, 3900), silent: opts.silent, extra: opts.extra });
  return { chatId: ref.id, msgId };
}

// ---- Сеансы (устройства) ----

const flagsCache = new Map<string, { revoked: boolean; at: number }>();
/** Состояние сеанса устройства: завершён / ждёт подтверждения кодом (новое устройство при уже существующих сеансах). */
export async function sessionFlags(uid: string, deviceId: string): Promise<{ revoked: boolean; pending: boolean }> {
  const key = `${uid}/${deviceId}`;
  const hit = flagsCache.get(key);
  if (hit && Date.now() - hit.at < 20_000) return { revoked: hit.revoked, pending: false };
  const d = (await adminDb().collection("messengerSessions").doc(uid).collection("list").doc(deviceId).get()).data();
  const revoked = d?.revoked === true;
  const pending = d?.pending === true;
  if (!pending) flagsCache.set(key, { revoked, at: Date.now() });
  return { revoked, pending };
}
export async function isSessionRevoked(uid: string, deviceId: string): Promise<boolean> {
  return (await sessionFlags(uid, deviceId)).revoked;
}

/** Маркер сообщения с кодом входа: клиент рисует его карточкой с кнопкой «Копировать». */
export const LOGIN_CODE_MARK = "🔑 Код входа";

/** Выдаёт новый 6-значный код для устройства (хранится только хэш), шлёт его в MiliGram («MiliGram Push») и в Telegram-бота. */
export async function issueLoginCode(uid: string, deviceId: string, info: { deviceName: string; place: string; ip: string }): Promise<void> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const codeHash = createHash("sha256").update(`${uid}:${deviceId}:${code}`).digest("hex");
  await adminDb().collection("messengerSessions").doc(uid).collection("list").doc(deviceId).set({ codeHash, codeExp: Date.now() + 10 * 60_000, tries: 0 }, { merge: true });
  const text = `${LOGIN_CODE_MARK}\n${code}\nУстройство: ${info.deviceName}${info.place ? `\nМесто: ${info.place}` : ""}\nIP: ${info.ip}\n\nНикому не говорите этот код — даже если просят от имени MiliGram. Код действует 10 минут. Если это не вы, откройте Настройки → Устройства и завершите сеанс.`;
  await Promise.allSettled([
    sendServiceMessage(uid, text),
    (async () => {
      const { notifyTelegramServerButtons } = await import("@/lib/telegramNotifyServer");
      await notifyTelegramServerButtons(uid, `🔑 <b>MiliGram — код входа</b>\n\n<code>${code}</code>\n\nУстройство: ${info.deviceName}${info.place ? `\nМесто: ${info.place}` : ""}\n\n⚠️ Никому не сообщайте этот код. Действует 10 минут.`, [[{ text: "📋 Копировать код", copy_text: { text: code } }]]);
    })(),
  ]);
}

/** Проверка кода: true — устройство подтверждено. 5 попыток на код. */
export async function checkLoginCode(uid: string, deviceId: string, code: string): Promise<"ok" | "bad" | "expired" | "locked"> {
  const ref = adminDb().collection("messengerSessions").doc(uid).collection("list").doc(deviceId);
  const d = (await ref.get()).data();
  if (!d?.codeHash || !d.codeExp || d.codeExp < Date.now()) return "expired";
  if ((d.tries ?? 0) >= 5) return "locked";
  const h = createHash("sha256").update(`${uid}:${deviceId}:${code}`).digest("hex");
  if (h !== d.codeHash) { await ref.update({ tries: (d.tries ?? 0) + 1 }); return "bad"; }
  await ref.update({ pending: false, codeHash: FieldValue.delete(), codeExp: FieldValue.delete(), tries: FieldValue.delete() });
  flagsCache.delete(`${uid}/${deviceId}`);
  return "ok";
}

/** Короткое описание устройства из User-Agent: «iPhone · Safari», «Windows · Chrome». */
export function describeDevice(ua: string): string {
  const os = /iPhone|iPad/.test(ua) ? (/iPad/.test(ua) ? "iPad" : "iPhone") : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "Устройство";
  const br = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /YaBrowser/.test(ua) ? "Яндекс Браузер" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "браузер";
  return `${os} · ${br}`;
}

// ---- Регистрация только через Telegram-бота ----

export const TG_BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT || "veloxtrade_robot";

/** Заявка на привязку Telegram (её понимает существующий вебхук бота: t.me/<бот>?start=<код> -> telegramLinks/{uid}). */
export async function createLinkRequest(uid: string): Promise<{ code: string; botUrl: string }> {
  const code = secureRandomToken(10); // короткий код только из букв и цифр: ссылка t.me/…?start=<код> открывается без сюрпризов
  await adminDb().collection("telegramLinkRequests").doc(code).set({ uid, createdAt: Date.now(), source: "miligram" });
  return { code, botUrl: `https://t.me/${TG_BOT}?start=${code}` };
}

/** Один Telegram — один аккаунт MiliGram: true, если этот чат уже привязан к ДРУГОМУ существующему аккаунту. */
export async function telegramConflict(uid: string, chatId: number): Promise<boolean> {
  const db = adminDb();
  const snap = await db.collection("telegramLinks").where("chatId", "==", chatId).limit(5).get();
  for (const d of snap.docs) {
    if (d.id !== uid && (await db.collection("messengerAccounts").doc(d.id).get()).exists) return true;
  }
  return false;
}
