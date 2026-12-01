import { NextRequest, NextResponse } from "next/server";
import { pump } from "@/lib/messenger/federation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Опрашивает очередь Notify, обрабатывает события и повторяет недоставленное. Защита: CRON_SECRET (заголовок Authorization: Bearer ...).
 * ?sec=N — сколько секунд работать (5–55, по умолчанию 50). На тарифе Hobby cron Vercel чаще раза в сутки не запускается,
 * поэтому адрес дёргает внешний планировщик (cron-job.org) раз в минуту, например с ?sec=25.
 */
export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  try {
    const sec = Math.min(55, Math.max(5, Number(req.nextUrl.searchParams.get("sec")) || 50));
    return NextResponse.json({ ok: true, ...(await pump(sec * 1000)) });
  } catch (e) {
    console.error("notify-federation:", (e as Error)?.message);
    return NextResponse.json({ ok: false, error: (e as Error)?.message }, { status: 500 });
  }
}
