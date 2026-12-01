"use client";

import { ReactNode, useEffect, useMemo, useState } from "react";
import { generateM3Theme } from "m3you";
import "m3you/styles.css";
import { useViewportHeight } from "./hooks";
import { FONT_CHOICES, useMxPrefs, gradientPair } from "./prefs";
import "./messenger.css";
import "./workspace.css";
import "./chat-polish.css";
import "./design-m3.css";
import "./chat-notify.css";
import "./liquid-tg.css";
import { applyIcon, getSavedIcon, listenInstall } from "./appIconPref";

/** Единственный «правильный» адрес мессенджера. APK/PWA, собранные на другой домен, перебрасываются сюда. */
const CANONICAL_HOST = "mili-gram.vercel.app";

/** Корень мессенджера: на весь экран поверх сайта (Header и нижняя панель сайта скрыты), тема, акцент, размер текста. */
export function MxRoot({ children }: { children: ReactNode }) {
  useViewportHeight();

  // APK/установленное приложение, собранное на старый домен, — уводим на mili-gram.vercel.app/m
  useEffect(() => {
    const h = window.location.hostname;
    if (h === CANONICAL_HOST || h === "localhost" || h === "127.0.0.1" || h.startsWith("192.168.")) return;
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone;
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (standalone || cap?.isNativePlatform?.() || /; wv\)/.test(navigator.userAgent)) {
      window.location.replace(`https://${CANONICAL_HOST}/m`);
    }
  }, []);

  // выбранная пользователем иконка + перехват события «Установить приложение»
  useEffect(() => {
    listenInstall();
    const saved = getSavedIcon();
    if (saved) applyIcon(saved, false);
  }, []);
  const theme = useMxPrefs((s) => s.theme);
  const accent = useMxPrefs((s) => s.accent);
  const accent2 = useMxPrefs((s) => s.accent2);
  const aurora = useMxPrefs((s) => s.aurora);
  const textSize = useMxPrefs((s) => s.textSize);
  const bubbleStyle = useMxPrefs((s) => s.bubbleStyle);
  const fontId = useMxPrefs((s) => s.font);
  const fontDef = FONT_CHOICES.find((f) => f.id === fontId);

  // веб-шрифт подгружаем только когда он выбран
  useEffect(() => {
    if (!fontDef?.google) return;
    const id = `mx-font-${fontDef.id}`;
    if (document.getElementById(id)) return;
    const l = document.createElement("link");
    l.id = id;
    l.rel = "stylesheet";
    l.href = `https://fonts.googleapis.com/css2?family=${fontDef.google}&subset=cyrillic&display=swap`;
    document.head.appendChild(l);
  }, [fontDef]);
  // шрифт Material You — Roboto (с кириллицей), грузим один раз
  useEffect(() => {
    if (document.getElementById("mx-font-roboto")) return;
    const l = document.createElement("link");
    l.id = "mx-font-roboto";
    l.rel = "stylesheet";
    l.href = "https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&display=swap";
    document.head.appendChild(l);
  }, []);
  const [systemDark, setSystemDark] = useState(true);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const h = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, []);

  const resolved = theme === "system" ? (systemDark ? "dark" : "light") : theme;

  // Material You: полная палитра M3 из одного «seed»-цвета (свой акцент или фиолетовый по умолчанию)
  const m3Tokens = useMemo(() => {
    const seed = accent && /^#[0-9a-f]{6}$/i.test(accent) ? accent : "#6750A4";
    try { return generateM3Theme(seed)[resolved === "dark" ? "dark" : "light"]; } catch { return {}; }
  }, [accent, resolved]);

  // цвет строки состояния iOS/Android под тему
  useEffect(() => {
    let meta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    const prev = meta.content;
    meta.content = m3Tokens["--md-sys-color-surface"] ?? (resolved === "dark" ? "#141218" : "#fef7ff");
    return () => {
      if (meta) meta.content = prev;
    };
  }, [resolved, accent, m3Tokens]);

  const style: Record<string, string> = { "--mx-font": `${textSize}px`, ...m3Tokens };
  const [lgA, lgB] = gradientPair(accent, accent2);
  style["--lg-a"] = lgA;
  style["--lg-b"] = lgB;
  if (fontDef?.css) style.fontFamily = fontDef.css;

  return (
    <div id="mx-root" className="mx mx-root" data-theme={mounted ? resolved : "dark"} data-design="tg" data-md="3" data-aurora={aurora ? "on" : "off"} data-bubble={bubbleStyle} data-accent={accent ? "custom" : undefined} style={style as React.CSSProperties}>
      {children}
    </div>
  );
}
