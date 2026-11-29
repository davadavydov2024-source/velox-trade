import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { fail, requireMessenger, dmChatId } from "@/lib/messenger/server";
import { AI_UID, aiGreeting, ensureAiBot, ensureAiChat } from "@/lib/messenger/aibot";
import { adminDb } from "@/lib/firebaseAdmin";

export const runtime = "nodejs";

/** POST — открыть чат с мини-ботом MiliGram AI (создаётся при первом обращении, бот сам здоровается). → { chatId } */
export async function POST(req: NextRequest) {
  const me = await requireMessenger(req);
  if ("error" in me) return me.error;
  if (!(await rateLimit(`msgr_ai_open_${me.uid}`, 20, 60_000))) return fail("Слишком часто", 429);
  await ensureAiBot();
  const existed = (await adminDb().collection("messengerChats").doc(dmChatId(AI_UID, me.uid)).get()).exists;
  const chat = await ensureAiChat(me.uid);
  if (!existed) await aiGreeting(me.uid);
  return NextResponse.json({ chatId: chat.id });
}
