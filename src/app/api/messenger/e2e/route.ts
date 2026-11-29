import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { rateLimit } from "@/lib/rateLimit";
import { fail, requireMessenger } from "@/lib/messenger/server";
import { validPub } from "@/lib/messenger/e2eServer";

export const runtime = "nodejs";

/**
 * Секретный чат: собеседник принимает или отклоняет приглашение.
 * POST { chatId, action: "accept" | "decline", pub? } — pub: публичный ключ ECDH P-256 принимающей стороны (JWK).
 * Публичный ключ записывается один раз и больше не меняется — подмену ключа клиенты обнаружат.
 */
export async function POST(req: NextRequest) {
  const me = await requireMessenger(req);
  if ("error" in me) return me.error;
  if (!(await rateLimit(`msgr_e2e_${me.uid}`, 30, 60 * 60_000))) return fail("Слишком часто, подожди немного", 429);

  const b = await req.json().catch(() => ({}));
  const chatId = typeof b.chatId === "string" ? b.chatId : "";
  if (!chatId || chatId.length > 128 || chatId.includes("/")) return fail("Чат не найден", 404);
  const action = b.action === "accept" || b.action === "decline" ? b.action : null;
  if (!action) return fail("Действие: accept или decline");
  const pub = action === "accept" ? validPub(b.pub) : null;
  if (action === "accept" && !pub) return fail("Некорректный ключ шифрования");

  const db = adminDb();
  const ref = db.collection("messengerChats").doc(chatId);
  const now = Date.now();
  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const chat = snap.data() as { secret?: boolean; members?: string[]; createdBy?: string; e2e?: { status?: string } } | undefined;
      if (!snap.exists || !chat?.secret || !chat.members?.includes(me.uid)) throw new Error("not-found");
      if (chat.createdBy === me.uid) throw new Error("own");
      if (chat.e2e?.status !== "pending") throw new Error("not-pending");
      if (action === "accept") {
        tx.update(ref, { "e2e.status": "active", [`e2e.pub.${me.uid}`]: pub, updatedAt: now, lastMessage: { text: "🔒 Секретный чат начат", kind: "system", from: me.uid, at: now } });
      } else {
        tx.update(ref, { "e2e.status": "declined", updatedAt: now, lastMessage: { text: "🔒 Приглашение отклонено", kind: "system", from: me.uid, at: now } });
      }
    });
  } catch (e: any) {
    const m = e?.message;
    if (m === "not-found") return fail("Чат не найден", 404);
    if (m === "own") return fail("Приглашение должен принять собеседник", 403);
    if (m === "not-pending") return fail("Приглашение уже обработано", 409);
    throw e;
  }
  // отправителю — уведомление в счётчик непрочитанных (чтобы он увидел, что чат готов)
  const chat = (await ref.get()).data() as { members?: string[] } | undefined;
  const other = chat?.members?.find((m) => m !== me.uid);
  if (other) await db.collection("messengerUserChats").doc(other).collection("chats").doc(chatId).set({ unread: FieldValue.increment(1) }, { merge: true }).catch(() => {});
  return NextResponse.json({ ok: true });
}
