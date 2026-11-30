/** HTML писем MiliGram. Таблицы и inline-стили — так письмо одинаково выглядит в Gmail, Outlook, Яндекс и Mail.ru. */
const ACCENT = "#5eead4";
const ACCENT2 = "#38bdf8";
const FONT = "-apple-system,'Segoe UI',Roboto,Arial,sans-serif";
const SUPPORT = "miligram.chat@gmail.com";

const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://mili-gram.vercel.app").replace(/\/+$/, "");

function button(href: string, label: string, primary = true): string {
  const style = primary
    ? `background:${ACCENT};background-image:linear-gradient(90deg,${ACCENT},${ACCENT2});color:#04222b;border:0;`
    : `background:#0c1c28;color:#d6e9ff;border:1px solid #1f3a4d;`;
  return `<a href="${href}" target="_blank" style="display:block;text-align:center;text-decoration:none;font-family:${FONT};font-size:16px;font-weight:700;padding:15px 20px;border-radius:14px;${style}">${label}</a>`;
}

function codeCells(code: string): string {
  return code
    .split("")
    .map(
      (d) =>
        `<td align="center" style="width:46px;height:62px;background:#0c1c28;border:1px solid #1f3a4d;border-bottom:3px solid ${ACCENT};border-radius:14px;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:30px;font-weight:700;color:${ACCENT};">${d}</td>`
    )
    .join(`<td style="width:8px;font-size:0;line-height:0;">&nbsp;</td>`);
}

interface Shell { siteName: string; preview: string; emoji: string; title: string; lead: string; code: string; footNote: string; warn: string }

