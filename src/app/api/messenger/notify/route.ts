import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { rateLimit } from "@/lib/rateLimit";
import { fail, requireMessenger } from "@/lib/messenger/server";
import { FedHttpError, fedEnabled, isNotifyId } from "@/lib/messenger/federationClient";
import { acceptRequest, declineRequest, linksOf, pullThrottled, reconcileOutgoing, requestLink, revokeLink, shadowUid } from "@/lib/messenger/federation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — свой ID, подтверждённые связи, входящие и исходящие заявки Notify. */
export async function GET(req: NextRequest) {
  const me = await requireMessenger(req);
  if ("error" in me) return me.error;
  if (!fedEnabled()) return NextResponse.json({ enabled: false, myId: me.uid, links: [], requests: [], outgoing: [] });
  await reconcileOutgoing(me.uid).catch(() => {});
  const [links, reqs] = await Promise.all([linksOf(me.uid), adminDb().collection("federationRequests").where("uid", "==", me.uid).where("status", "==", "pending").limit(50).get()]);
  const now = Date.now();
  const live = reqs.docs.filter((d) => d.data().expiresAt > now);
  // getAll() без аргументов в Firestore падает — а пока связей нет, список пуст
  const names = links.length ? await adminDb().getAll(...links.map((l) => adminDb().collection("messengerAccounts").doc(shadowUid(l.notifyId)))) : [];
  return NextResponse.json({
    enabled: true, myId: me.uid,
    links: links.map((l, i) => ({ notifyId: l.notifyId, chatId: l.chatId, name: names[i].data()?.displayName ?? `Notify ${l.notifyId}`, since: l.createdAt })),
    requests: live.filter((d) => d.data().direction === "in").map((d) => ({ requestId: d.id, notifyId: d.data().notifyId, createdAt: d.data().createdAt })),
    outgoing: live.filter((d) => d.data().direction === "out").map((d) => ({ requestId: d.id, notifyId: d.data().notifyId, createdAt: d.data().createdAt })),
  });
}

/** POST { action: "request", notifyId } | { action: "accept"|"decline", requestId } | { action: "revoke", notifyId } */
export async function POST(req: NextRequest) {
  const me = await requireMessenger(req);
  if ("error" in me) return me.error;
  if (!fedEnabled()) return fail("Связь с Notify не настроена", 503);
  const b = await req.json().catch(() => ({}));
  if (b.action === "sync") { await pullThrottled(); return NextResponse.json({ ok: true }); } // опрос очереди Notify из открытого приложения
  if (!(await rateLimit(`msgr_notify_${me.uid}`, 20, 60_000))) return fail("Слишком часто", 429);
  try {
    if (b.action === "request") {
      if (!isNotifyId(b.notifyId)) return fail("ID Notify — число");
      return NextResponse.json({ ok: true, result: await requestLink(me.uid, b.notifyId) });
    }
    if (b.action === "accept" || b.action === "decline") {
      if (typeof b.requestId !== "string" || !/^[0-9a-fA-F-]{36}$/.test(b.requestId)) return fail("requestId обязателен");
      if (b.action === "accept") { const l = await acceptRequest(me.uid, b.requestId); return NextResponse.json({ ok: true, chatId: l.chatId }); }
      await declineRequest(me.uid, b.requestId);
      return NextResponse.json({ ok: true });
    }
    if (b.action === "revoke") {
      if (!isNotifyId(b.notifyId)) return fail("ID Notify — число");
      await revokeLink(me.uid, b.notifyId);
      return NextResponse.json({ ok: true });
    }
    return fail("action: request, accept, decline или revoke");
  } catch (e) {
    if (e instanceof FedHttpError) return fail(e.status === 404 ? "Аккаунт Notify не найден или недоступен" : "Notify сейчас не отвечает, попробуй позже", e.status === 404 ? 404 : 502);
    return fail((e as Error)?.message || "Ошибка", 400);
  }
}
