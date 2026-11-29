/** HTML письма с кодом подтверждения MiliGram. Таблицы и inline-стили — так письмо одинаково выглядит в Gmail, Outlook, Яндекс и Mail.ru. */
const ACCENT = "#5eead4";
const ACCENT2 = "#38bdf8";
const FONT = "-apple-system,'Segoe UI',Roboto,Arial,sans-serif";

export function verificationEmail(code: string, siteName = "MiliGram"): { subject: string; html: string } {
  const cells = code
    .split("")
    .map(
      (d) =>
        `<td align="center" style="width:46px;height:60px;background:#0c1c28;border:1px solid #1f3a4d;border-radius:14px;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:30px;font-weight:700;color:${ACCENT};">${d}</td>`
    )
    .join(`<td style="width:8px;font-size:0;line-height:0;">&nbsp;</td>`);

  const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>Код подтверждения ${siteName}</title></head>
<body style="margin:0;padding:0;background:#061018;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">Твой код ${siteName}: ${code}. Он действует 10 минут.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#061018;padding:32px 12px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#0a1823;border:1px solid #17303f;border-radius:24px;overflow:hidden;">
      <tr><td style="height:4px;background:${ACCENT};background-image:linear-gradient(90deg,${ACCENT},${ACCENT2});font-size:0;line-height:0;">&nbsp;</td></tr>
      <tr><td style="padding:30px 32px 6px;font-family:${FONT};">
        <div style="font-size:13px;font-weight:700;color:${ACCENT};letter-spacing:4px;text-transform:uppercase;">${siteName}</div>
        <h1 style="margin:20px 0 10px;font-size:26px;line-height:1.2;color:#ffffff;font-weight:700;">Подтверди почту</h1>
        <p style="margin:0;font-size:15px;line-height:1.55;color:#a9bfd1;">Введи этот код в ${siteName}, чтобы завершить регистрацию и открыть свой аккаунт.</p>
      </td></tr>
      <tr><td align="center" style="padding:26px 32px 10px;">
        <table role="presentation" cellspacing="0" cellpadding="0"><tr>${cells}</tr></table>
      </td></tr>
      <tr><td style="padding:14px 32px 8px;font-family:${FONT};">
        <p style="margin:0;font-size:13px;line-height:1.55;color:#7f98ad;text-align:center;">Код действует <b style="color:#d6e9ff;">10 минут</b></p>
      </td></tr>
      <tr><td style="padding:12px 32px 30px;font-family:${FONT};">
        <div style="border-top:1px solid #17303f;padding-top:18px;">
          <p style="margin:0 0 8px;font-size:13px;line-height:1.55;color:#7f98ad;">Никому не сообщай этот код — команда ${siteName} никогда его не спрашивает.</p>
          <p style="margin:0;font-size:13px;line-height:1.55;color:#5d778c;">Если ты не регистрировался(-ась), просто проигнорируй письмо — ничего не произойдёт.</p>
        </div>
      </td></tr>
    </table>
    <p style="margin:16px 0 0;font-family:${FONT};font-size:12px;color:#3f576a;">${siteName} · автоматическое письмо, отвечать на него не нужно</p>
  </td></tr>
</table>
</body></html>`;

  return { subject: `${code} — код подтверждения ${siteName}`, html };
}
