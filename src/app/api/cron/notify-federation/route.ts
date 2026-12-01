import { NextRequest, NextResponse } from "next/server";
import { pump } from "@/lib/messenger/federation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Раз в минуту (vercel.json -> crons): ~50 с опрашивает очередь Notify, обрабатывает события и повторяет недоставленное. Защита: CRON_SECRET. */
export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await pump(50_000)) });
  } catch (e) {
    console.error("notify-federation:", (e as Error)?.message);
    return NextResponse.json({ ok: false, error: (e as Error)?.message }, { status: 500 });
  }
}
