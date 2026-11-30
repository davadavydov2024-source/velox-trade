import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { rateLimit } from "@/lib/rateLimit";
import { canDo, fail, loadChat, requireMessenger, safeEqual } from "@/lib/messenger/server";
import { MAX_MESSAGE_TEXT } from "@/lib/messenger/types";
import { MAX_AHEAD_MS, MAX_SCHEDULED_PER_USER, MIN_AHEAD_MS, SCHEDULED, SCHEDULED_FAILED, deliverById, deliverDue, scheduleBlockReason } from "@/lib/messenger/scheduled";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST { op: "create", chatId, text, sendAt (мс), replyTo?, silent? } -> { id }
 *      { op: "list", chatId? } -> { pending: [...], failed: [...] }
 *      { op: "cancel", id } | { op: "dismiss", id } (убрать из «не отправлено») | { op: "now", id } (отправить сразу)
 *      { op: "run" } — отправить свои просроченные (клиент дёргает, пока приложение открыто) -> { sent, failed }
 * GET — для cron: заголовок Authorization: Bearer $CRON_SECRET, отправляет просроченные у всех пользователей.
 */
export async function POST(req: NextRequest) {
  const me = await requireMessenger(req);
  if ("error" in me) return me.error;
  const b = await req.json().catch(() => ({}));
  const db = adminDb();
  const op = String(b.op ?? "");

  if (op === "run") {
    if (!(await rateLimit(`msgr_sched_run_${me.uid}`, 30, 60_000))) return NextResponse.json({ sent: 0, failed: 0 });
    return NextResponse.json(await deliverDue({ uid: me.uid }));
  }

  if (op === "list") {
    const [p, f] = await Promise.all([
      db.collection(SCHEDULED).where("uid", "==", me.uid).get(),
      db.collection(SCHEDULED_FAILED).where("uid", "==", me.uid).get(),
    ]);
    const chatId = typeof b.chatId === "string" ? b.chatId : null;
    const map = (d: FirebaseFirestore.QueryDocumentSnapshot) => ({ id: d.id, ...d.data() }) as Record<string, any>;
    const pending = p.docs.map(map).filter((x) => !chatId || x.chatId === chatId).sort((a, c) => a.sendAt - c.sendAt);
    const failed = f.docs.map(map).filter((x) => !chatId || x.chatId === chatId).sort((a, c) => c.failedAt - a.failedAt).slice(0, 20);
    return NextResponse.json({ pending, failed });
  }

  if (op === "cancel" || op === "dismiss" || op === "now") {
    const id = String(b.id ?? "");
    if (!id || id.includes("/")) return fail("id обязателен");
    if (op === "now") {
      const r = await deliverById(id, me.uid);
      if (r === "gone") return fail("Сообщение уже отправлено или отменено", 404);
      if (r === "failed") return fail("Не удалось отправить сейчас — смотри раздел «Не отправлено»", 409);
      return NextResponse.json({ ok: true });
    }
    const ref = db.collection(op === "cancel" ? SCHEDULED : SCHEDULED_FAILED).doc(id);
    const s = await ref.get();
    if (!s.exists || s.data()?.uid !== me.uid) return fail("Не найдено", 404);
    await ref.delete();
    return NextResponse.json({ ok: true });
  }

  if (op !== "create") return fail("Неизвестная операция");
  if (!(await rateLimit(`msgr_sched_${me.uid}`, 20, 60_000))) return fail("Слишком часто, подожди немного", 429);

  const loaded = await loadChat(b.chatId, me.uid);
  if ("error" in loaded) return loaded.error;
  const { chat } = loaded;
  const block = scheduleBlockReason(chat);
  if (block) return fail(block, 403);
  if (!canDo(chat, me.uid, "sendMessages")) return fail(chat.type === "channel" ? "В канале пишут только админы" : "Тебе запрещено писать в этот чат", 403);

  const text = typeof b.text === "string" ? b.text.trim() : "";
  if (!text) return fail("Пустое сообщение");
  if (text.length > MAX_MESSAGE_TEXT) return fail(`Сообщение длиннее ${MAX_MESSAGE_TEXT} символов`);
  const sendAt = Number(b.sendAt);
  const now = Date.now();
  if (!Number.isFinite(sendAt) || sendAt < now + MIN_AHEAD_MS) return fail("Выбери время в будущем");
  if (sendAt > now + MAX_AHEAD_MS) return fail("Можно отложить максимум на год вперёд");

  const count = (await db.collection(SCHEDULED).where("uid", "==", me.uid).get()).size;
  if (count >= MAX_SCHEDULED_PER_USER) return fail(`Можно держать не больше ${MAX_SCHEDULED_PER_USER} отложенных сообщений`, 429);

  const replyId = typeof b.replyTo === "string" && b.replyTo.length < 128 && !b.replyTo.includes("/") ? b.replyTo : undefined;
  const ref = db.collection(SCHEDULED).doc();
  await ref.set({ uid: me.uid, chatId: chat.id, text, sendAt: Math.round(sendAt), createdAt: now, ...(replyId ? { replyTo: replyId } : {}), ...(b.silent === true ? { silent: true } : {}) });
  return NextResponse.json({ id: ref.id });
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return fail("CRON_SECRET не задан на сервере", 503);
  const h = req.headers.get("authorization") ?? "";
  if (!safeEqual(h, `Bearer ${secret}`)) return fail("Нет доступа", 401);
  return NextResponse.json(await deliverDue({ limit: 100 }));
}
