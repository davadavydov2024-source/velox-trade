"use client";

import { useEffect, useRef, useState, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Mail, Lock, User, ExternalLink, MessageCircle, CheckCircle2, Sparkles, ChevronLeft, CalendarDays, Eye, EyeOff, Check } from "lucide-react";
import { useAuth } from "@/lib/authContext";
import { auth } from "@/lib/firebase";
import { useToast } from "@/lib/toastContext";
import { getFeatureFlags } from "@/lib/featureFlags";
import { DEFAULT_FEATURE_FLAGS, FeatureFlags } from "@/types";
import { createTelegramRegisterRequest } from "@/lib/telegramRegister";
import { useLanguage, useLanguageStore } from "@/lib/languageStore";
import { LANGUAGES } from "@/lib/i18n";
import { useMascot } from "@/lib/mascotContext";
import { AuthBackground } from "@/components/AuthBackground";
import { TelegramLoginWidget } from "@/components/TelegramLoginWidget";
import { isUsernameAvailable, saveMyUsername, usernameFormatError } from "@/lib/usernames";

const TELEGRAM_BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT || "veloxtrade_robot";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function translateAuthError(code?: string) {
  switch (code) {
    case "auth/email-already-in-use":
      return "Этот email уже зарегистрирован";
    case "auth/invalid-email":
      return "Некорректный email";
    case "auth/weak-password":
      return "Слишком простой пароль";
    default:
      return "Ошибка регистрации. Попробуйте снова";
  }
}

// Шаги мастера регистрации — каждый рисуется как отдельная "страница" внутри карточки, со
// слайд-анимацией между ними (см. .auth-step-forward/.auth-step-back в globals.css).
// 0 — язык + способ регистрации; 1..4 — только для способа "пароль" (имя → email → возраст →
// пароль); путь "телеграм" со своего step 1 показывает одну форму (имя+email+возраст) и дальше сам
// управляет внутренними состояниями (ссылка на бота / ожидание / подтверждено).
// Шаги мастера регистрации — каждый рисуется как отдельная "страница" внутри карточки, со
// слайд-анимацией между ними (см. .auth-step-forward/.auth-step-back в globals.css).
// 0 — язык + способ регистрации; 1..4 — только для способа "пароль" (имя → email → возраст →
// пароль); путь "телеграм" со своего step 1 показывает одну форму (имя+email+возраст) и дальше сам
// управляет внутренними состояниями (ссылка на бота / ожидание / подтверждено).
type Step = 0 | 1 | 2;
const MIN_AGE = 6;
const MAX_AGE = 120;

function passwordStrength(pw: string): { score: number; label: string; color: string } {
  if (!pw) return { score: 0, label: "", color: "transparent" };
  let score = 0;
  if (pw.length >= 6) score++;
  if (pw.length >= 10) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  const labels = ["Слишком короткий", "Слабый", "Средний", "Хороший", "Надёжный"];
  const colors = ["#f87171", "#f87171", "#fbbf24", "#a3e635", "#4ade80"];
  if (pw.length < 6) return { score: 0, label: labels[0], color: colors[0] };
  return { score, label: labels[score], color: colors[score] };
}

const STEP_LABELS = ["Старт", "Данные", "Почта"];

/**
 * Поле для 6-значного кода: шесть красивых ячеек поверх одного настоящего input — так работают вставка
 * из буфера, автоподстановка кода из SMS/почты на телефоне и обычная клавиатура.
 */
function OtpInput({ value, onChange, disabled, error }: { value: string; onChange: (v: string) => void; disabled?: boolean; error?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="relative" onClick={() => ref.current?.focus()}>
      <div className="flex justify-center gap-1.5 sm:gap-2">
        {Array.from({ length: 6 }).map((_, i) => {
          const active = focused && i === Math.min(value.length, 5);
          return (
            <div
              key={i}
              className={`flex-1 min-w-0 max-w-[46px] h-14 rounded-[12px] border flex items-center justify-center text-2xl font-mono font-bold transition-all duration-150 ${
                error
                  ? "border-red-400/60 bg-red-400/5 text-red-300"
                  : active
                  ? "border-accent bg-accent/10 text-white ring-2 ring-accent/30"
                  : value[i]
                  ? "border-accent/40 bg-surface text-white"
                  : "border-border bg-surface text-white/30"
              }`}
            >
              {value[i] ?? (active ? <span className="w-px h-6 bg-accent animate-pulse" /> : "")}
            </div>
          );
        })}
      </div>
      <input
        ref={ref}
        value={value}
        disabled={disabled}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        aria-label="Код из письма"
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className="absolute inset-0 w-full h-full opacity-0 cursor-text text-base"
      />
    </div>
  );
}

