"use client";

import { ReactNode, useEffect, useState } from "react";
import Link from "next/link";
import { Cookie } from "lucide-react";
import "./cookie-consent.css";

/**
 * Баннер согласия на cookie. Выбор хранится в localStorage («cookie-consent») и в cookie «cookie_consent»
 * (180 дней), чтобы его мог прочитать и сервер. Сейчас на сайте нет рекламы и аналитики, поэтому категорий две:
 * необязательных («настройки интерфейса») — одна. Если когда-нибудь добавишь аналитику, проверяй
 * hasCookieConsent("preferences") / новую категорию ПЕРЕД её запуском.
 */
const KEY = "cookie-consent";
const EVENT = "cookie-settings-open";
const MAX_AGE = 60 * 60 * 24 * 180;

export interface CookieConsentValue { v: 1; preferences: boolean; at: number }

export function getCookieConsent(): CookieConsentValue | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    return p && p.v === 1 ? (p as CookieConsentValue) : null;
  } catch {
    return null;
  }
}

/** Разрешил ли пользователь необязательные cookie/хранилище (настройки интерфейса). Необходимые разрешены всегда. */
export function hasCookieConsent(kind: "preferences"): boolean {
  return getCookieConsent()?.[kind] === true;
}

function save(preferences: boolean) {
  const value: CookieConsentValue = { v: 1, preferences, at: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(value)); } catch {}
  try {
    document.cookie = `cookie_consent=${preferences ? "all" : "necessary"}; max-age=${MAX_AGE}; path=/; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
  } catch {}
  window.dispatchEvent(new CustomEvent("cookie-consent-changed", { detail: value }));
}

/** Кнопка «Настройки cookie» — снова открывает баннер. */
export function CookieSettingsButton({ children, className }: { children: ReactNode; className?: string }) {
  return <button type="button" className={className} onClick={() => window.dispatchEvent(new Event(EVENT))}>{children}</button>;
}

export function CookieConsent() {
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const [prefs, setPrefs] = useState(true);

  useEffect(() => {
    const existing = getCookieConsent();
    if (existing) setPrefs(existing.preferences);
    const reopen = () => { setDetails(true); setOpen(true); };
    window.addEventListener(EVENT, reopen);
    const t = existing ? null : setTimeout(() => setOpen(true), 700);
    return () => { if (t) clearTimeout(t); window.removeEventListener(EVENT, reopen); };
  }, []);

  if (!open) return null;
  const close = (preferences: boolean) => { save(preferences); setPrefs(preferences); setOpen(false); setDetails(false); };

  return (
    <div className="ck-wrap" role="dialog" aria-modal="false" aria-label="Использование cookie">
      <div className="ck-card">
        <div className="ck-head">
          <span className="ck-ico"><Cookie size={18} /></span>
          <p className="ck-title">Мы используем cookie</p>
        </div>
        <p className="ck-text">
          Необходимые — чтобы работали вход и безопасность. Настройки интерфейса — чтобы запомнить тему и шрифт. Рекламы и аналитики нет.{" "}
          <Link href="/m/legal/cookies" className="ck-link">Подробнее</Link>
        </p>

        {details && (
          <div className="ck-list">
            <label className="ck-row ck-locked">
              <span><b>Необходимые</b><small>Сеанс входа, защита, идентификатор устройства. Всегда включены.</small></span>
              <input type="checkbox" checked readOnly disabled />
            </label>
            <label className="ck-row">
              <span><b>Настройки интерфейса</b><small>Тема, размер текста, шрифт, закрытые подсказки.</small></span>
              <input type="checkbox" checked={prefs} onChange={(e) => setPrefs(e.target.checked)} />
            </label>
          </div>
        )}

        <div className="ck-actions">
          {details ? (
            <button type="button" className="ck-btn ck-primary" onClick={() => close(prefs)}>Сохранить выбор</button>
          ) : (
            <>
              <button type="button" className="ck-btn ck-primary" onClick={() => close(true)}>Принять все</button>
              <button type="button" className="ck-btn" onClick={() => close(false)}>Только необходимые</button>
              <button type="button" className="ck-btn ck-text-btn" onClick={() => setDetails(true)}>Настроить</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
