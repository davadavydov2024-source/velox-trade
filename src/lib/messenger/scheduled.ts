import { adminDb } from "@/lib/firebaseAdmin";
import { canDo, isDmBlocked, loadChat, postMessage, previewOf } from "@/lib/messenger/server";
import { chargePaidMessage, markFreeReply, refundPaidMessage } from "@/lib/messenger/paid";
import { DATING_UID } from "@/lib/messenger/dating";
import { AI_UID } from "@/lib/messenger/aibot";
import { isBotUid } from "@/lib/messenger/bots";
import { SUPPORT_UID } from "@/lib/messenger/support";
import type { MessengerAccount } from "@/lib/messenger/types";

/** Отложенные сообщения (только текст): ждут в messengerScheduled, после отправки/сбоя удаляются; сбои — в messengerScheduledFailed. */
export const SCHEDULED = "messengerScheduled";
export const SCHEDULED_FAILED = "messengerScheduledFailed";
export const MAX_SCHEDULED_PER_USER = 50;
export const MIN_AHEAD_MS = 10_000;
export const MAX_AHEAD_MS = 366 * 24 * 3600_000;

export interface ScheduledMsg {
  id: string;
  uid: string;
  chatId: string;
  text: string;
  sendAt: number;
  createdAt: number;
  replyTo?: string;
  silent?: boolean;
  error?: string;
}

/** Можно ли планировать в этом чате: возвращает текст причины отказа или null. */
export function scheduleBlockReason(chat: { secret?: boolean; service?: boolean; type: string; members: string[] }): string | null {
  if (chat.secret) return "В секретных чатах отложенная отправка недоступна: сообщения шифруются на твоём устройстве";
  if (chat.service) return "В служебный чат писать нельзя";
  if (chat.type === "dm" && chat.members.some((m) => m === DATING_UID || m === AI_UID || m === SUPPORT_UID || isBotUid(m))) return "Ботам отложенные сообщения не отправляются";
  return null;
}

async function deliverOne(m: ScheduledMsg): Promise<void> {
  const db = adminDb();
  const accSnap = await db.collection("messengerAccounts").doc(m.uid).get();
  if (!accSnap.exists) throw new Error("Аккаунт не найден");
  const account = accSnap.data() as MessengerAccount;
  if (account.banned) throw new Error("Доступ к мессенджеру закрыт");
  const sender = { uid: m.uid, account };
  const loaded = await loadChat(m.chatId, m.uid);
  if ("error" in loaded) throw new Error("Чат недоступен или ты больше не участник");
  const { chat } = loaded;
  const block = scheduleBlockReason(chat);
  if (block) throw new Error(block);
  if (!canDo(chat, m.uid, "sendMessages")) throw new Error(chat.type === "channel" ? "В канале пишут только админы" : "Тебе запрещено писать в этот чат");
  if (await isDmBlocked(chat, m.uid)) throw new Error("Нельзя писать этому пользователю");

  let replyTo: { msgId: string; from: string; preview: string } | undefined;
  if (m.replyTo) {
    const r = (await db.collection("messengerChats").doc(chat.id).collection("messages").doc(m.replyTo).get()).data();
    if (r && !r.deletedForAll) replyTo = { msgId: m.replyTo, from: r.from, preview: previewOf(r.kind, r.text) };
  }
  // платные сообщения: списываем так же, как при обычной отправке (без обхода оплаты)
  const paid = await chargePaidMessage(chat, sender);
  if ("error" in paid) {
    const j = await paid.error.json().catch(() => ({}));
    throw new Error(j?.error || "Не удалось списать оплату за сообщение");
  }
  try {
    await postMessage({ chat, sender, kind: "text", text: m.text, replyTo, silent: m.silent === true });
  } catch (e) {
    if (paid.charged) await refundPaidMessage(m.uid, paid.charged).catch(() => {});
    throw e;
  }
  await markFreeReply(chat, sender);
}

/** Забирает сообщение у очереди (только один исполнитель выигрывает) и отправляет. */
export async function deliverById(id: string, onlyUid?: string): Promise<"sent" | "failed" | "gone"> {
  const db = adminDb();
  const ref = db.collection(SCHEDULED).doc(id);
  const claimed = await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) return null;
    const d = s.data() as Omit<ScheduledMsg, "id">;
    if (onlyUid && d.uid !== onlyUid) return null;
    tx.delete(ref);
    return { id, ...d } as ScheduledMsg;
  });
  if (!claimed) return "gone";
  try {
    await deliverOne(claimed);
    return "sent";
  } catch (e) {
    const error = (e instanceof Error ? e.message : "Не удалось отправить").slice(0, 200);
    const { id: _omit, ...rest } = claimed;
    void _omit;
    await db.collection(SCHEDULED_FAILED).doc(id).set({ ...rest, error, failedAt: Date.now() }).catch(() => {});
    return "failed";
  }
}

/** Отправляет всё, что уже пора: для одного пользователя (его приложение открыто) или для всех (cron). */
export async function deliverDue(opts: { uid?: string; limit?: number } = {}): Promise<{ sent: number; failed: number }> {
  const db = adminDb();
  const now = Date.now();
  const limit = opts.limit ?? 40;
  let ids: string[];
  if (opts.uid) {
    const snap = await db.collection(SCHEDULED).where("uid", "==", opts.uid).get();
    ids = snap.docs.filter((d) => (d.data().sendAt as number) <= now).map((d) => d.id).slice(0, limit);
  } else {
    const snap = await db.collection(SCHEDULED).where("sendAt", "<=", now).orderBy("sendAt").limit(limit).get();
    ids = snap.docs.map((d) => d.id);
  }
  let sent = 0, failed = 0;
  for (const id of ids) {
    const r = await deliverById(id, opts.uid);
    if (r === "sent") sent++;
    else if (r === "failed") failed++;
  }
  return { sent, failed };
}
