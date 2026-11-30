import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { rateLimit, ipKey } from "@/lib/apiRateLimit";
import { fail, requireMessenger } from "@/lib/messenger/server";
import { channelsOf, checkActionCode, issueActionCode, planEmpty, planOf, sentToOf, viaOf } from "@/lib/messenger/loginSecurity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { confirm: "УДАЛИТЬ" } — удалить свой аккаунт MiliGram.
 *  - освобождает @username (и дополнительные), удаляет профиль мессенджера и привязку Telegram;
 *  - выходит из групп и каналов (личные переписки остаются у собеседников);
 *  - если у человека нет аккаунта на сайте Velox Trade (users/{uid}) — удаляет и вход (почту/пароль), чтобы можно было зарегистрироваться заново;
 *    если сайт-аккаунт есть — вход остаётся, удаляется только MiliGram.
 */
export async function POST(req: NextRequest) {
  const me = await requireMessenger(req);
  if ("error" in me) return me.error;
  if (!(await rateLimit(ipKey(req, `msgr_delete_account_${me.uid}`), 5, 60 * 60_000))) return fail("Слишком много попыток, попробуй позже", 429);
  const b = await req.json().catch(() => ({}));
  if (String(b.confirm ?? "").trim().toUpperCase() !== "УДАЛИТЬ") return fail("Напиши слово УДАЛИТЬ для подтверждения");
  if (me.account.bot) return fail("Аккаунт бота удаляется в конструкторе ботов", 400);

  const uid = me.uid;
  const db = adminDb();

  // подтверждение кодом (в бота и/или на почту — как выбрано в «Код при входе»; при «выключено» берём авто-режим)
  const plan = planOf(viaOf(me.account) === "off" ? "auto" : viaOf(me.account), await channelsOf(uid));
  if (!planEmpty(plan)) {
    const code = String(b.code ?? "").replace(/\D/g, "");
    if (code.length !== 6) {
      try { await issueActionCode(uid, "delete", plan); } catch (e) { console.error("delete code send error:", e); return fail("Не удалось отправить код подтверждения. Попробуй ещё раз", 500); }
      return NextResponse.json({ ok: false, needCode: true, sentTo: sentToOf(plan) });
    }
    const chk = await checkActionCode(uid, "delete", code);
    if (chk === "expired") return fail("Код устарел — нажми «Удалить» ещё раз, чтобы получить новый", 410);
    if (chk === "locked") return fail("Слишком много неверных попыток — запроси новый код", 429);
    if (chk === "bad") return fail("Неверный код", 400);
  }
  try {
    // 1) @username и дополнительные юзернеймы
    const handles = [me.account.handle, ...(me.account.aliases ?? [])].filter(Boolean).map((h) => String(h).toLowerCase());
    await Promise.allSettled(
      handles.map(async (h) => {
        const ref = db.collection("messengerHandles").doc(h);
        const s = await ref.get();
        if (s.exists && s.data()?.uid === uid) await ref.delete();
      })
    );

    // 2) выходим из групп и каналов (личные чаты остаются у собеседников)
    const chats = await db.collection("messengerChats").where("members", "array-contains", uid).limit(450).get();
    let batch = db.batch();
    let n = 0;
    for (const d of chats.docs) {
      if (d.data().type === "dm") continue;
      batch.update(d.ref, { members: FieldValue.arrayRemove(uid), admins: FieldValue.arrayRemove(uid) });
      if (++n % 400 === 0) { await batch.commit(); batch = db.batch(); }
    }
    if (n % 400 !== 0) await batch.commit();

    // 3) профиль, заявки, привязка Telegram
    await Promise.allSettled([
      db.collection("messengerAccounts").doc(uid).delete(),
      db.collection("messengerPending").doc(uid).delete(),
      db.collection("telegramLinks").doc(uid).delete(),
    ]);

    // 4) вход: удаляем, только если это был «чисто MiliGram» аккаунт без профиля на сайте
    const site = await db.collection("users").doc(uid).get();
    if (!site.exists) await adminAuth().deleteUser(uid).catch(() => {});
    return NextResponse.json({ ok: true, authDeleted: !site.exists });
  } catch (e: any) {
    console.error("messenger/delete-account:", e?.message || e);
    return fail("Не удалось удалить аккаунт. Попробуй ещё раз или напиши в поддержку", 500);
  }
}
