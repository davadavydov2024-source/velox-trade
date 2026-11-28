import { NextRequest, NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { rateLimit, ipKey } from "@/lib/apiRateLimit";
import { randomToken } from "@/lib/secureRandom";
import { validateEmail } from "@/lib/emailValidation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RESERVED = new Set(["admin", "administrator", "support", "moderator", "mod", "staff", "system", "root", "owner", "help", "official", "bot", "null", "undefined", "api", "www"]);

/**
 * Регистрация через Telegram-бота, шаг 1. Раньше клиент писал заявку в Firestore сам, и сервер
 * ничего не проверял. Теперь заявку создаёт сервер: валидирует имя, юзернейм, возраст и почту
 * (те же правила, что и в обычной регистрации), отказывает, если такой аккаунт уже есть.
 */
export async function POST(req: NextRequest) {
  try {
    if (!(await rateLimit(ipKey(req, "tg_register_start"), 10, 60 * 60_000))) {
      return NextResponse.json({ error: "Слишком много запросов, попробуй позже" }, { status: 429 });
    }
    const body = await req.json();
    const displayName = typeof body?.name === "string" ? body.name.trim() : "";
    const username = typeof body?.username === "string" ? body.username.trim().toLowerCase() : "";
    const age = Number(body?.age);

    if (displayName.length < 1 || displayName.length > 50) {
      return NextResponse.json({ error: "Введи имя (до 50 символов)" }, { status: 400 });
    }
    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
      return NextResponse.json({ error: "Юзернейм: 3-20 символов, только латиница, цифры и подчёркивание" }, { status: 400 });
    }
    if (RESERVED.has(username)) {
      return NextResponse.json({ error: "Этот юзернейм зарезервирован, выбери другой" }, { status: 400 });
    }
    if (!Number.isInteger(age) || age < 6 || age > 120) {
      return NextResponse.json({ error: "Укажи реальный возраст (от 6 до 120)" }, { status: 400 });
    }

    const check = await validateEmail(body?.email);
    if (!check.ok) return NextResponse.json({ error: check.error, suggestion: check.suggestion }, { status: 400 });
    const email = check.email;

    try {
      await adminAuth().getUserByEmail(email);
      return NextResponse.json({ error: "Этот email уже зарегистрирован — войди в аккаунт" }, { status: 409 });
    } catch (e: any) {
      if (e?.code && e.code !== "auth/user-not-found") throw e;
    }

    const db = adminDb();
    if ((await db.collection("usernames").doc(username).get()).exists) {
      return NextResponse.json({ error: "Этот юзернейм уже занят" }, { status: 409 });
    }

    const code = randomToken(10);
    await db.collection("telegramRegisterRequests").doc(code).set({
      email,
      displayName,
      username,
      age,
      status: "pending",
      createdAt: Date.now(),
    });
    return NextResponse.json({ ok: true, code });
  } catch (err) {
    console.error("auth/tg-register/start error:", err);
    return NextResponse.json({ error: "Не удалось начать регистрацию" }, { status: 500 });
  }
}
