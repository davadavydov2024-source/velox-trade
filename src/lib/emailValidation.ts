import { promises as dns } from "dns";

/**
 * Серверная проверка адреса при регистрации. Отсекает:
 *  - неправильный формат и явный мусор (aaaa@..., test@..., qwerty@...);
 *  - одноразовые почты (mailinator, 10minutemail, temp-mail и т.п.);
 *  - выдуманные домены, у которых нет почтового сервера (проверка MX-записей);
 *  - опечатки в популярных доменах (gmial.com → gmail.com) — с подсказкой.
 * Окончательное доказательство, что почта настоящая и твоя, — это код из письма.
 */

export interface EmailCheck {
  ok: boolean;
  email: string;
  error?: string;
  suggestion?: string;
}

const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "mailinator.net", "mailinator2.com", "guerrillamail.com", "guerrillamail.net", "guerrillamail.org",
  "guerrillamail.biz", "guerrillamail.de", "guerrillamailblock.com", "sharklasers.com", "grr.la", "pokemail.net", "spam4.me",
  "10minutemail.com", "10minutemail.net", "10minutemail.org", "20minutemail.com", "temp-mail.org", "temp-mail.io", "temp-mail.ru",
  "tempmail.com", "tempmail.net", "tempmail.org", "tempmailo.com", "tempail.com", "tempr.email", "tempinbox.com", "tempm.com",
  "throwawaymail.com", "throwam.com", "yopmail.com", "yopmail.fr", "yopmail.net", "cool.fr.nf", "jetable.org", "nada.email",
  "getnada.com", "dispostable.com", "maildrop.cc", "mailnesia.com", "trashmail.com", "trashmail.net", "trashmail.de",
  "trash-mail.com", "fakeinbox.com", "fakemail.net", "fakemailgenerator.com", "emailondeck.com", "mohmal.com", "mintemail.com",
  "mytemp.email", "spamgourmet.com", "getairmail.com", "mailcatch.com", "mailforspam.com", "moakt.com", "moakt.cc", "tmpmail.org",
  "tmpmail.net", "tmail.ws", "burnermail.io", "inboxkitten.com", "33mail.com", "anonbox.net", "discard.email", "discardmail.com",
  "emailfake.com", "email-fake.com", "fakermail.com", "crazymailing.com", "dropmail.me", "mailtemp.net", "minuteinbox.com",
  "linshiyouxiang.net", "bugmenot.com", "harakirimail.com", "incognitomail.com", "mailsac.com", "owlymail.com", "receivemail.org",
  "spambox.us", "1secmail.com", "1secmail.net", "1secmail.org", "esiix.com", "wwjmp.com", "xojxe.com", "yoggm.com", "kzccv.com",
  "qiott.com", "vjuum.com", "laafd.com", "txcct.com", "rteet.com", "icznn.com", "ezztt.com", "gufum.com", "armyspy.com",
  "cuvox.de", "dayrep.com", "einrot.com", "fleckens.hu", "gustr.com", "jourrapide.com", "rhyta.com", "superrito.com",
  "teleworm.us", "emlhub.com", "byom.de", "mailnull.com", "spamex.com", "zetmail.com", "deadaddress.com", "mt2015.com",
  "mvrht.net", "tmpeml.com", "tmpbox.net", "mail.tm", "mailpoof.com", "luxusmail.org", "mailbox.in.ua", "vusra.com",
  "dcctb.com", "ploncy.com", "smailpro.com", "internxt.com", "cyber-phone.eu", "wegwerfmail.de", "wegwerfmail.net",
  "einmalmail.de", "sofort-mail.de", "trbvm.com", "fexpost.com", "fexbox.org", "mailbox92.biz", "justdefinition.com",
  "sdfghyj.tk", "clrmail.com", "zeroe.ml", "inboxbear.com", "10mail.org", "instant-mail.de", "tempmailaddress.com",
]);

