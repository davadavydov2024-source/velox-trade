import { NextRequest, NextResponse } from "next/server";
import { rateLimit, ipKey } from "@/lib/apiRateLimit";
import { validateEmail } from "@/lib/emailValidation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Живая проверка адреса на странице регистрации (формат, одноразовые домены, MX). Не раскрывает, занят ли email. */
export async function POST(req: NextRequest) {
  try {
    if (!(await rateLimit(ipKey(req, "email_check"), 60, 10 * 60_000))) {
      return NextResponse.json({ error: "Слишком часто" }, { status: 429 });
    }
    const { email } = await req.json();
    const r = await validateEmail(email);
    return NextResponse.json({ ok: r.ok, error: r.error, suggestion: r.suggestion });
  } catch {
    return NextResponse.json({ error: "Не удалось проверить адрес" }, { status: 500 });
  }
}
