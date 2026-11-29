"use client";

import Link from "next/link";
import { ReactNode, useEffect, useRef, useState } from "react";
import { ArrowLeft, AtSign, Bell, Gift, Lock, MessageCircle, ShieldCheck, Users } from "lucide-react";
import { CookieSettingsButton } from "@/components/CookieConsent";
import { LEGAL_DOCS } from "@/lib/messenger/legal";

/** Время в формате м:сс. */
export const fmtTime = (sec: number) => `${Math.floor(Math.max(0, sec) / 60)}:${String(Math.max(0, sec) % 60).padStart(2, "0")}`;

/** Верхняя панель мастера: круглая кнопка «назад», полоски прогресса и счётчик шага. */
export function NxTop({ step, total, onBack }: { step: number; total: number; onBack: () => void }) {
  return (
    <div className="nx-top">
      <button type="button" className="nx-back" onClick={onBack} aria-label="Назад"><ArrowLeft size={18} /></button>
      <div className="nx-prog" role="progressbar" aria-valuemin={1} aria-valuemax={total} aria-valuenow={step}>
        <i style={{ width: `${(step / total) * 100}%` }} />
      </div>
      <span className="nx-count">{step}/{total}</span>
    </div>
  );
}

/** Поле ввода с иконкой слева. */
export function NxField({ icon, bad, children }: { icon?: ReactNode; bad?: boolean; children: ReactNode }) {
  return <div className={`nx-field ${bad ? "bad" : ""}`}>{icon}{children}</div>;
}