// Домены, на которых заведомо нет настоящих ящиков.
const FAKE_DOMAINS = new Set([
  "example.com", "example.org", "example.net", "test.com", "test.ru", "test.org", "domain.com", "mail.test",
  "localhost", "invalid", "telegram.local", "site.com", "email.test", "nomail.com", "noemail.com", "none.com",
]);

const TYPO_DOMAINS: Record<string, string> = {
  "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gmail.co": "gmail.com", "gmail.con": "gmail.com", "gmail.cm": "gmail.com",
  "gmal.com": "gmail.com", "gmaill.com": "gmail.com", "gamil.com": "gmail.com", "gnail.com": "gmail.com", "gmail.comm": "gmail.com",
  "gmail.ru": "gmail.com", "gmeil.com": "gmail.com", "gmail.vom": "gmail.com", "gmail.om": "gmail.com", "gmali.com": "gmail.com",
  "hotmial.com": "hotmail.com", "hotmal.com": "hotmail.com", "hotnail.com": "hotmail.com", "hotmail.con": "hotmail.com",
  "outlok.com": "outlook.com", "outlook.con": "outlook.com", "outllok.com": "outlook.com",
  "yahooo.com": "yahoo.com", "yaho.com": "yahoo.com", "yahoo.con": "yahoo.com", "yhoo.com": "yahoo.com",
  "yandex.ry": "yandex.ru", "yandex.ri": "yandex.ru", "yandx.ru": "yandex.ru", "yadex.ru": "yandex.ru", "yandex.con": "yandex.ru",
  "yandek.ru": "yandex.ru", "yandex.rue": "yandex.ru", "ya.ry": "ya.ru",
  "mail.ry": "mail.ru", "mali.ru": "mail.ru", "mial.ru": "mail.ru", "mail.rru": "mail.ru", "maill.ru": "mail.ru", "mail.ri": "mail.ru",
  "bk.ry": "bk.ru", "inbox.ry": "inbox.ru", "list.ry": "list.ru", "rambler.ry": "rambler.ru",
  "icloud.con": "icloud.com", "iclould.com": "icloud.com", "icoud.com": "icloud.com", "iclod.com": "icloud.com",
};

// Адреса вида "ааааа@", "test@", "qwerty@" — не настоящие.
const JUNK_LOCALS = new Set([
  "test", "tests", "tester", "testing", "asdf", "asdfg", "asdfgh", "asdfghj", "asdfghjk", "asdfghjkl", "qwe", "qwer", "qwert",
  "qwerty", "qwertyu", "qwertyui", "qwertyuiop", "ytrewq", "zxcv", "zxcvb", "zxcvbn", "zxcvbnm", "abc", "abcd", "abcde", "abcdef",
  "example", "email", "fake", "fakemail", "nomail", "noemail", "none", "null", "temp", "temporary", "user", "username", "mail",
  "123", "1234", "12345", "123456", "1234567", "12345678", "123456789", "1234567890", "name", "noname", "nick", "nickname",
]);

// Крупные почтовые сервисы: их MX заведомо есть, лишний DNS-запрос не нужен (быстрее и без риска ложного отказа).
const POPULAR_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "mail.ru", "bk.ru", "inbox.ru", "list.ru", "internet.ru", "yandex.ru", "yandex.com", "yandex.by",
  "yandex.kz", "yandex.ua", "ya.ru", "rambler.ru", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "icloud.com",
  "me.com", "mac.com", "proton.me", "protonmail.com", "pm.me", "aol.com", "gmx.com", "gmx.de", "web.de", "zoho.com", "tutanota.com",
  "ukr.net", "i.ua", "meta.ua", "bigmir.net", "qq.com", "163.com", "126.com", "naver.com", "seznam.cz", "wp.pl", "o2.pl", "onet.pl",
  "t-online.de", "orange.fr", "free.fr", "laposte.net", "libero.it", "comcast.net", "verizon.net", "att.net",
]);

const LOCAL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function extraBlocked(): Set<string> {
  const raw = process.env.EXTRA_BLOCKED_EMAIL_DOMAINS || "";
  return new Set(raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
}

/** Домен или любой его родитель в списке (foo.mailinator.com → mailinator.com). */
function inSet(domain: string, set: Set<string>): boolean {
  const parts = domain.split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    if (set.has(parts.slice(i).join("."))) return true;
  }
  return false;
}