function RegisterInner() {
  const { register, refreshProfile } = useAuth();
  const { toast } = useToast();
  const { celebrate } = useMascot();
  const router = useRouter();
  const searchParams = useSearchParams();
  const refCode = searchParams.get("ref");
  const { t } = useLanguage();
  const language = useLanguageStore((s) => s.language);
  const setLanguage = useLanguageStore((s) => s.setLanguage);

  const [flags, setFlags] = useState<FeatureFlags>(DEFAULT_FEATURE_FLAGS);
  const [flagsLoaded, setFlagsLoaded] = useState(false);
  const [mode, setMode] = useState<"password" | "telegram">("password");
  const [step, setStep] = useState<Step>(0);
  const [dir, setDir] = useState<1 | -1>(1);

  useEffect(() => {
    getFeatureFlags().then((f) => {
      setFlags(f);
      setFlagsLoaded(true);
      if (!f.telegramRegisterEnabled) setMode("password");
    });
  }, []);

  function goNext() {
    setDir(1);
    setStep((s) => Math.min(2, s + 1) as Step);
  }
  function goBack() {
    // Возврат из «ссылка на бота» / «ввод кода» сбрасывает промежуточное состояние — иначе при
    // повторном входе на шаг человек видел бы старую ссылку или старый код.
    if (mode === "telegram" && step === 1) resetTelegramFlow();
    if (mode === "password" && step === 2) {
      setEmailCode("");
      setCodeError(null);
    }
    setDir(-1);
    setStep((s) => Math.max(0, s - 1) as Step);
  }

  // --- регистрация по паролю ---
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [tgUsername, setTgUsername] = useState("");
  const [email, setEmail] = useState("");
  const [age, setAge] = useState("");
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [loading, setLoading] = useState(false);

  // --- подтверждение почты кодом из письма (шаг 2 пути "пароль") ---
  const [emailCode, setEmailCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [resending, setResending] = useState(false);
  const confirmingRef = useRef(false);
  const [emailStatus, setEmailStatus] = useState<{ state: "idle" | "checking" | "ok" | "bad"; message?: string; suggestion?: string }>({ state: "idle" });

  // --- регистрация через Telegram ---
  const [tgName, setTgName] = useState("");
  const [tgEmail, setTgEmail] = useState("");
  const [tgAge, setTgAge] = useState("");
  const [tgLinkUrl, setTgLinkUrl] = useState<string | null>(null);
  const [tgCode, setTgCode] = useState<string | null>(null);
  const [tgCreating, setTgCreating] = useState(false);
  const [tgConfirmed, setTgConfirmed] = useState(false);
  const [tgError, setTgError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  function resetTelegramFlow() {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
    setTgLinkUrl(null);
    setTgCode(null);
    setTgConfirmed(false);
    setTgError(null);
  }

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  // Обратный отсчёт до возможности запросить код повторно.
  useEffect(() => {
    if (resendIn <= 0) return;
    const id = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(id);
  }, [resendIn]);

  // Живая проверка адреса: формат, одноразовые домены, опечатки, наличие почтового сервера.
  useEffect(() => {
    if (mode !== "password") return;
    const value = email.trim();
    if (!EMAIL_RE.test(value)) {
      setEmailStatus({ state: "idle" });
      return;
    }
    setEmailStatus({ state: "checking" });
    const ctrl = new AbortController();
    const id = setTimeout(async () => {
      try {
        const res = await fetch("/api/auth/email-check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: value }),
          signal: ctrl.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok && !data.error) return setEmailStatus({ state: "idle" });
        if (res.status === 429 || res.status >= 500) return setEmailStatus({ state: "idle" }); // сервер всё равно проверит при отправке кода
        setEmailStatus(data.ok ? { state: "ok" } : { state: "bad", message: data.error, suggestion: data.suggestion });
      } catch {
        if (!ctrl.signal.aborted) setEmailStatus({ state: "idle" });
      }
    }, 600);
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [email, mode]);

  // Как только введена шестая цифра — проверяем код сразу, без отдельного нажатия кнопки.
  useEffect(() => {
    if (step === 2 && mode === "password" && emailCode.length === 6 && !loading) void confirmEmailCode();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emailCode]);

  // Шаг 1 -> 2: все данные введены одной формой — проверяем и отправляем код подтверждения на почту.
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      toast("warning", "Введи имя");
      return;
    }
    const usernameErr = usernameFormatError(username);
    if (usernameErr) {
      toast("warning", usernameErr);
      return;
    }
    if (!EMAIL_RE.test(email.trim())) {
      toast("warning", "Введи корректный email");
      return;
    }
    const ageValue = Number(age);
    if (!Number.isInteger(ageValue) || ageValue < MIN_AGE || ageValue > MAX_AGE) {
      toast("warning", `Укажи реальный возраст (от ${MIN_AGE} до ${MAX_AGE})`);
      return;
    }
    if (password.length < 6) {
      toast("warning", "Пароль должен быть не короче 6 символов");
      return;
    }
    if (emailStatus.state === "bad") {
      toast("warning", emailStatus.message || "Проверь адрес почты");
      return;
    }
    setLoading(true);
    try {
      if (!(await isUsernameAvailable(username))) {
        toast("warning", "Этот юзернейм уже занят");
        return;
      }
      const res = await fetch("/api/auth/email-code/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 429 && data.retryAfter) {
          // код только что отправляли — пускаем на ввод, он уже в почте
          toast("warning", "Код уже отправлен — проверь почту");
          setEmailCode("");
          setCodeError(null);
          setResendIn(data.retryAfter);
          goNext();
          return;
        }
        if (data.suggestion) setEmailStatus({ state: "bad", message: data.error, suggestion: data.suggestion });
        toast("error", data.error || "Не удалось отправить код");
        return;
      }
      setEmailCode("");
      setCodeError(null);
      setResendIn(30);
      goNext();
    } catch {
      toast("error", "Не удалось отправить код");
    } finally {
      setLoading(false);
    }
  }

  async function resendCode() {
    setResending(true);
    try {
      const res = await fetch("/api/auth/email-code/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.retryAfter) setResendIn(data.retryAfter);
        toast("error", data.error || "Не удалось отправить код");
        return;
      }
      setEmailCode("");
      setCodeError(null);
      setResendIn(30);
      toast("success", "Новый код отправлен на почту");
    } catch {
      toast("error", "Не удалось отправить код");
    } finally {
      setResending(false);
    }
  }

  // Шаг 2: код из письма введён — проверяем, создаём аккаунт и помечаем почту подтверждённой.
  async function confirmEmailCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (confirmingRef.current || emailCode.length !== 6) return;
    confirmingRef.current = true;
    setLoading(true);
    setCodeError(null);
    try {
      const res = await fetch("/api/auth/email-code/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), code: emailCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCodeError(data.error || "Не удалось проверить код");
        setEmailCode("");
        return;
      }

      // Пока идёт регистрация, окно «придумай юзернейм» (UsernameGate) не показываем.
      try { sessionStorage.setItem("registering-username", "1"); } catch {}
      await register(email.trim(), password, name.trim(), language, Number(age), { skipVerificationEmail: true });
      try {
        if (auth.currentUser) {
          await saveMyUsername(auth.currentUser.uid, username);
        }
      } catch {
        // Успели занять между проверкой и созданием аккаунта — сайт попросит выбрать другой.
        toast("warning", "Юзернейм успели занять — выбери другой на следующем экране");
      } finally {
        try { sessionStorage.removeItem("registering-username"); } catch {}
      }

      // Сервер сам ставит emailVerified:true — он видит, что код для ЭТОЙ почты уже подтверждён.
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (idToken) {
          const fin = await fetch("/api/auth/email-code/finalize", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
          });
          if (fin.ok) await auth.currentUser?.getIdToken(true);
          else toast("warning", "Аккаунт создан, но отметить почту подтверждённой не удалось — это можно сделать позже в профиле");
        }
      } catch {
        toast("warning", "Аккаунт создан, но отметить почту подтверждённой не удалось — это можно сделать позже в профиле");
      }
      try { await refreshProfile(); } catch {}

      if (refCode) {
        try {
          const idToken = await auth.currentUser?.getIdToken();
          if (idToken) {
            await fetch("/api/auth/apply-referral", {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
              body: JSON.stringify({ code: refCode }),
            });
          }
        } catch {
          // Реферальный бонус не критичен для регистрации — молча игнорируем ошибку.
        }
      }
      toast("success", "Аккаунт создан, почта подтверждена!");
      celebrate("register");
      router.push("/profile");
    } catch (err: any) {
      try { sessionStorage.removeItem("registering-username"); } catch {}
      toast("error", translateAuthError(err?.code));
    } finally {
      confirmingRef.current = false;
      setLoading(false);
    }
  }

  async function handleStartTelegramRegister(e: React.FormEvent) {
    e.preventDefault();
    const tgUsernameErr = usernameFormatError(tgUsername);
    if (tgUsernameErr) {
      toast("warning", tgUsernameErr);
      return;
    }
    const ageValue = Number(tgAge);
    if (!Number.isInteger(ageValue) || ageValue < MIN_AGE || ageValue > MAX_AGE) {
      toast("warning", `Укажи реальный возраст (от ${MIN_AGE} до ${MAX_AGE})`);
      return;
    }
    setTgError(null);
    if (pollRef.current) clearInterval(pollRef.current);
    setTgCreating(true);
    try {
      if (!(await isUsernameAvailable(tgUsername))) {
        toast("warning", "Этот юзернейм уже занят");
        return;
      }
      const code = await createTelegramRegisterRequest(tgEmail, tgName, ageValue, tgUsername);
      setTgCode(code);
      setTgLinkUrl(`https://t.me/${TELEGRAM_BOT}?start=${code}`);

      pollRef.current = setInterval(async () => {
        try {
          const res = await fetch(`/api/telegram/register-status?code=${code}`);
          const data = await res.json();
          if (data.done) {
            setTgConfirmed(true);
            if (pollRef.current) clearInterval(pollRef.current);
          } else if (data.failed) {
            // бот отказал (почта уже занята) или заявка устарела — показываем причину и форму заново
            if (pollRef.current) clearInterval(pollRef.current);
            setTgError(data.message || "Не удалось завершить регистрацию — попробуй ещё раз.");
            setTgLinkUrl(null);
            setTgCode(null);
          }
        } catch {
          // сеть моргнула — просто попробуем на следующем тике
        }
      }, 3000);
    } catch (err: any) {
      toast("error", err?.message || "Не удалось начать регистрацию");
    } finally {
      setTgCreating(false);
    }
  }

  if (!flagsLoaded) {
    return (
      <div className="relative min-h-[calc(100vh-64px)] flex items-center justify-center px-4">
        <AuthBackground />
        <p className="text-white/40">Загрузка...</p>
      </div>
    );
  }

  if (!flags.registrationEnabled) {
    return (
      <div className="relative min-h-[calc(100vh-64px)] flex items-center justify-center px-4 py-16">
        <AuthBackground />
        <div className="card auth-card-rise p-8 text-center max-w-md w-full">
          <h1 className="text-xl font-bold mb-2">Регистрация временно закрыта</h1>
          <p className="text-white/40 text-sm">
            Администратор временно отключил регистрацию новых аккаунтов. Попробуй зайти позже.
          </p>
          <Link href="/auth/login" className="text-accent hover:underline text-sm mt-4 inline-block">
            ← Ко входу
          </Link>
        </div>
      </div>
    );
  }

  const pwStrength = passwordStrength(password);
  const usesSteps = mode === "password" && flags.registrationEnabled;
  const totalSteps = 3; // 0 старт, 1 данные, 2 Telegram — только для пути "пароль"; для телеграма степпер не показываем
  const animClass = dir === 1 ? "auth-step-forward" : "auth-step-back";

  return (
    <div className="relative min-h-[calc(100vh-64px)] flex items-center justify-center px-4 py-16">
      <AuthBackground />

      <div className="auth-card-rise max-w-md w-full">
        <div className="auth-glow-border rounded-card">
        <div className="card p-8 relative overflow-hidden z-[1]">
          <div
            className="absolute top-0 left-0 right-0 h-[2px] opacity-70"
            style={{ background: "linear-gradient(90deg, transparent, var(--color-accent), transparent)" }}
          />

          <div className="flex items-center gap-3 mb-1">
            {step > 0 && (
              <button
                type="button"
                onClick={goBack}
                className="shrink-0 w-7 h-7 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-colors"
              >
                <ChevronLeft size={16} />
              </button>
            )}
            <Sparkles size={20} className="text-accent shrink-0" />
            <h1
              className="text-2xl font-bold auth-title-sheen bg-clip-text text-transparent"
              style={{ backgroundImage: "linear-gradient(90deg, #fff, var(--color-accent-light), #fff)" }}
            >
              {t("auth_register_title")}
            </h1>
          </div>
          <p className="text-white/40 text-sm mb-5">{t("auth_register_subtitle")}</p>

          {/* Степпер с подписями — виден только на пути "пароль", у телеграм-пути своя внутренняя логика статусов */}
          {usesSteps && (
            <div className="flex items-center mb-7">
              {STEP_LABELS.map((label, i) => (
                <div key={label} className="flex items-center flex-1 last:flex-none">
                  <div className="flex flex-col items-center gap-1.5">
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all duration-300 ${
                        i < step
                          ? "bg-accent text-black"
                          : i === step
                          ? "bg-accent/15 text-accent ring-2 ring-accent"
                          : "bg-white/5 text-white/30"
                      }`}
                    >
                      {i < step ? <Check size={14} strokeWidth={3} /> : i + 1}
                    </div>
                    <span className={`text-[10px] font-medium ${i <= step ? "text-white/70" : "text-white/25"}`}>{label}</span>
                  </div>
                  {i < STEP_LABELS.length - 1 && (
                    <div className={`flex-1 h-px mx-2 mb-4 transition-colors duration-300 ${i < step ? "bg-accent" : "bg-white/10"}`} />
                  )}
                </div>
              ))}
            </div>
          )}

          <div key={`${mode}-${step}`} className={animClass}>
            {step === 0 && (
              <div className="space-y-6">
                <div>
                  <p className="text-xs text-white/40 mb-2">{t("auth_language_label")}</p>
                  <div className="flex gap-2">
                    {LANGUAGES.map((l) => (
                      <button
                        key={l.code}
                        type="button"
                        onClick={() => setLanguage(l.code)}
                        className={`flex-1 py-2 rounded-btn text-sm flex items-center justify-center gap-1.5 transition-all duration-200 ${
                          language === l.code ? "bg-accent text-black scale-[1.02]" : "bg-surface text-white/60 hover:bg-white/10"
                        }`}
                      >
                        <span>{l.flag}</span> {l.label}
                      </button>
                    ))}
                  </div>
                </div>

                {(flags.telegramRegisterEnabled || flags.telegramLoginEnabled) && (
                  <div className="space-y-3">
                    <p className="text-xs text-white/40">Быстрая регистрация через Telegram</p>
                    <TelegramLoginWidget
                      refCode={refCode}
                      onSuccess={() => {
                        celebrate("register");
                        router.push("/profile");
                      }}
                    />
                    <p className="text-[11px] text-white/30 text-center">
                      Один клик через официальный вход Telegram — без пароля и почты. Юзернейм выберешь после входа.
                    </p>
                    <div className="flex items-center gap-2 text-xs text-white/30">
                      <div className="h-px bg-white/10 flex-1" /> или другим способом <div className="h-px bg-white/10 flex-1" />
                    </div>
                  </div>
                )}

                {flags.telegramRegisterEnabled && (
                  <div>
                    <p className="text-xs text-white/40 mb-2">Способ регистрации</p>
                    <div className="relative flex bg-surface rounded-btn p-1">
                      <div
                        className="absolute top-1 bottom-1 w-[calc(50%-4px)] rounded-btn bg-accent transition-transform duration-300 ease-out"
                        style={{ transform: mode === "password" ? "translateX(0)" : "translateX(calc(100% + 8px))" }}
                      />
                      <button
                        type="button"
                        onClick={() => setMode("password")}
                        className={`relative z-10 flex-1 py-2 rounded-btn text-sm font-medium transition-colors duration-200 ${
                          mode === "password" ? "text-black" : "text-white/60"
                        }`}
                      >
                        Email и пароль
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode("telegram")}
                        className={`relative z-10 flex-1 py-2 rounded-btn text-sm font-medium flex items-center justify-center gap-1.5 transition-colors duration-200 ${
                          mode === "telegram" ? "text-black" : "text-white/60"
                        }`}
                      >
                        <MessageCircle size={14} /> Через Telegram
                      </button>
                    </div>
                  </div>
                )}

                <button type="button" onClick={goNext} className="btn-primary w-full py-3 hover:shadow-[0_0_24px_-4px_var(--color-accent)] transition-shadow">
                  Продолжить
                </button>
              </div>
            )}

            {step === 1 && mode === "password" && (
              <form onSubmit={handleSubmit} className="space-y-3.5">
                <div className="relative group">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30 group-focus-within:text-accent transition-colors" size={18} />
                  <input
                    autoFocus
                    required
                    autoComplete="name"
                    enterKeyHint="next"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t("auth_name_placeholder")}
                    className="input-field pl-10 focus:ring-2 focus:ring-accent/30 transition-shadow"
                  />
                </div>

                <div>
                  <div className="relative group">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/30 group-focus-within:text-accent transition-colors text-sm">@</span>
                    <input
                      required
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={20}
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                      placeholder="Юзернейм (латиница, цифры, _)"
                      className="input-field pl-9 focus:ring-2 focus:ring-accent/30 transition-shadow"
                    />
                  </div>
                  <p className="text-[11px] text-white/30 mt-1 ml-1">3-20 символов. Это ссылка на твой профиль — обязателен.</p>
                </div>

                <div>
                  <div className="relative group">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30 group-focus-within:text-accent transition-colors" size={18} />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      enterKeyHint="next"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      onBlur={() => setEmailTouched(true)}
                      placeholder={t("auth_email_placeholder")}
                      className={`input-field pl-10 pr-10 focus:ring-2 transition-shadow ${
                        (emailTouched && email && !EMAIL_RE.test(email.trim())) || emailStatus.state === "bad"
                          ? "border-red-400/60 focus:ring-red-400/20"
                          : "focus:ring-accent/30"
                      }`}
                    />
                    {emailStatus.state === "ok" && <Check size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-green-400" />}
                    {emailStatus.state === "checking" && (
                      <span className="absolute right-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full border-2 border-white/15 border-t-accent auth-spin-slow" />
                    )}
                  </div>
                  {emailStatus.state === "bad" ? (
                    <p className="text-[11px] text-red-400/90 mt-1 ml-1">
                      {emailStatus.message}{" "}
                      {emailStatus.suggestion && (
                        <button type="button" onClick={() => setEmail(emailStatus.suggestion!)} className="underline text-accent">
                          Исправить на {emailStatus.suggestion}
                        </button>
                      )}
                    </p>
                  ) : emailTouched && email && !EMAIL_RE.test(email.trim()) ? (
                    <p className="text-[11px] text-red-400/80 mt-1 ml-1">Проверь адрес — похоже, в нём ошибка</p>
                  ) : (
                    <p className="text-[11px] text-white/30 mt-1 ml-1">Пришлём 6-значный код — нужна настоящая почта.</p>
                  )}
                </div>

                <div>
                  <div className="relative group">
                    <CalendarDays className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30 group-focus-within:text-accent transition-colors" size={18} />
                    <input
                      required
                      type="number"
                      inputMode="numeric"
                      min={MIN_AGE}
                      max={MAX_AGE}
                      enterKeyHint="next"
                      value={age}
                      onChange={(e) => setAge(e.target.value)}
                      placeholder="Возраст"
                      className="input-field pl-10 focus:ring-2 focus:ring-accent/30 transition-shadow"
                    />
                  </div>
                  <p className="text-[11px] text-white/25 mt-1 ml-1">Видно только администрации, нигде на сайте не показывается.</p>
                </div>

                <div>
                  <div className="relative group">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30 group-focus-within:text-accent transition-colors" size={18} />
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t("auth_password_placeholder")}
                      className="input-field pl-10 pr-11 focus:ring-2 focus:ring-accent/30 transition-shadow"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-white/30 hover:text-white/70 transition-colors"
                      aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
                      tabIndex={-1}
                    >
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                  {password && (
                    <div className="mt-2">
                      <div className="flex gap-1">
                        {[1, 2, 3, 4].map((n) => (
                          <div
                            key={n}
                            className="h-1 flex-1 rounded-full transition-colors duration-300"
                            style={{ background: n <= pwStrength.score ? pwStrength.color : "rgba(255,255,255,0.08)" }}
                          />
                        ))}
                      </div>
                      <p className="text-[11px] mt-1 ml-0.5" style={{ color: pwStrength.color }}>
                        {pwStrength.label}
                      </p>
                    </div>
                  )}
                </div>

                <label className="flex items-start gap-2.5 text-xs text-white/50 pt-1 cursor-pointer">
                  <input type="checkbox" required checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 accent-[#ff9800]" />
                  <span>
                    Я согласен с{" "}
                    <Link href="/rules" target="_blank" className="text-accent hover:underline">
                      правилами платформы
                    </Link>
                    ,{" "}
                    <Link href="/privacy" target="_blank" className="text-accent hover:underline">
                      политикой конфиденциальности
                    </Link>{" "}
                    и{" "}
                    <Link href="/terms" target="_blank" className="text-accent hover:underline">
                      пользовательским соглашением
                    </Link>
                    .
                  </span>
                </label>

                <button
                  disabled={loading || !agreed || emailStatus.state === "bad"}
                  className="btn-primary w-full py-3 disabled:opacity-50 hover:shadow-[0_0_24px_-4px_var(--color-accent)] transition-shadow"
                >
                  {loading ? "Отправляем код..." : "Далее — получить код на почту"}
                </button>
              </form>
            )}

            {step === 2 && mode === "password" && (
              <form onSubmit={confirmEmailCode} className="space-y-5">
                <div className="text-center space-y-3">
                  <div className="relative w-14 h-14 mx-auto rounded-full bg-accent/10 ring-1 ring-accent/30 flex items-center justify-center">
                    <Mail size={22} className="text-accent" />
                    <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-accent animate-pulse" />
                  </div>
                  <div>
                    <p className="text-base font-semibold text-white">Проверь почту</p>
                    <p className="text-sm text-white/50 mt-1">
                      Мы отправили 6-значный код на
                      <br />
                      <span className="text-white/80 font-medium break-all">{email.trim()}</span>
                    </p>
                  </div>
                </div>

                <OtpInput
                  value={emailCode}
                  onChange={(v) => {
                    setEmailCode(v);
                    setCodeError(null);
                  }}
                  disabled={loading}
                  error={!!codeError}
                />
                {codeError && <p className="text-xs text-red-400 text-center -mt-2">{codeError}</p>}

                <button
                  disabled={loading || emailCode.length !== 6}
                  className="btn-primary w-full py-3 disabled:opacity-50 hover:shadow-[0_0_24px_-4px_var(--color-accent)] transition-shadow"
                >
                  {loading ? t("auth_submit_creating") : "Подтвердить и создать аккаунт"}
                </button>

                <div className="text-center text-xs text-white/40 space-y-1.5">
                  <p>Письма нет? Загляни в папку «Спам» — иногда оно попадает туда.</p>
                  {resendIn > 0 ? (
                    <p>Отправить код ещё раз можно через {resendIn} сек.</p>
                  ) : (
                    <button type="button" onClick={resendCode} disabled={resending} className="text-accent hover:underline disabled:opacity-50">
                      {resending ? "Отправляем..." : "Отправить код ещё раз"}
                    </button>
                  )}
                  <div>
                    <button type="button" onClick={goBack} className="text-white/40 hover:text-white/70 underline">
                      Изменить почту
                    </button>
                  </div>
                </div>
              </form>
            )}

            {step >= 1 && mode === "telegram" && (
              <>
                {tgConfirmed ? (
                  <div className="text-center py-4 space-y-4">
                    <CheckCircle2 className="mx-auto text-green-400" size={36} />
                    <p className="text-sm text-white/70">
                      Аккаунт создан! Код для входа уже отправлен тебе в Telegram — введи его на странице входа.
                    </p>
                    <Link href="/auth/login" className="btn-primary inline-block px-6 py-3 text-sm">
                      Перейти ко входу
                    </Link>
                  </div>
                ) : tgLinkUrl ? (
                  <div className="space-y-3 text-center py-2">
                    <div className="relative w-14 h-14 mx-auto">
                      <div className="absolute inset-0 rounded-full border-2 border-accent/20 border-t-accent auth-spin-slow" />
                      <div className="absolute inset-0 flex items-center justify-center">
                        <MessageCircle size={22} className="text-accent" />
                      </div>
                    </div>
                    <a
                      href={tgLinkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-primary px-6 py-3 text-sm inline-flex items-center gap-2 hover:shadow-[0_0_24px_-4px_var(--color-accent)] transition-shadow"
                    >
                      Открыть Telegram-бота <ExternalLink size={14} />
                    </a>
                    <div>
                      <a href={`tg://resolve?domain=${TELEGRAM_BOT}&start=${tgCode}`} className="text-xs text-accent underline">Открыть сразу в приложении Telegram</a>
                    </div>
                    <p className="text-xs text-white/40">
                      Нажми «Start» в боте — аккаунт создастся автоматически, и мы пришлём код для входа прямо туда.
                      Эта страница обновится сама.
                    </p>
                    <p className="text-[11px] text-white/35">
                      Ссылка не открылась? Найди @{TELEGRAM_BOT} в Telegram и отправь ему: <span className="text-white/60 select-all">/start {tgCode}</span>
                    </p>
                    <div className="flex items-center justify-center gap-2 text-xs text-white/30 pt-2">
                      <span className="w-2 h-2 rounded-full bg-accent animate-pulse" /> Ждём подтверждения...
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleStartTelegramRegister} className="space-y-4">
                    {tgError && <p className="text-xs text-red-400 bg-red-400/10 rounded-btn px-3 py-2">{tgError}</p>}
                    <div className="relative group">
                      <User className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30 group-focus-within:text-accent transition-colors" size={18} />
                      <input
                        autoFocus
                        required
                        autoComplete="name"
                        value={tgName}
                        onChange={(e) => setTgName(e.target.value)}
                        placeholder="Имя пользователя"
                        className="input-field pl-10 focus:ring-2 focus:ring-accent/30 transition-shadow"
                      />
                    </div>
                  <div>
                    <div className="relative group">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/30 group-focus-within:text-accent transition-colors text-sm">@</span>
                      <input
                        required
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        maxLength={20}
                        value={tgUsername}
                        onChange={(e) => setTgUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                        placeholder="Юзернейм (латиница, цифры, _)"
                        className="input-field pl-9 focus:ring-2 focus:ring-accent/30 transition-shadow"
                      />
                    </div>
                    <p className="text-[11px] text-white/30 mt-1 ml-1">3-20 символов. Это ссылка на твой профиль — обязателен.</p>
                  </div>

                    <div className="relative group">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30 group-focus-within:text-accent transition-colors" size={18} />
                      <input
                        type="email"
                        required
                        autoComplete="email"
                        value={tgEmail}
                        onChange={(e) => setTgEmail(e.target.value)}
                        placeholder="Email"
                        className="input-field pl-10 focus:ring-2 focus:ring-accent/30 transition-shadow"
                      />
                    </div>
                    <div className="relative group">
                      <CalendarDays className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30 group-focus-within:text-accent transition-colors" size={18} />
                      <input
                        type="number"
                        required
                        min={MIN_AGE}
                        max={MAX_AGE}
                        value={tgAge}
                        onChange={(e) => setTgAge(e.target.value)}
                        placeholder="Возраст"
                        className="input-field pl-10 focus:ring-2 focus:ring-accent/30 transition-shadow"
                      />
                    </div>
                    <button
                      disabled={tgCreating}
                      className="btn-primary w-full py-3 disabled:opacity-50 hover:shadow-[0_0_24px_-4px_var(--color-accent)] transition-shadow"
                    >
                      {tgCreating ? "Готовим ссылку..." : "Продолжить в Telegram"}
                    </button>
                    <p className="text-xs text-white/30 text-center">Без пароля — вход будет по коду из Telegram.</p>
                  </form>
                )}
              </>
            )}
          </div>

          <p className="text-center text-sm text-white/40 mt-6">
            {t("auth_have_account")}{" "}
            <Link href="/auth/login" className="text-accent hover:underline">
              {t("auth_login_link")}
            </Link>
          </p>
        </div>
        </div>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <div className="relative min-h-[calc(100vh-64px)] flex items-center justify-center px-4">
          <AuthBackground />
          <p className="text-white/40">Загрузка...</p>
        </div>
      }
    >
      <RegisterInner />
    </Suspense>
  );
}
