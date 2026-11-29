"use client";

import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { signInWithEmailAndPassword } from "firebase/auth";
import Link from "next/link";
import { ArrowLeft, AtSign, Check, Clock, Copy, ExternalLink, Eye, EyeOff, Loader2, Lock, Mail, Send, User } from "lucide-react";
import { auth } from "@/lib/firebase";
import { mApi } from "@/lib/messenger/client";
import { getFeatureFlags } from "@/lib/featureFlags";
import "./auth-slasher.css";
import "./auth-notify.css";
import { IntroScreen, LegalLinks, NxBg, NxField, NxStage, NxTop, OtpCells, StrengthBar, fmtTime } from "./NotifyParts";

const authError = (code?: string) =>
  code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found" ? "Неверная почта или пароль"
  : code === "auth/too-many-requests" ? "Слишком много попыток, подожди немного" : "Не удалось войти";

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="sl-auth nx-auth">
      <NxBg />
      <div className="sl-wrap">
        <div className="sl-col">{children}</div>
      </div>
    </div>
  );
}

function Logo({ subtitle = "Мессенджер Velox Trade" }: { subtitle?: string }) {
  return (
    <div className="sl-logo">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/miligram/icon-512.png" alt="" />
      <h1 className="sl-title">MiliGram</h1>
      <p className="sl-sub">{subtitle}</p>
    </div>
  );
}

const HANDLE_OK = /^[a-z][a-z0-9_]{3,23}$/;
const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function checkFields(f: { name: string; handle: string; email?: string; password?: string }): string {
  if (f.name.trim().length < 2) return "Имя — минимум 2 символа";
  if (!HANDLE_OK.test(f.handle)) return "@username: 4–24 символа, только латиница, цифры и _, начинается с буквы";
  if (f.email !== undefined && !EMAIL_OK.test(f.email.trim())) return "Проверь почту — она записана неверно";
  if (f.password !== undefined && f.password.length < 8) return "Пароль — минимум 8 символов";
  return "";
}
const errText = (e: any) => (e?.message && e.message !== "Failed to fetch" ? e.message : "Нет связи с сервером. Проверь интернет и попробуй ещё раз") + (e?.status >= 500 ? ` (ошибка сервера ${e.status})` : "");

/** Нужен ли код доступа: по умолчанию НЕТ (регистрация открыта). */
function useGate() {
  const [open, setOpen] = useState(true);
  useEffect(() => { mApi<{ open: boolean }>("gate").then((d) => setOpen(d.open)).catch(() => {}); }, []);
  return open;
}
async function getGateToken(open: boolean, code: string): Promise<string | undefined> {
  if (open) return undefined;
  return (await mApi<{ gateToken: string }>("gate", { code })).gateToken;
}