const mxCache = new Map<string, { ok: boolean | null; at: number }>();
const MX_TTL_MS = 10 * 60 * 1000;

function withTimeout<T>(p: Promise<T>, ms = 3500): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, rej) => setTimeout(() => rej(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })), ms)),
  ]);
}

/** true — почтовый сервер есть, false — домена/почты точно нет, null — не удалось проверить (не блокируем). */
async function hasMailServer(domain: string): Promise<boolean | null> {
  const cached = mxCache.get(domain);
  if (cached && Date.now() - cached.at < MX_TTL_MS) return cached.ok;

  let result: boolean | null;
  try {
    const mx = await withTimeout(dns.resolveMx(domain));
    // «Null MX» (exchange = "" или ".") — домен прямо заявляет, что почту не принимает.
    result = mx.some((r) => r.exchange && r.exchange !== ".");
  } catch (e: any) {
    const code = e?.code;
    if (code === "ENODATA" || code === "ENOTFOUND" || code === "NXDOMAIN") {
      // MX нет — по RFC почту может принимать сам домен по A/AAAA-записи.
      try {
        const a = await withTimeout(dns.resolve4(domain));
        result = a.length > 0;
      } catch (e2: any) {
        result = e2?.code === "ENODATA" || e2?.code === "ENOTFOUND" || e2?.code === "NXDOMAIN" ? false : null;
      }
    } else {
      result = null; // таймаут/сбой DNS — не мешаем настоящему человеку
    }
  }
  mxCache.set(domain, { ok: result, at: Date.now() });
  return result;
}

export async function validateEmail(raw: unknown, opts: { checkMx?: boolean } = {}): Promise<EmailCheck> {
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  const fail = (error: string, suggestion?: string): EmailCheck => ({ ok: false, email, error, ...(suggestion ? { suggestion } : {}) });

  if (!email) return fail("Введи email");
  if (email.length > 254 || /[\s<>,;:"\\]/.test(email)) return fail("Некорректный email");
  if (/[^\x00-\x7f]/.test(email)) return fail("Используй адрес латиницей, без русских букв и эмодзи");

  const at = email.lastIndexOf("@");
  if (at < 1 || at !== email.indexOf("@")) return fail("Некорректный email");
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);

  if (local.length > 64 || !LOCAL_RE.test(local) || local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
    return fail("Некорректный email");
  }
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every((l) => LABEL_RE.test(l))) return fail("Некорректный домен в адресе");
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,24}$/.test(tld)) return fail("Некорректный домен в адресе");

  const typo = TYPO_DOMAINS[domain];
  if (typo) return fail(`Похоже, опечатка в домене. Возможно, ты имел(а) в виду ${typo}?`, `${local}@${typo}`);

  if (FAKE_DOMAINS.has(domain) || inSet(domain, FAKE_DOMAINS)) return fail("Этот адрес не подходит — укажи свою настоящую почту");
  if (inSet(domain, DISPOSABLE_DOMAINS) || inSet(domain, extraBlocked())) {
    return fail("Одноразовые почты не принимаем — укажи свою постоянную почту");
  }

  const localPlain = local.replace(/[.+_-]/g, "");
  if (JUNK_LOCALS.has(local) || JUNK_LOCALS.has(localPlain) || /^(.)\1{3,}$/.test(localPlain)) {
    return fail("Похоже на несуществующий адрес — укажи свою настоящую почту");
  }

  // EMAIL_MX_CHECK=off — аварийный выключатель проверки MX, если у хостинга сломан DNS.
  if (opts.checkMx !== false && process.env.EMAIL_MX_CHECK !== "off" && !POPULAR_DOMAINS.has(domain)) {
    const mx = await hasMailServer(domain);
    if (mx === false) return fail("У этого домена нет почтового сервера — проверь, нет ли ошибки в адресе");
  }

  return { ok: true, email };
}
