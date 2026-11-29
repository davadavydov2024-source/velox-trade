import { NextRequest, NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { sendMail } from "@/lib/mailer";
import { rateLimit, ipKey } from "@/lib/apiRateLimit";
import { randomCode6 } from "@/lib/secureRandom";
import { validateEmail } from "@/lib/emailValidation";
import { verificationEmail } from "@/lib/emailTemplates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RESEND_COOLDOWN_MS = 30 * 1000; // не чаще раза в 30 секунд на один email

/**
 * Шаг 1 регистрации: проверяем адрес (формат, одноразовые домены, MX), что аккаунта с ним ещё нет,
 * генерируем 6-значный код и отправляем письмо через lib/mailer (SMTP_USER + SMTP_PASS).
 */
export async function POST(req: NextRequest) {
  try {
    if (!(await rateLimit(ipKey(req, "email_send"), 10, 60 * 60_000))) {
      return NextResponse.json({ error: "Слишком много запросов, попробуй позже" }, { status: 429 });
    }
    const body = await req.json();
    const check = await validateEmail(body?.email);
    if (!check.ok) {
      return NextResponse.json({ error: check.error, suggestion: check.suggestion }, { status: 400 });
    }
    const normalized = check.email;

    let existingUid: string | null = null;
    try {
      existingUid = (await adminAuth().getUserByEmail(normalized)).uid;
    } catch (e: any) {
      if (e?.code && e.code !== "auth/user-not-found") throw e;
    }
    if (existingUid) {
      // MiliGram: недозавершённую регистрацию (аккаунт в Auth есть, заявка messengerPending осталась) можно довести до конца.
      const pending = body?.purpose === "messenger" ? (await adminDb().collection("messengerPending").doc(existingUid).get()).exists : false;
      if (!pending) return NextResponse.json({ error: "Этот email уже зарегистрирован — войди в аккаунт" }, { status: 409 });
    }

    const db = adminDb();
    const ref = db.collection("emailVerificationCodes").doc(normalized);
    const snap = await ref.get();
    const existing = snap.exists ? (snap.data() as { createdAt: number }) : null;
    if (existing && Date.now() - existing.createdAt < RESEND_COOLDOWN_MS) {
      const wait = Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - existing.createdAt)) / 1000);
      return NextResponse.json({ error: `Код уже отправлен — повторно можно через ${wait} сек.`, retryAfter: wait }, { status: 429 });
    }

    const code = randomCode6();
    await ref.set({ code, createdAt: Date.now(), attempts: 0, verified: false });

    const { subject, html } = verificationEmail(code);
    try {
      await sendMail(normalized, subject, html);
    } catch (err) {
      await ref.delete().catch(() => {}); // письмо не ушло — не держим «мёртвый» код и не блокируем повтор
      throw err;
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error("auth/email-code/send error:", err);
    if (err?.message?.includes("не настроен")) {
      return NextResponse.json({ error: "Отправка почты не настроена на сервере — обратись к разработчику" }, { status: 500 });
    }
    return NextResponse.json({ error: "Не удалось отправить код. Проверь адрес и попробуй ещё раз" }, { status: 500 });
  }
}
