import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { HANDLE_RE, RESERVED_HANDLES } from "@/lib/messenger/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Публичная проверка @username на экране регистрации (до входа в аккаунт): GET ?handle=имя -> { ok, error? }. */
export async function GET(req: NextRequest) {
  if (!(await rateLimit(`msgr_handle_public_${clientIp(req)}`, 120, 10 * 60_000))) {
    return NextResponse.json({ ok: false, error: "Слишком часто — подожди немного" }, { status: 429 });
  }
  const h = (req.nextUrl.searchParams.get("handle") ?? "").trim().toLowerCase().replace(/^@/, "");
  if (!HANDLE_RE.test(h)) return NextResponse.json({ ok: false, error: "От 4 до 24 символов: латиница, цифры и _, начинается с буквы" });
  if (RESERVED_HANDLES.has(h) || (await adminDb().collection("messengerHandles").doc(h).get()).exists) {
    return NextResponse.json({ ok: false, error: "Этот @username занят" });
  }
  return NextResponse.json({ ok: true });
}
