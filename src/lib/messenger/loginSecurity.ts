import { createHash, randomInt } from "crypto";
import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { sendMail } from "@/lib/mailer";
import { actionCodeEmail, loginCodeEmail } from "@/lib/emailTemplates";
import { LOGIN_CODE_MARK, sendServiceMessage } from "./server";

/**
 * Код подтверждения при входе с нового устройства и при опасных действиях (удаление аккаунта).
 * Куда слать, выбирает владелец аккаунта (messengerAccounts.loginCodeVia):
 *  auto — в Telegram-бота, а если он не привязан — на почту; bot — в бота (+ чат «MiliGram Push»); email — на почту;
 *  both — и туда, и туда; off — без кода. Если выбранного канала нет, берём доступный; если нет ни одного — код не требуется (чтобы не запереть аккаунт).
 */
export type LoginVia = "auto" | "bot" | "email" | "both" | "off";
export const LOGIN_VIA: LoginVia[] = ["auto", "bot", "email", "both", "off"];
export const viaOf = (account: unknown): LoginVia => {
  const v = (account as { loginCodeVia?: string } | null | undefined)?.loginCodeVia;
  return (LOGIN_VIA as string[]).includes(v ?? "") ? (v as LoginVia) : "auto";
};

export interface Channels { bot: boolean; email: string | null }
export interface Plan { bot: boolean; email: string | null }

/** Какие каналы у человека вообще есть: привязанный Telegram-бот и настоящая почта (служебная @telegram.local не считается). */
export async function channelsOf(uid: string): Promise<Channels> {
  const [link, user] = await Promise.all([
    adminDb().collection("telegramLinks").doc(uid).get(),
    adminAuth().getUser(uid).catch(() => null),
  ]);
  const mail = user?.email && !user.email.endsWith("@telegram.local") ? user.email : null;
  return { bot: link.exists, email: mail };
}

export function planOf(via: LoginVia, ch: Channels): Plan {
  if (via === "off") return { bot: false, email: null };
  if (via === "both") return { bot: ch.bot, email: ch.email };
  if (via === "email") return ch.email ? { bot: false, email: ch.email } : { bot: ch.bot, email: null };
  return ch.bot ? { bot: true, email: null } : { bot: false, email: ch.email }; // auto и bot
}
export const planEmpty = (p: Plan) => !p.bot && !p.email;

export const maskEmail = (e: string) => {
  const [n, d] = e.split("@");
  return `${n.slice(0, 2)}${"*".repeat(Math.max(1, Math.min(5, n.length - 2)))}@${d}`;
};
export const sentToOf = (p: Plan) => ({ bot: p.bot, email: p.email ? maskEmail(p.email) : null });

const hash = (uid: string, scope: string, code: string) => createHash("sha256").update(`${uid}:${scope}:${code}`).digest("hex");
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

async function deliver(uid: string, plan: Plan, code: string, m: { service: string; tg: string; mail: { subject: string; html: string } }) {
  const jobs: Promise<unknown>[] = [];
  if (plan.bot) {
    jobs.push(sendServiceMessage(uid, m.service));
    jobs.push((async () => {
      const { notifyTelegramServerButtons } = await import("@/lib/telegramNotifyServer");
      await notifyTelegramServerButtons(uid, m.tg, [[{ text: "📋 Копировать код", copy_text: { text: code } }]]);
    })());
  }
  if (plan.email) jobs.push(sendMail(plan.email, m.mail.subject, m.mail.html));
  const res = await Promise.allSettled(jobs);
  if (res.length && res.every((r) => r.status === "rejected")) throw new Error("Не удалось отправить код");
}

/** Код входа для нового устройства. Хранится только хэш; пересчитывается теми же правилами, что checkLoginCode в server.ts. */
export async function issueLoginCodeVia(uid: string, deviceId: string, plan: Plan, info: { deviceName: string; place: string; ip: string }): Promise<void> {
  const code = newCode();
  await adminDb().collection("messengerSessions").doc(uid).collection("list").doc(deviceId).set({ codeHash: hash(uid, deviceId, code), codeExp: Date.now() + 10 * 60_000, tries: 0 }, { merge: true });
  await deliver(uid, plan, code, {
    service: `${LOGIN_CODE_MARK}\n${code}\nУстройство: ${info.deviceName}${info.place ? `\nМесто: ${info.place}` : ""}\nIP: ${info.ip}\n\nНикому не говорите этот код — даже если просят от имени MiliGram. Код действует 10 минут.`,
    tg: `🔑 <b>MiliGram — код входа</b>\n\n<code>${code}</code>\n\nУстройство: ${info.deviceName}${info.place ? `\nМесто: ${info.place}` : ""}\n\n⚠️ Никому не сообщайте этот код. Действует 10 минут.`,
    mail: loginCodeEmail(code, info),
  });
}

// ---- коды для опасных действий (удаление аккаунта) ----
export type ActionPurpose = "delete";
const actionRef = (uid: string, p: ActionPurpose) => adminDb().collection("messengerActionCodes").doc(`${uid}_${p}`);

export async function issueActionCode(uid: string, purpose: ActionPurpose, plan: Plan): Promise<void> {
  const code = newCode();
  await actionRef(uid, purpose).set({ codeHash: hash(uid, purpose, code), exp: Date.now() + 10 * 60_000, tries: 0 });
  await deliver(uid, plan, code, {
    service: `🗑 Код подтверждения удаления аккаунта\n${code}\n\nЕсли вы не запрашивали удаление — срочно смените пароль и завершите чужие сеансы. Никому не говорите этот код. Действует 10 минут.`,
    tg: `🗑 <b>MiliGram — удаление аккаунта</b>\n\n<code>${code}</code>\n\n⚠️ Если вы не запрашивали удаление — срочно смените пароль и завершите чужие сеансы. Действует 10 минут.`,
    mail: actionCodeEmail(code),
  });
}

export async function checkActionCode(uid: string, purpose: ActionPurpose, code: string): Promise<"ok" | "bad" | "expired" | "locked"> {
  const ref = actionRef(uid, purpose);
  const d = (await ref.get()).data() as { codeHash?: string; exp?: number; tries?: number } | undefined;
  if (!d?.codeHash || !d.exp || d.exp < Date.now()) return "expired";
  if ((d.tries ?? 0) >= 5) return "locked";
  if (hash(uid, purpose, code) !== d.codeHash) { await ref.update({ tries: (d.tries ?? 0) + 1 }); return "bad"; }
  await ref.delete();
  return "ok";
}