function shell(o: Shell): string {
  const url = siteUrl();
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>${o.title}</title></head>
<body style="margin:0;padding:0;background:#061018;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${o.preview}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#061018;padding:32px 12px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#0a1823;border:1px solid #17303f;border-radius:26px;overflow:hidden;">
      <tr><td style="height:5px;background:${ACCENT};background-image:linear-gradient(90deg,${ACCENT},${ACCENT2});font-size:0;line-height:0;">&nbsp;</td></tr>
      <tr><td align="center" style="padding:30px 32px 0;font-family:${FONT};">
        <div style="display:inline-block;width:64px;height:64px;line-height:64px;border-radius:20px;background:#0f2a38;border:1px solid #1f3a4d;font-size:30px;text-align:center;">${o.emoji}</div>
        <div style="margin-top:14px;font-size:12px;font-weight:700;color:${ACCENT};letter-spacing:5px;text-transform:uppercase;">${o.siteName}</div>
      </td></tr>
      <tr><td align="center" style="padding:16px 32px 4px;font-family:${FONT};">
        <h1 style="margin:0 0 10px;font-size:26px;line-height:1.2;color:#ffffff;font-weight:800;">${o.title}</h1>
        <p style="margin:0;font-size:15px;line-height:1.55;color:#a9bfd1;">${o.lead}</p>
      </td></tr>
      <tr><td align="center" style="padding:26px 24px 8px;">
        <table role="presentation" cellspacing="0" cellpadding="0"><tr>${codeCells(o.code)}</tr></table>
      </td></tr>
      <tr><td align="center" style="padding:10px 32px 22px;font-family:${FONT};">
        <span style="display:inline-block;padding:6px 14px;border-radius:999px;background:#0f2a38;border:1px solid #1f3a4d;font-size:12.5px;color:#9fd8ff;">⏱ Код действует <b style="color:#ffffff;">10 минут</b></span>
      </td></tr>
      <tr><td style="padding:0 32px 8px;">${button(`${url}/m`, `Открыть ${o.siteName}`)}</td></tr>
      <tr><td style="padding:10px 32px 24px;">${button(`mailto:${SUPPORT}?subject=${encodeURIComponent(o.siteName + ': вопрос по коду')}`, "Это не я / нужна помощь", false)}</td></tr>
      <tr><td style="padding:0 32px 30px;font-family:${FONT};">
        <div style="border-top:1px solid #17303f;padding-top:18px;">
          <p style="margin:0 0 8px;font-size:13px;line-height:1.55;color:#8aa3b8;">🔒 ${o.warn}</p>
          <p style="margin:0;font-size:13px;line-height:1.55;color:#5d778c;">${o.footNote}</p>
        </div>
      </td></tr>
    </table>
    <p style="margin:16px 0 0;font-family:${FONT};font-size:12px;color:#3f576a;">${o.siteName} · автоматическое письмо, отвечать на него не нужно</p>
  </td></tr>
</table>
</body></html>`;
}

/** Письмо с кодом подтверждения почты при регистрации. */
export function verificationEmail(code: string, siteName = "MiliGram"): { subject: string; html: string } {
  return {
    subject: `${code} — код подтверждения ${siteName}`,
    html: shell({
      siteName,
      preview: `Твой код ${siteName}: ${code}. Он действует 10 минут.`,
      emoji: "💬",
      title: "Подтверди почту",
      lead: `Введи этот код в ${siteName}, чтобы завершить регистрацию и открыть свой аккаунт.`,
      code,
      warn: `Никому не сообщай этот код — команда ${siteName} никогда его не спрашивает.`,
      footNote: "Если ты не регистрировался(-ась), просто проигнорируй письмо — ничего не произойдёт.",
    }),
  };
}

/** Письмо с кодом для смены пароля. */
export function passwordResetEmail(code: string, siteName = "MiliGram"): { subject: string; html: string } {
  return {
    subject: `${code} — код для сброса пароля ${siteName}`,
    html: shell({
      siteName,
      preview: `Код для смены пароля ${siteName}: ${code}. Он действует 10 минут.`,
      emoji: "🔑",
      title: "Смена пароля",
      lead: `Кто-то (надеемся, что ты) запросил смену пароля в ${siteName}. Введи этот код, чтобы задать новый.`,
      code,
      warn: "Никому не сообщай этот код, даже если просят «из поддержки».",
      footNote: "Если ты не просил(а) сброс пароля — просто игнорируй письмо, твой пароль не изменится.",
    }),
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Письмо с кодом для входа с нового устройства. */
export function loginCodeEmail(code: string, info: { deviceName: string; place: string }, siteName = "MiliGram"): { subject: string; html: string } {
  const where = [esc(info.deviceName), info.place ? esc(info.place) : ""].filter(Boolean).join(", ");
  return {
    subject: `${code} — код входа ${siteName}`,
    html: shell({
      siteName,
      preview: `Код входа ${siteName}: ${code}. Он действует 10 минут.`,
      emoji: "🔐",
      title: "Вход с нового устройства",
      lead: `Кто-то входит в ваш аккаунт ${siteName}: ${where}. Если это вы, введите код, чтобы подтвердить вход.`,
      code,
      warn: "Никому не сообщайте этот код — даже если просят от имени поддержки.",
      footNote: "Если это были не вы — не вводите код и смените пароль: Настройки → Безопасность → Вход и пароль. Без кода вход невозможен.",
    }),
  };
}

/** Письмо с кодом подтверждения удаления аккаунта. */
export function actionCodeEmail(code: string, siteName = "MiliGram"): { subject: string; html: string } {
  return {
    subject: `${code} — подтверждение удаления аккаунта ${siteName}`,
    html: shell({
      siteName,
      preview: `Код подтверждения удаления аккаунта: ${code}. Он действует 10 минут.`,
      emoji: "🗑️",
      title: "Удаление аккаунта",
      lead: `Вы запросили удаление аккаунта ${siteName}. Введите код, чтобы подтвердить. Действие необратимо.`,
      code,
      warn: "Никому не сообщайте этот код.",
      footNote: "Если вы не запрашивали удаление — срочно смените пароль и завершите чужие сеансы в Настройки → Устройства.",
    }),
  };
}