/** Шаг «подтверди в Telegram»: открыть бота, нажать «Старт» — дальше всё автоматически. */
function TelegramStep({ botUrl, onCancel, poll }: { botUrl: string; onCancel: () => void; poll: () => Promise<"done" | "wait" | string> }) {
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  let botName = "";
  let startCode = "";
  try { const u = new URL(botUrl); botName = u.pathname.replace(/^\//, ""); startCode = u.searchParams.get("start") ?? ""; } catch {}
  const tgDeepLink = botName && startCode ? `tg://resolve?domain=${botName}&start=${startCode}` : "";
  const startCmd = startCode ? `/start ${startCode}` : "";
  const copy = (text: string) => {
    const done = () => { setCopied(true); setTimeout(() => setCopied(false), 2000); };
    try { navigator.clipboard.writeText(text).then(done).catch(() => {}); } catch {}
  };
  const pollRef = useRef(poll);
  pollRef.current = poll;
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (stop) return;
      try {
        const r = await pollRef.current();
        if (r === "wait") return;
        stop = true;
        if (r !== "done") setError(r);
      } catch (e: any) { if (e?.status && e.status !== 429) { stop = true; setError(e.message || "Не удалось завершить регистрацию"); } }
    };
    const t = setInterval(tick, 2500);
    return () => { stop = true; clearInterval(t); };
  }, []);

  return (
    <Shell>
      <Logo subtitle="Остался один шаг" />
      <div className="card p-5 space-y-4">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-full bg-[#229ED9] flex items-center justify-center shrink-0"><Send size={18} /></span>
          <div>
            <p className="font-semibold">Подтверди аккаунт в Telegram</p>
            <p className="text-sm text-white/55 mt-0.5">Открой нашего бота и нажми «Старт» — так мы убедимся, что ты не бот, а в Telegram придут уведомления о входах. Код на почту не нужен.</p>
          </div>
        </div>
        <a href={botUrl} target="_blank" rel="noopener noreferrer" className="btn-primary w-full py-3.5 text-base flex items-center justify-center gap-2"><ExternalLink size={18} /> Открыть бота в Telegram</a>
        {tgDeepLink && <a href={tgDeepLink} className="btn-secondary w-full py-3 text-sm flex items-center justify-center gap-2"><Send size={16} /> Открыть в приложении Telegram</a>}
        <div className="rounded-btn bg-black/30 border border-white/10 p-3 space-y-2">
          <p className="text-xs text-white/50">Не открывается? Скопируй ссылку и вставь в браузер или в Telegram:</p>
          <p className="text-xs break-all text-white/80 select-all">{botUrl}</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => copy(botUrl)} className="btn-secondary flex-1 py-2 text-xs flex items-center justify-center gap-1.5">{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Скопировано" : "Скопировать ссылку"}</button>
          </div>
          {startCmd && <p className="text-[11px] text-white/40">Или открой @{botName} в Telegram и отправь ему: <span className="text-white/70 select-all">{startCmd}</span></p>}
        </div>
        {error ? (
          <p className="text-sm text-red-300 text-center">{error}</p>
        ) : (
          <p className="text-sm text-white/50 flex items-center justify-center gap-2"><Loader2 size={16} className="animate-spin" /> Жду, пока ты нажмёшь «Старт» в боте…</p>
        )}
      </div>
      <button onClick={onCancel} className="block mx-auto mt-4 text-xs text-white/40">{error ? "Начать заново" : "Отмена"}</button>
    </Shell>
  );
}

const RU_MAP: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" };
/** @username подбирается сам из имени/почты (имя → латиница + 4 цифры) — человеку не нужно ничего придумывать. */
function handleBase(name: string, email = ""): string {
  const src = (name.trim() || email.split("@")[0] || "user").toLowerCase();
  let base = [...src].map((ch) => RU_MAP[ch] ?? ch).join("").replace(/[^a-z0-9_]/g, "").replace(/^[^a-z]+/, "");
  if (base.length < 3) base = "user" + base;
  return base.slice(0, 18);
}
function suggestHandle(name: string, email = ""): string {
  return handleBase(name, email) + String(Math.floor(1000 + Math.random() * 9000));
}
const handleTaken = (e: any) => e?.status === 409 && /username/i.test(String(e?.message ?? ""));