/** Ссылки на документы (политика, согласие на ПД, правила, cookie, оферта). */
export function LegalLinks({ newTab }: { newTab?: boolean }) {
  const order = ["privacy", "pd-consent", "rules", "cookies", "offer"];
  const docs = order.map((s) => LEGAL_DOCS.find((d) => d.slug === s)!).filter(Boolean);
  const label: Record<string, string> = { privacy: "Политика конфиденциальности", "pd-consent": "Согласие на обработку ПД", rules: "Правила пользования", cookies: "Cookie Policy", offer: "Публичная оферта" };
  return (
    <nav className="nx-links" aria-label="Документы">
      {docs.map((d) => (
        <Link key={d.slug} href={`/m/legal/${d.slug}`} {...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{label[d.slug] ?? d.title}</Link>
      ))}
      <CookieSettingsButton>Настройки cookie</CookieSettingsButton>
    </nav>
  );
}

const SLIDES = [
  { icon: MessageCircle, title: "Добро пожаловать в MiliGram", text: "Мессенджер, в котором легко оставаться на связи с теми, кто тебе важен." },
  { icon: Users, title: "Чаты, группы и каналы", text: "Личные переписки, группы, каналы с реакциями, голосовые и видеокружки." },
  { icon: Gift, title: "Подарки и оформление", text: "Рамки, статусы, цвет ника и подарки — чтобы выделяться." },
  { icon: AtSign, title: "Твой @username", text: "Придумай уникальное имя — по нему тебя найдут друзья. Займёт меньше минуты." },
];

/** Карусель приветствия: «Далее» листает, на последнем слайде — «Создать аккаунт», «У меня уже есть аккаунт» и документы. Работает свайп. */
export function IntroCarousel({ onCreate, onLogin }: { onCreate: () => void; onLogin: () => void }) {
  const [i, setI] = useState(0);
  const startX = useRef<number | null>(null);
  const last = i === SLIDES.length - 1;
  const go = (n: number) => setI(Math.min(SLIDES.length - 1, Math.max(0, n)));

  return (
    <div className="nx-col">
      <div className="nx-step">
        <p className="nx-brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/miligram/icon-512.png" alt="" />MiliGram
        </p>
        <div
          className="nx-slides"
          onTouchStart={(e) => { startX.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            if (startX.current == null) return;
            const dx = e.changedTouches[0].clientX - startX.current;
            startX.current = null;
            if (Math.abs(dx) > 40) go(i + (dx < 0 ? 1 : -1));
          }}
        >
          <div className="nx-track" style={{ transform: `translateX(-${i * 100}%)` }}>
            {SLIDES.map((s, k) => {
              const Icon = s.icon;
              return (
                <div key={k} className="nx-slide" aria-hidden={k !== i}>
                  <div className="nx-hero">
                    <span className="nx-ico"><Icon size={38} strokeWidth={1.6} /></span>
                    <h2>{s.title}</h2>
                    <p>{s.text}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="nx-dots">
          {SLIDES.map((_, k) => <button key={k} type="button" aria-label={`Слайд ${k + 1}`} onClick={() => go(k)} className={`nx-dot ${k === i ? "on" : ""}`} />)}
        </div>
        {last ? (
          <div className="nx-foot" style={{ paddingTop: 0 }}>
            <button type="button" className="nx-btn nx-btn-primary" onClick={onCreate}>Создать аккаунт</button>
            <button type="button" className="nx-btn nx-btn-ghost" onClick={onLogin}>У меня уже есть аккаунт</button>
            <LegalLinks />
          </div>
        ) : (
          <div className="nx-foot" style={{ paddingTop: 0 }}>
            <button type="button" className="nx-btn nx-btn-primary" onClick={() => go(i + 1)}>Далее</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Шесть ячеек кода поверх одного настоящего input: работают вставка, автоподстановка с телефона и обычная клавиатура. */
export function OtpCells({ value, onChange, disabled, error }: { value: string; onChange: (v: string) => void; disabled?: boolean; error?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="nx-otp" style={{ position: "relative" }} onClick={() => ref.current?.focus()}>
      {Array.from({ length: 6 }).map((_, k) => {
        const active = focused && k === Math.min(value.length, 5);
        return (
          <div key={k} className={`nx-cell ${error ? "bad" : active ? "act" : value[k] ? "fill" : ""}`}>
            {value[k] ?? (active ? <span className="nx-caret" /> : "")}
          </div>
        );
      })}
      <input
        ref={ref} value={value} disabled={disabled} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" aria-label="Код из письма"
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, fontSize: 16 }}
      />
    </div>
  );
}

/** Оценка пароля 0..4 (длина, регистр, цифры, символы). */
export function passwordScore(p: string): number {
  let s = 0;
  if (p.length >= 8) s++;
  if (p.length >= 12) s++;
  if (/[a-zа-я]/.test(p) && /[A-ZА-Я]/.test(p)) s++;
  if (/\d/.test(p) && /[^A-Za-zА-Яа-я0-9]/.test(p)) s++;
  return Math.min(4, s);
}
export function StrengthBar({ password }: { password: string }) {
  const s = password ? Math.max(1, passwordScore(password)) : 0;
  return <div className="nx-strength" aria-hidden>{[0, 1, 2, 3].map((k) => <i key={k} className={k < s ? "on" : ""} />)}</div>;
}

const CHAT: { me: boolean; t: string }[] = [
  { me: false, t: "Ты уже в MiliGram? 👀" },
  { me: true, t: "Да, переехал! Тут спокойно" },
  { me: false, t: "А с безопасностью как?" },
  { me: true, t: "Вход с 2FA, а о каждом входе приходит уведомление 🔒" },
  { me: false, t: "Класс, переезжаю тоже!" },
];

/** Правая витрина: вылетает телефон, в нём друзья переписываются о безопасности MiliGram (печатают по очереди, цикл повторяется). */
export function NxStage({ intro }: { intro?: boolean }) {
  const [n, setN] = useState(0);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    let stop = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const wait = (ms: number) => new Promise<void>((r) => { timers.push(setTimeout(r, ms)); });
    (async () => {
      await wait(1300);
      while (!stop) {
        setN(0);
        for (let i = 0; i < CHAT.length; i++) {
          setTyping(true); await wait(950); if (stop) return;
          setTyping(false); setN(i + 1); await wait(1150);
        }
        await wait(3600);
      }
    })();
    return () => { stop = true; timers.forEach(clearTimeout); };
  }, []);
  const next = CHAT[n];
  return (
    <>
    {!intro && <NxGem className="corner" />}
    <aside className={`nx-stage ${intro ? "intro" : ""}`} aria-hidden>
      <div className="nx-orb a" /><div className="nx-orb b" />
      <NxGem className="big" />
      <div className="nx-phone-in">
        <div className="nx-phone">
          <div className="nx-screen">
            <div className="nx-chat-head">
              <span className="nx-ava">А</span>
              <div><b>Алина</b><small>в сети</small></div>
              <Lock size={15} className="nx-chat-lock" />
            </div>
            <div className="nx-chat-body">
              {CHAT.slice(0, n).map((m, i) => <div key={i} className={`nx-msg ${m.me ? "me" : ""}`}>{m.t}</div>)}
              {typing && next && <div className={`nx-msg nx-typing ${next.me ? "me" : ""}`}><i /><i /><i /></div>}
            </div>
            <div className="nx-chat-input"><span>Сообщение</span><i /></div>
          </div>
        </div>
        <div className="nx-chip-f c1"><ShieldCheck size={16} /> Двухфакторный вход</div>
        <div className="nx-chip-f c2"><Bell size={16} /> Уведомление о входе</div>
        <div className="nx-chip-f c3"><Lock size={16} /> Шифрование сессии</div>
      </div>
      {!intro && <p className="nx-stage-cap"><b>MiliGram</b> — общайся спокойно.<br />Твой вход под защитой.</p>}
    </aside>
    </>
  );
}

/** Приветствие: слева текст и кнопки, справа (на телефоне — сверху) анимированный телефон. */
export function IntroScreen({ onCreate, onLogin }: { onCreate: () => void; onLogin: () => void }) {
  return (
    <div className="nx-split">
      <div className="nx-col">
        <div className="nx-step">
          <p className="nx-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/miligram/icon-512.png" alt="" />MiliGram
          </p>
          <h1 className="nx-h1 nx-big">Переписка, в которой тебе спокойно</h1>
          <p className="nx-p">Чаты, группы и каналы с защитой входа: двухфакторная проверка и уведомление о каждом входе в аккаунт.</p>
          <div className="nx-foot">
            <button type="button" className="nx-btn nx-btn-primary" onClick={onCreate}>Создать аккаунт</button>
            <button type="button" className="nx-btn nx-btn-ghost-solid" onClick={onLogin}>У меня уже есть аккаунт</button>
            <LegalLinks />
          </div>
        </div>
      </div>
      <NxStage intro />
    </div>
  );
}

/** Объёмная стеклянная «пузырь-чат» фигура: слои с глубиной, медленно поворачивается, рядом летают глянцевые шары. Только CSS, без библиотек. */
export function NxGem({ className = "" }: { className?: string }) {
  const N = 14;
  return (
    <div className={`nx-gem ${className}`} aria-hidden>
      <div className="nx-gem-rot">
        {Array.from({ length: N }).map((_, i) => (
          <i key={i} className={i === N - 1 ? "front" : ""} style={{ transform: `translateZ(${(i - N / 2) * 4}px)`, borderColor: `hsl(${252 - i * 4} 88% ${34 + i * 2.6}%)` }} />
        ))}
      </div>
      <span className="nx-ball b1" /><span className="nx-ball b2" /><span className="nx-ball b3" />
    </div>
  );
}
