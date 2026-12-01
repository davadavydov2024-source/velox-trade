"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

export type MxTheme = "dark" | "light" | "system";

/** Шрифты мессенджера: системные работают сразу, остальные подгружаются с Google Fonts при выборе (все с кириллицей). */
export const FONT_CHOICES: { id: string; label: string; css: string; google?: string }[] = [
  { id: "", label: "По умолчанию", css: "" },
  { id: "system", label: "Системный", css: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif' },
  { id: "roboto", label: "Roboto", css: '"Roboto", sans-serif', google: "Roboto:wght@400;500;700" },
  { id: "inter", label: "Inter", css: '"Inter", sans-serif', google: "Inter:wght@400;500;700" },
  { id: "nunito", label: "Nunito", css: '"Nunito", sans-serif', google: "Nunito:wght@400;600;800" },
  { id: "montserrat", label: "Montserrat", css: '"Montserrat", sans-serif', google: "Montserrat:wght@400;500;700" },
  { id: "ptsans", label: "PT Sans", css: '"PT Sans", sans-serif', google: "PT+Sans:wght@400;700" },
  { id: "manrope", label: "Manrope", css: '"Manrope", sans-serif', google: "Manrope:wght@400;500;700" },
  { id: "rubik", label: "Rubik", css: '"Rubik", sans-serif', google: "Rubik:wght@400;500;700" },
  { id: "comfortaa", label: "Comfortaa", css: '"Comfortaa", sans-serif', google: "Comfortaa:wght@400;600;700" },
  { id: "lora", label: "Lora (с засечками)", css: '"Lora", Georgia, serif', google: "Lora:wght@400;500;700" },
  { id: "ptserif", label: "PT Serif", css: '"PT Serif", Georgia, serif', google: "PT+Serif:wght@400;700" },
  { id: "mono", label: "JetBrains Mono", css: '"JetBrains Mono", ui-monospace, monospace', google: "JetBrains+Mono:wght@400;500;700" },
  { id: "caveat", label: "Caveat (рукописный)", css: '"Caveat", cursive', google: "Caveat:wght@400;600;700" },
];

interface MxPrefs {
  theme: MxTheme;
  accent2: string; // второй цвет градиента (#rrggbb); пусто = считается из акцента
  aurora: boolean; // мягкое цветное сияние на фоне списка чатов и самих чатов
  accent: string; // пусто = акцент сайта (оранжевый Velox); любой цвет #rrggbb
  design: "m3" | "tg"; // стиль оформления: Material You или как в Telegram
  bg: string; // свой цвет фона (#rrggbb); пусто = как в выбранной теме
  textSize: number; // px, 13–19
  enterToSend: boolean;
  bubbleStyle: "round" | "classic" | "compact" | "outline" | "glass"; // форма пузырей сообщений
  font: string; // id шрифта из FONT_CHOICES
  profileTheme: "auto" | "dark" | "light"; // тема карточки профиля
  linkPreviews: boolean; // карточки-превью ссылок под сообщениями
  quickReplies: string[]; // быстрые ответы (шаблоны)
  wallpaper: string; // id обоев чата ("none" / пусто — без обоев)
  setTheme: (t: MxTheme) => void;
  setFont: (id: string) => void;
  setAccent: (a: string) => void;
  setAccent2: (a: string) => void;
  setAurora: (v: boolean) => void;
  /** цветовая тема целиком: два цвета градиента сразу */
  setThemePair: (a: string, b: string) => void;
  setBg: (c: string) => void;
  setDesign: (d: "m3" | "tg") => void;
  setTextSize: (n: number) => void;
  setEnterToSend: (v: boolean) => void;
  setProfileTheme: (v: "auto" | "dark" | "light") => void;
  setLinkPreviews: (v: boolean) => void;
  setQuickReplies: (l: string[]) => void;
  setWallpaper: (id: string) => void;
  setBubbleStyle: (b: "round" | "classic" | "compact" | "outline" | "glass") => void;
}

/** Готовые цветовые темы: градиент из двух цветов. Первый — основной акцент, второй — конец градиента. */
export const THEME_PRESETS: { id: string; name: string; a: string; b: string }[] = [
  { id: "aurora", name: "Аврора", a: "#8a6cff", b: "#29c4ff" },
  { id: "ocean", name: "Океан", a: "#3390ec", b: "#2de1d0" },
  { id: "sunset", name: "Закат", a: "#ff7a45", b: "#ff3d81" },
  { id: "mint", name: "Мята", a: "#2fd68f", b: "#2aa9ff" },
  { id: "rose", name: "Роза", a: "#ff4d8d", b: "#b56bff" },
  { id: "gold", name: "Золото", a: "#ffb020", b: "#ff6a3d" },
  { id: "graphite", name: "Графит", a: "#8c97b8", b: "#dfe6ff" },
];

const hexOk = (s: string) => /^#[0-9a-f]{6}$/i.test(s);
function hexToHsl(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, s, l];
}
function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const to = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}
/** Пара цветов градиента из настроек: нет второго цвета — берём соседний оттенок от акцента; нет акцента — «Аврора». */
export function gradientPair(accent: string, accent2: string): [string, string] {
  const a = hexOk(accent) ? accent : "#8a6cff";
  if (hexOk(accent2)) return [a, accent2];
  if (!hexOk(accent)) return [a, "#29c4ff"];
  const [h, s, l] = hexToHsl(a);
  return [a, hslToHex((h + 42) % 360, Math.max(0.55, s), Math.min(0.62, Math.max(0.5, l + 0.04)))];
}

export const ACCENT_CHOICES = ["", "#3390ec", "#34c759", "#af52de", "#ff2d55", "#00b8d9", "#ffcc00"];

export const useMxPrefs = create<MxPrefs>()(
  persist(
    (set) => ({
      theme: "dark",
      font: "",
      accent: "",
      accent2: "",
      aurora: true,
      bg: "",
      design: "m3",
      textSize: 15,
      enterToSend: true,
      profileTheme: "auto",
      linkPreviews: true,
      quickReplies: [],
      wallpaper: "none",
      bubbleStyle: "round",
      setTheme: (theme) => set({ theme }),
      setFont: (font) => set({ font }),
      setAccent: (accent) => set({ accent, accent2: "" }),
      setAccent2: (accent2) => set({ accent2 }),
      setAurora: (aurora) => set({ aurora }),
      setThemePair: (accent, accent2) => set({ accent, accent2 }),
      setBg: (bg) => set({ bg }),
      setDesign: (design) => set({ design }),
      setTextSize: (textSize) => set({ textSize }),
      setEnterToSend: (enterToSend) => set({ enterToSend }),
      setProfileTheme: (profileTheme) => set({ profileTheme }),
      setLinkPreviews: (linkPreviews) => set({ linkPreviews }),
      setQuickReplies: (quickReplies) => set({ quickReplies }),
      setWallpaper: (wallpaper) => set({ wallpaper }),
      setBubbleStyle: (bubbleStyle) => set({ bubbleStyle }),
    }),
    { name: "mx-prefs" }
  )
);