function PasswordField({ value, onChange, placeholder, autoComplete }: { value: string; onChange: (v: string) => void; placeholder: string; autoComplete: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input type={show ? "text" : "password"} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label="Пароль" className="input-field pr-12" required />
      <button type="button" onClick={() => setShow((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70 p-1" aria-label={show ? "Скрыть пароль" : "Показать пароль"}>
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}

function HandleLine({ handle, edited, onEdit, onChange }: { handle: string; edited: boolean; onEdit: () => void; onChange: (v: string) => void }) {
  if (edited) {
    return <input autoComplete="off" value={handle} onChange={(e) => onChange(e.target.value.toLowerCase().replace(/^@/, ""))} placeholder="@username (латиница, 4–24)" maxLength={24} className="input-field" autoCapitalize="none" />;
  }
  return (
    <p className="text-xs text-white/45 flex items-center gap-1.5">
      Твой @username: <span className="text-white/75 font-medium">@{handle}</span>
      <button type="button" onClick={onEdit} className="text-accent ml-auto">изменить</button>
    </p>
  );
}

/** Вернуться в мессенджер после входа через Telegram (страница /auth/telegram-finish читает эту метку). */
const RETURN_KEY = "mx-return";
function startTelegramLogin() {
  try { localStorage.setItem(RETURN_KEY, `/m|${Date.now()}`); } catch {}
  window.location.href = "/api/auth/telegram-oidc/start";
}

function TelegramButton({ label }: { label: string }) {
  return (
    <button type="button" onClick={startTelegramLogin} className="btn-secondary sl-telegram w-full flex items-center justify-center gap-2.5 font-semibold">
      <Send size={18} /> {label}
    </button>
  );
}

/**
 * Сброс пароля по коду из письма (как при регистрации на Velox Trade): почта → 6 цифр → новый пароль.
 * Работает и на экране входа (забыл пароль), и из Настроек (вошёл, но не помнишь текущий) — mode="settings" не перезаходит.
 */
export function ResetScreen({ initialEmail, onBack, mode = "login", lockEmail, onDone }: { initialEmail: string; onBack: () => void; mode?: "login" | "settings"; lockEmail?: boolean; onDone?: () => void }) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [cool, setCool] = useState(0);

  useEffect(() => {
    if (cool <= 0) return;
    const t = setTimeout(() => setCool((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cool]);

  async function sendCode(e?: FormEvent) {
    e?.preventDefault();
    if (!EMAIL_OK.test(email.trim())) return setError("Проверь почту — она записана неверно");
    setBusy(true); setError(""); setInfo("");
    try {
      await mApi("password-reset", { email: email.trim() });
      setStep("code"); setCool(45);
      setInfo(`Если для ${email.trim()} есть аккаунт, мы отправили на неё 6-значный код. Проверь и папку «Спам».`);
    } catch (err: any) { setError(errText(err)); }
    setBusy(false);
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) return setError("Код — 6 цифр из письма");
    if (pw.length < 8) return setError("Пароль — минимум 8 символов");
    setBusy(true); setError("");
    try {
      await mApi("password-reset", { email: email.trim(), code: code.trim(), password: pw });
      if (mode === "login") await signInWithEmailAndPassword(auth, email.trim(), pw); // сразу входим с новым паролем
      else onDone?.();
    } catch (err: any) {
      setError(err?.code?.startsWith?.("auth/") ? "Пароль изменён, но войти не удалось — попробуй войти вручную" : errText(err));
    }
    setBusy(false);
  }

  return (
    <Shell>
      <Logo subtitle="Восстановление пароля" />
      <div className="card p-5 space-y-3">
        {step === "email" ? (
          <form noValidate onSubmit={sendCode} className="space-y-3">
            <p className="text-sm text-white/60">{lockEmail ? "Пришлём 6-значный код на твою почту — по нему можно задать новый пароль, текущий знать не нужно." : "Укажи почту аккаунта — пришлём на неё 6-значный код для нового пароля."}</p>
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Почта" aria-label="Почта" className="input-field" required readOnly={lockEmail} />
            {error && <p className="text-sm text-red-300">{error}</p>}
            <button type="submit" disabled={busy} className="btn-primary w-full py-3.5 text-base flex items-center justify-center gap-2 disabled:opacity-60">
              {busy ? <Loader2 size={18} className="animate-spin" /> : <Mail size={18} />} Отправить код
            </button>
          </form>
        ) : (
          <form noValidate onSubmit={confirm} className="space-y-3">
            {info && <p className="text-sm text-white/60">{info}</p>}
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="Код из письма" className="input-field text-center tracking-[0.4em]" required />
            <PasswordField value={pw} onChange={setPw} autoComplete="new-password" placeholder="Новый пароль (от 8 символов)" />
            {error && <p className="text-sm text-red-300">{error}</p>}
            <button type="submit" disabled={busy} className="btn-primary w-full py-3.5 text-base flex items-center justify-center gap-2 disabled:opacity-60">
              {busy && <Loader2 size={18} className="animate-spin" />} Сохранить пароль
            </button>
            <button type="button" disabled={busy || cool > 0} onClick={() => sendCode()} className="block mx-auto text-xs text-accent disabled:opacity-40">{cool > 0 ? `Отправить код ещё раз (${cool} с)` : "Отправить код ещё раз"}</button>
          </form>
        )}
        <p className="text-xs text-white/40">Регистрировался только через Telegram — пароля нет: войди через Telegram, а почту и пароль можно добавить в Настройках.</p>
      </div>
      <button onClick={onBack} className="mx-auto mt-4 text-xs text-white/50 flex items-center gap-1"><ArrowLeft size={13} /> {mode === "login" ? "Вернуться ко входу" : "Назад"}</button>
    </Shell>
  );
}

const CODE_TTL_SEC = 600; // как на сервере: код живёт 10 минут
const RESEND_SEC = 60;
type View = "intro" | "wizard" | "login";

/**
 * Вход и регистрация: приветствие-карусель -> мастер из 5 шагов (имя, @username, почта, код из письма, пароль)
 * либо экран входа. Почта подтверждается кодом ДО создания аккаунта; сервер не создаст аккаунт без подтверждённой почты.
 */
export function AuthScreens() {
  const open = useGate();
  const [view, setView] = useState<View>("intro");
  const [step, setStep] = useState(1);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [handleState, setHandleState] = useState<{ state: "idle" | "checking" | "ok" | "bad"; message?: string }>({ state: "idle" });
  const [code, setCode] = useState(""); // код доступа (если регистрация закрыта)
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tg, setTg] = useState<{ code: string; botUrl: string } | null>(null);
  const [withTelegram, setWithTelegram] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [tgEnabled, setTgEnabled] = useState(false);
  const [emailCode, setEmailCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [emailHint, setEmailHint] = useState<{ message: string; suggestion?: string } | null>(null);
  const confirmingRef = useRef(false);

  useEffect(() => { getFeatureFlags().then((f) => setTgEnabled(!!(f.telegramLoginEnabled || f.telegramRegisterEnabled))).catch(() => {}); }, []);

  // таймеры шага с кодом: «действует ещё» и «отправить повторно через»
  useEffect(() => {
    if (view !== "wizard" || step !== 4) return;
    const t = setInterval(() => { setNow(Date.now()); setResendIn((n) => (n > 0 ? n - 1 : 0)); }, 1000);
    return () => clearInterval(t);
  }, [view, step]);

  // живая проверка @username
  useEffect(() => {
    if (view !== "wizard" || step !== 2) return;
    if (!HANDLE_OK.test(handle)) { setHandleState({ state: "idle" }); return; }
    setHandleState({ state: "checking" });
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/messenger/handle-check?handle=${encodeURIComponent(handle)}`, { signal: ctrl.signal });
        const d = await r.json().catch(() => ({}));
        if (r.status === 429 || r.status >= 500) return setHandleState({ state: "idle" }); // сервер всё равно проверит при создании
        setHandleState(d.ok ? { state: "ok" } : { state: "bad", message: d.error || "Этот @username занят" });
      } catch { if (!ctrl.signal.aborted) setHandleState({ state: "idle" }); }
    }, 450);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [handle, step, view]);

  // шестая цифра введена — проверяем код сразу
  useEffect(() => { if (view === "wizard" && step === 4 && emailCode.length === 6) void confirmCode(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [emailCode]);

  const secondsLeft = Math.max(0, Math.round((expiresAt - now) / 1000));

  function openWizard() { setView("wizard"); setStep(1); setError(""); }
  function back() {
    setError(""); setCodeError("");
    if (step === 1) return setView("intro");
    if (step === 4) setEmailCode("");
    setStep((n) => n - 1);
  }

  async function login(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try { await signInWithEmailAndPassword(auth, email.trim(), password); }
    catch (err: any) { setError(authError(err?.code)); setBusy(false); }
  }

  /** Проверка адреса при уходе из поля: опечатки, одноразовые и выдуманные почты. */
  async function checkEmail() {
    const v = email.trim();
    setEmailHint(null);
    if (!EMAIL_OK.test(v)) return;
    try {
      const r = await fetch("/api/auth/email-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: v }) });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.ok === false) setEmailHint({ message: d.error, suggestion: d.suggestion });
    } catch {}
  }

  async function sendEmailCode() {
    const res = await fetch("/api/auth/email-code/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email.trim(), purpose: "messenger" }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok || (res.status === 429 && data.retryAfter)) {
      setNow(Date.now());
      setExpiresAt(Date.now() + CODE_TTL_SEC * 1000);
      setResendIn(res.ok ? RESEND_SEC : Math.max(data.retryAfter, 1));
      return;
    }
    if (data.suggestion) setEmailHint({ message: data.error, suggestion: data.suggestion });
    throw new Error(data.error || "Не удалось отправить код");
  }

  // Шаг 3: почта введена -> отправили код -> шаг 4
  async function submitEmail() {
    if (!EMAIL_OK.test(email.trim())) return setError("Проверь почту — она записана неверно");
    if (emailHint && !emailHint.suggestion) return setError(emailHint.message);
    setBusy(true); setError("");
    try { await sendEmailCode(); setEmailCode(""); setCodeError(""); setStep(4); }
    catch (err: any) { setError(errText(err)); }
    setBusy(false);
  }

  // Шаг 4: код введён -> проверили -> шаг 5
  async function confirmCode() {
    if (confirmingRef.current || emailCode.length !== 6) return;
    if (secondsLeft <= 0) { setCodeError("Код истёк — запроси новый"); setEmailCode(""); return; }
    confirmingRef.current = true; setBusy(true); setCodeError("");
    try {
      const res = await fetch("/api/auth/email-code/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email.trim(), code: emailCode }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setCodeError(data.error || "Не удалось проверить код"); setEmailCode(""); return; }
      setError(""); setStep(5);
    } catch (err: any) { setCodeError(errText(err)); setEmailCode(""); }
    finally { confirmingRef.current = false; setBusy(false); }
  }

  async function resend() {
    setCodeError("");
    try { await sendEmailCode(); setEmailCode(""); } catch (err: any) { setCodeError(errText(err)); }
  }

  // Шаг 5: пароль + согласие -> создаём аккаунт
  async function finish() {
    if (password.length < 8) return setError("Пароль — минимум 8 символов");
    if (!consent) return setError("Нужно принять документы, чтобы создать аккаунт");
    setBusy(true); setError("");
    try {
      const gateToken = await getGateToken(open, code);
      const r = await mApi<{ done?: boolean; code?: string; botUrl?: string }>("signup", { gateToken, email: email.trim(), password, handle, displayName: name.trim(), telegram: withTelegram });
      if (r.done) await signInWithEmailAndPassword(auth, email.trim(), password); // без Telegram: аккаунт готов, просто входим
      else if (r.code && r.botUrl) setTg({ code: r.code, botUrl: r.botUrl });
      else throw new Error("Сервер не вернул ссылку на бота. Попробуй ещё раз");
    } catch (err: any) {
      console.error("signup", err);
      const msg = errText(err);
      if (handleTaken(err)) { setStep(2); setHandleState({ state: "bad", message: "Этот @username успели занять — выбери другой" }); }
      else if (err?.status === 403 && /почт/i.test(msg)) { setStep(3); setError(msg); }
      else setError(msg);
    }
    setBusy(false);
  }

  if (tg) {
    return (
      <TelegramStep
        botUrl={tg.botUrl}
        onCancel={() => { setTg(null); setView("wizard"); setStep(5); }}
        poll={async () => {
          const r = await mApi<{ done: boolean; expired?: boolean }>(`signup?code=${encodeURIComponent(tg.code)}`);
          if (r.expired) return "Время вышло. Начни регистрацию заново.";
          if (!r.done) return "wait";
          await signInWithEmailAndPassword(auth, email.trim(), password);
          return "done";
        }}
      />
    );
  }

  if (resetting) return <ResetScreen initialEmail={email} onBack={() => setResetting(false)} />;

  // ---------- приветствие ----------
  if (view === "intro") {
    return (
      <div className="sl-auth nx-auth">
        <NxBg />
        <IntroScreen onCreate={openWizard} onLogin={() => { setView("login"); setError(""); }} />
      </div>
    );
  }

  // ---------- вход ----------
  if (view === "login") {
    return (
      <div className="sl-auth nx-auth">
        <NxBg />
        <div className="nx-split">
        <form className="nx-col" noValidate onSubmit={login}>
          <div className="nx-step" key="login">
            <div className="nx-top"><button type="button" className="nx-back" onClick={() => setView("intro")} aria-label="Назад"><ArrowLeft size={18} /></button></div>
            <h1 className="nx-h1">Вход в MiliGram</h1>
            <p className="nx-p">Продолжи переписку с того места, где остановился.</p>
            <NxField icon={<Mail size={19} />}>
              <input type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Почта" aria-label="Почта" required />
            </NxField>
            <NxField icon={<Lock size={19} />}>
              <input type={showPw ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Пароль" aria-label="Пароль" required />
              <button type="button" className="nx-eye" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? "Скрыть пароль" : "Показать пароль"}>{showPw ? <EyeOff size={19} /> : <Eye size={19} />}</button>
            </NxField>
            <button type="button" onClick={() => setResetting(true)} className="nx-link-btn" style={{ alignSelf: "flex-end", marginTop: 6 }}>Забыли пароль?</button>
            {error && <p className="nx-err">{error}</p>}
            <div className="nx-foot">
              <button type="submit" disabled={busy || !email.trim() || !password} className="nx-btn nx-btn-primary">
                {busy ? <Loader2 size={20} className="animate-spin" /> : "Войти"}
              </button>
              {tgEnabled && <TelegramButton label="Войти через Telegram" />}
              <button type="button" className="nx-btn nx-btn-ghost" onClick={openWizard}>Создать аккаунт</button>
            </div>
          </div>
        </form>
        <NxStage />
        </div>
      </div>
    );
  }

  // ---------- мастер регистрации ----------
  const nameOk = name.trim().length >= 2;
  const handleOk = HANDLE_OK.test(handle) && handleState.state !== "bad" && handleState.state !== "checking";
  const emailOk = EMAIL_OK.test(email.trim());

  return (
    <div className="sl-auth nx-auth">
      <NxBg />
      <div className="nx-split">
      <div className="nx-col">
        <NxTop step={step} total={5} onBack={back} />
        <div className="nx-step" key={step}>
          {step === 1 && (
            <form noValidate onSubmit={(e) => { e.preventDefault(); if (!nameOk) return; if (!handle) setHandle(suggestHandle(name)); setStep(2); }} style={{ display: "contents" }}>
              <h1 className="nx-h1">Как тебя зовут?</h1>
              <p className="nx-p">Это имя увидят твои друзья в чатах. Его можно будет поменять.</p>
              <NxField icon={<User size={19} />}>
                <input autoFocus autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Имя" aria-label="Имя" maxLength={40} enterKeyHint="next" />
              </NxField>
              <div className="nx-foot"><button type="submit" disabled={!nameOk} className="nx-btn nx-btn-primary">Продолжить</button></div>
            </form>
          )}

          {step === 2 && (
            <form noValidate onSubmit={(e) => { e.preventDefault(); if (handleOk) setStep(3); }} style={{ display: "contents" }}>
              <h1 className="nx-h1">Придумай @username</h1>
              <p className="nx-p">Уникальное имя, по которому тебя смогут найти в MiliGram.</p>
              <NxField bad={handleState.state === "bad"}>
                <span className="nx-at">@</span>
                <input autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} value={handle} placeholder="username" aria-label="@username" maxLength={24} enterKeyHint="next"
                  onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))} />
                {handleState.state === "checking" && <Loader2 size={18} className="animate-spin" />}
                {handleState.state === "ok" && <Check size={18} color="#9be7b0" />}
              </NxField>
              <p className={`nx-hint ${handleState.state === "bad" ? "err" : handleState.state === "ok" ? "ok" : ""}`}>
                {handleState.state === "bad" ? handleState.message : handleState.state === "ok" ? "Свободно" : "Латинские буквы, цифры и _, от 4 символов"}
              </p>
              {handleState.state === "bad" && <button type="button" className="nx-chip" onClick={() => setHandle(suggestHandle(name))}>Подобрать другой</button>}
              <div className="nx-foot"><button type="submit" disabled={!handleOk} className="nx-btn nx-btn-primary">Продолжить</button></div>
            </form>
          )}

          {step === 3 && (
            <form noValidate onSubmit={(e) => { e.preventDefault(); void submitEmail(); }} style={{ display: "contents" }}>
              <h1 className="nx-h1">Твоя почта</h1>
              <p className="nx-p">Отправим на неё письмо с кодом, чтобы убедиться, что она твоя.</p>
              <NxField icon={<Mail size={19} />} bad={!!emailHint}>
                <input autoFocus type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={email} placeholder="name@gmail.com" aria-label="Почта" enterKeyHint="send"
                  onChange={(e) => { setEmail(e.target.value); setEmailHint(null); setError(""); }} onBlur={checkEmail} />
              </NxField>
              {emailHint && (
                <p className="nx-hint err">{emailHint.message}{" "}
                  {emailHint.suggestion && <button type="button" onClick={() => { setEmail(emailHint.suggestion!); setEmailHint(null); }}>Исправить на {emailHint.suggestion}</button>}
                </p>
              )}
              {error && <p className="nx-err">{error}</p>}
              <div className="nx-foot">
                <button type="submit" disabled={busy || !emailOk} className="nx-btn nx-btn-primary">
                  {busy ? <Loader2 size={20} className="animate-spin" /> : "Получить код"}
                </button>
              </div>
            </form>
          )}

          {step === 4 && (
            <form noValidate onSubmit={(e) => { e.preventDefault(); void confirmCode(); }} style={{ display: "contents" }}>
              <h1 className="nx-h1">Код подтверждения</h1>
              <p className="nx-p">Код отправлен на <span style={{ color: "#fff" }}>{email.trim()}</span></p>
              <OtpCells value={emailCode} onChange={(v) => { setEmailCode(v); setCodeError(""); }} disabled={busy} error={!!codeError} />
              {codeError && <p className="nx-err">{codeError}</p>}
              <div className="nx-timer">
                <div className="nx-timer-row"><Clock size={18} /> {secondsLeft > 0 ? "Код действует ещё" : "Код истёк"} <b>{fmtTime(secondsLeft)}</b></div>
                <div className="nx-bar"><i style={{ width: `${(secondsLeft / CODE_TTL_SEC) * 100}%` }} /></div>
              </div>
              <p className="nx-note"><Lock size={15} /> Никому не сообщай код — даже «сотрудникам MiliGram». Мы его никогда не спрашиваем. Письма нет? Загляни в «Спам».</p>
              <div className="nx-foot">
                <button type="button" disabled={busy || resendIn > 0} onClick={resend} className="nx-btn nx-btn-primary">
                  {busy ? <Loader2 size={20} className="animate-spin" /> : resendIn > 0 ? `Отправить повторно через ${fmtTime(resendIn)}` : "Отправить код ещё раз"}
                </button>
              </div>
            </form>
          )}

          {step === 5 && (
            <form noValidate onSubmit={(e) => { e.preventDefault(); void finish(); }} style={{ display: "contents" }}>
              <h1 className="nx-h1">Придумай пароль</h1>
              <p className="nx-p">Минимум 8 символов. Надёжнее — с цифрами, заглавными буквами и знаками.</p>
              <NxField icon={<Lock size={19} />}>
                <input autoFocus type={showPw ? "text" : "password"} autoComplete="new-password" value={password} onChange={(e) => { setPassword(e.target.value); setError(""); }} placeholder="Пароль" aria-label="Пароль" />
                <button type="button" className="nx-eye" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? "Скрыть пароль" : "Показать пароль"}>{showPw ? <EyeOff size={19} /> : <Eye size={19} />}</button>
              </NxField>
              <StrengthBar password={password} />
              {!open && (
                <NxField icon={<AtSign size={19} />}>
                  <input autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Код доступа" aria-label="Код доступа" />
                </NxField>
              )}
              <label className="nx-check">
                <input type="checkbox" checked={consent} onChange={(e) => { setConsent(e.target.checked); setError(""); }} />
                <span>
                  Мне есть 14 лет. Я принимаю <Link href="/m/legal/rules" target="_blank">Правила пользования</Link>, <Link href="/m/legal/privacy" target="_blank">Политику конфиденциальности</Link> и даю <Link href="/m/legal/pd-consent" target="_blank">Согласие на обработку персональных данных</Link>
                </span>
              </label>
              <label className="nx-check">
                <input type="checkbox" checked={withTelegram} onChange={(e) => setWithTelegram(e.target.checked)} />
                <span>Привязать Telegram сейчас — уведомления о входах и вход по коду (необязательно, можно позже)</span>
              </label>
              {error && <p className="nx-err">{error}</p>}
              <div className="nx-foot">
                <button type="submit" disabled={busy || password.length < 8 || !consent} className="nx-btn nx-btn-primary">
                  {busy ? <Loader2 size={20} className="animate-spin" /> : "Создать аккаунт"}
                </button>
                <LegalLinks newTab />
              </div>
            </form>
          )}
        </div>
      </div>
      <NxStage />
      </div>
    </div>
  );
}

/** Человек уже вошёл на сайте Velox, но аккаунта MiliGram нет: одно нажатие «Продолжить» (имя и @username уже подобраны). */
export function JoinScreen({ defaultName, onLogout }: { defaultName: string; onLogout: () => void }) {
  const open = useGate();
  const [name, setName] = useState(defaultName);
  const [handle, setHandle] = useState(() => suggestHandle(defaultName));
  const [handleEdited, setHandleEdited] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [botUrl, setBotUrl] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const gateRef = useRef<string | undefined>(undefined);
  const handleRef = useRef(handle);

  async function join(e?: FormEvent) {
    e?.preventDefault();
    const bad = checkFields({ name, handle });
    if (bad) return setError(bad);
    setBusy(true); setError("");
    try {
      gateRef.current = gateRef.current ?? (await getGateToken(open, code));
      let h = handle;
      for (let attempt = 0; ; attempt++) {
        try {
          handleRef.current = h;
          const r = await mApi<{ ok?: boolean; needTelegram?: boolean; botUrl?: string }>("join", { gateToken: gateRef.current, handle: h, displayName: name.trim() });
          if (r.needTelegram && r.botUrl) setBotUrl(r.botUrl);
          else if (r.ok) { setDone(true); return; } // аккаунт создан: MessengerApp подхватит его сам (onSnapshot)
          else setError("Сервер не вернул ссылку на бота. Попробуй ещё раз");
          break;
        } catch (err: any) {
          if (!handleEdited && handleTaken(err) && attempt < 4) { h = suggestHandle(name); setHandle(h); continue; }
          throw err;
        }
      }
    } catch (err: any) { console.error("join", err); setError(errText(err)); }
    setBusy(false);
  }

  if (done) {
    return (
      <Shell>
        <Logo subtitle="Аккаунт создан" />
        <p className="text-sm text-white/60 text-center flex items-center justify-center gap-2"><Loader2 size={16} className="animate-spin" /> Открываю мессенджер…</p>
        <button onClick={() => window.location.reload()} className="block mx-auto mt-4 text-xs text-white/40">Не открылось? Обновить</button>
      </Shell>
    );
  }
  if (botUrl) {
    return (
      <TelegramStep
        botUrl={botUrl}
        onCancel={() => setBotUrl(null)}
        poll={async () => {
          const r = await mApi<{ telegramLinked: boolean }>("join");
          if (!r.telegramLinked) return "wait";
          await mApi("join", { gateToken: gateRef.current, handle: handleRef.current, displayName: name.trim() });
          setDone(true);
          return "done";
        }}
      />
    );
  }
  return (
    <Shell>
      <Logo subtitle={`Привет${name.trim() ? ", " + name.trim().split(" ")[0] : ""}! Остался один шаг`} />
      <form noValidate onSubmit={join} className="card p-5 space-y-3">
        <input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} placeholder="Как тебя зовут?" maxLength={40} className="input-field" required />
        <HandleLine handle={handle} edited={handleEdited} onEdit={() => setHandleEdited(true)} onChange={setHandle} />
        {!open && <input autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Код доступа" className="input-field" required />}
        {error && <p className="text-sm text-red-300">{error}</p>}
        <button type="submit" disabled={busy} className="btn-primary w-full py-3.5 text-base flex items-center justify-center gap-2 disabled:opacity-60">
          {busy && <Loader2 size={18} className="animate-spin" />} Продолжить
        </button>
      </form>
      <button onClick={onLogout} className="block mx-auto mt-4 text-xs text-white/40">Выйти из аккаунта</button>
    </Shell>
  );
}
