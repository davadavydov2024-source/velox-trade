import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { fail, requireMessenger } from "@/lib/messenger/server";
import { LOGIN_VIA, type LoginVia, channelsOf, maskEmail, planOf, sentToOf, viaOf } from "@/lib/messenger/loginSecurity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const view = async (uid: string, account: unknown) => {
  const ch = await channelsOf(uid);
  const via = viaOf(account);
  return { via, bot: ch.bot, email: ch.email ? maskEmail(ch.email) : null, effective: sentToOf(planOf(via, ch)) };
};

/** GET — как сейчас защищён вход: режим, доступные каналы (бот / почта) и куда реально уйдёт код. */
export async function GET(req: NextRequest) {
  const me = await requireMessenger(req);
  if ("error" in me) return me.error;
  return NextResponse.json(await view(me.uid, me.account));
}

/** POST { via } — выбрать, куда присылать код при входе с нового устройства: auto | bot | email | both | off. */
export async function POST(req: NextRequest) {
  const me = await requireMessenger(req);
  if ("error" in me) return me.error;
  const b = await req.json().catch(() => ({}));
  const via = b.via as LoginVia;
  if (!LOGIN_VIA.includes(via)) return fail("Неизвестный режим");
  const ch = await channelsOf(me.uid);
  if (via === "bot" && !ch.bot) return fail("Сначала привяжи Telegram-бота: Настройки → Безопасность → Вход и пароль");
  if (via === "email" && !ch.email) return fail("Сначала добавь почту и пароль: Настройки → Безопасность → Вход и пароль");
  if (via === "both" && (!ch.bot || !ch.email)) return fail("Для режима «Бот и почта» нужны и привязанный бот, и почта");
  await adminDb().collection("messengerAccounts").doc(me.uid).update({ loginCodeVia: via });
  return NextResponse.json(await view(me.uid, { loginCodeVia: via }));
}
