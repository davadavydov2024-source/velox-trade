/** HTML письма с кодом подтверждения. Таблицы и inline-стили — так письмо одинаково выглядит в Gmail, Outlook, Яндекс и Mail.ru. */
const ACCENT = "#c8f542";

type CodeEmailText = { title: string; preheader: string; heading: string; lead: string; ignore: string; subject: string };

/** Общий вид письма с 6-значным кодом: меняются только тексты. */
function renderCodeEmail(code: string, siteName: string, t: CodeEmailText): { subject: string; html: string } {
  const digits = code.split("");
  const cells = digits
    .map(
      (d) =>
        `<td align="center" style="width:46px;height:58px;background:#181b22;border:1px solid #2b303b;border-radius:12px;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:28px;font-weight:700;color:${ACCENT};">${d}</td>`
    )
    .join(`<td style="width:8px;font-size:0;line-height:0;">&nbsp;</td>`);

  const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>${t.title}</title></head>
<body style="margin:0;padding:0;background:#0b0d11;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${t.preheader}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#0b0d11;padding:32px 12px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#12151b;border:1px solid #222733;border-radius:20px;overflow:hidden;">
      <tr><td style="height:3px;background:${ACCENT};font-size:0;line-height:0;">&nbsp;</td></tr>
      <tr><td style="padding:32px 32px 8px;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;">
        <div style="font-size:15px;font-weight:700;color:${ACCENT};letter-spacing:.4px;">${siteName}</div>
        <h1 style="margin:18px 0 8px;font-size:24px;line-height:1.25;color:#ffffff;font-weight:700;">${t.heading}</h1>
        <p style="margin:0;font-size:15px;line-height:1.55;color:#a9b0be;">${t.lead}</p>
      </td></tr>
      <tr><td align="center" style="padding:24px 32px 8px;">
        <table role="presentation" cellspacing="0" cellpadding="0"><tr>${cells}</tr></table>
      </td></tr>
      <tr><td style="padding:16px 32px 32px;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;">
        <p style="margin:0 0 10px;font-size:13px;line-height:1.55;color:#8a91a0;">Код действует <b style="color:#c9cedb;">10 минут</b>. Никому его не сообщай — сотрудники ${siteName} код не спрашивают.</p>
        <p style="margin:0;font-size:13px;line-height:1.55;color:#6b7280;">${t.ignore}</p>
      </td></tr>
    </table>
    <p style="margin:16px 0 0;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:12px;color:#4b5160;">Это автоматическое письмо, отвечать на него не нужно.</p>
  </td></tr>
</table>
</body></html>`;

  return { subject: t.subject, html };
}

/** Письмо с кодом подтверждения почты при регистрации. */
export function verificationEmail(code: string, siteName = "Velox Trade"): { subject: string; html: string } {
  return renderCodeEmail(code, siteName, {
    title: "Код подтверждения",
    preheader: `Твой код подтверждения: ${code}. Он действует 10 минут.`,
    heading: "Подтверди почту",
    lead: "Введи этот код на странице регистрации, чтобы завершить создание аккаунта.",
    ignore: "Если ты не регистрировался(-ась) — просто проигнорируй это письмо, ничего не произойдёт.",
    subject: `${code} — код подтверждения ${siteName}`,
  });
}

/** Письмо с кодом для сброса пароля (мессенджер: «Забыл пароль»). */
export function passwordResetEmail(code: string, siteName = "Velox Trade"): { subject: string; html: string } {
  return renderCodeEmail(code, siteName, {
    title: "Сброс пароля",
    preheader: `Код для сброса пароля: ${code}. Он действует 10 минут.`,
    heading: "Сброс пароля",
    lead: "Введи этот код в форме сброса пароля и задай новый пароль для своего аккаунта.",
    ignore: "Если ты не запрашивал(-а) сброс пароля — просто проигнорируй это письмо, пароль останется прежним.",
    subject: `${code} — сброс пароля ${siteName}`,
  });
}
