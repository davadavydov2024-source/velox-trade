"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlarmClock, ArrowLeft, AtSign, ChevronDown, Download, Folder, Lock, MessageCircle, Mic, RotateCw, Search, ShieldCheck, Smartphone, UserPlus } from "lucide-react";
import { NxBg } from "./NotifyParts";
import { isIos } from "@/lib/platform";

type Plat = "android" | "ios" | "windows" | "other";
interface Release { version: string; windows?: { url: string; sizeMb: number }; android?: { url: string; sizeMb: number } }
interface Step { t: string; d?: string; dl?: "apk" | "exe" }

const TABS: { id: Plat; label: string }[] = [
  { id: "android", label: "Android" },
  { id: "ios", label: "iPhone" },
  { id: "windows", label: "Windows" },
  { id: "other", label: "Другое" },
];

const STEPS: Record<Plat, { intro: string; steps: Step[]; alt?: string }> = {
  android: {
    intro: "Самый удобный способ — установочный файл (.apk). Он ставится как обычное приложение: своя иконка, весь экран и уведомления.",
    steps: [
      { t: "Скачай файл MiliGram", d: "Скачивай только с этой страницы — файлы из других мест могут быть подменены.", dl: "apk" },
      { t: "Открой скачанный файл", d: "Он появится в шторке уведомлений или в папке «Загрузки»." },
      { t: "Разреши установку из этого источника", d: "Android спросит об этом, потому что приложение стоит не из Google Play. Это обычное требование — разреши для своего браузера." },
      { t: "Нажми «Установить», затем «Открыть»" },
      { t: "Создай аккаунт или войди", d: "Разреши уведомления, когда приложение предложит — так не пропустишь сообщения." },
    ],
    alt: "Без файла: открой MiliGram в Chrome → меню ⋮ → «Установить приложение» (или «Добавить на главный экран»).",
  },
  ios: {
    intro: "На iPhone MiliGram ставится на экран «Домой» из Safari. Нужен iOS 16.4 или новее. Из Chrome и других браузеров это не работает.",
    steps: [
      { t: "Открой MiliGram в Safari", d: "Именно в Safari, не во встроенном браузере другого приложения." },
      { t: "Нажми «Поделиться»", d: "Значок — квадрат со стрелкой вверх, внизу экрана." },
      { t: "Выбери «На экран „Домой“» и нажми «Добавить»" },
      { t: "Запусти MiliGram с главного экрана", d: "Именно оттуда, а не из браузера — только так на iPhone работают уведомления." },
      { t: "Войди и включи уведомления", d: "Настройки → «Уведомления и звуки»." },
    ],
  },
  windows: {
    intro: "Для компьютера есть установщик (.exe): отдельное окно, иконка на рабочем столе и в меню «Пуск».",
    steps: [
      { t: "Скачай установщик MiliGram", dl: "exe" },
      { t: "Запусти скачанный файл", d: "Если Windows показывает предупреждение SmartScreen, убедись, что файл скачан с этой страницы, и только тогда выбери «Подробнее» → «Выполнить в любом случае»." },
      { t: "Дождись установки и открой MiliGram", d: "Ярлык появится на рабочем столе и в меню «Пуск»." },
      { t: "Создай аккаунт или войди" },
    ],
    alt: "Без установщика: в Chrome или Edge открой MiliGram и нажми значок установки в адресной строке (монитор со стрелкой) → «Установить».",
  },
  other: {
    intro: "На Mac, Linux и других системах MiliGram работает прямо в браузере, а в Chrome и Edge его можно поставить как приложение.",
    steps: [
      { t: "Открой MiliGram в браузере", d: "Подойдут актуальные Chrome, Edge, Safari и Firefox." },
      { t: "По желанию установи как приложение", d: "Chrome и Edge: значок установки в адресной строке → «Установить». Safari на Mac: «Файл» → «Добавить в Dock»." },
      { t: "Создай аккаунт или войди", d: "Разреши уведомления в браузере, если хочешь получать сообщения, когда вкладка закрыта." },
    ],
  },
};

const GUIDE: { icon: React.ReactNode; title: string; items: string[] }[] = [
  {
    icon: <UserPlus size={19} />, title: "Регистрация и вход",
    items: [
      "Регистрация — пять коротких шагов: имя, @username, почта, код из письма и пароль.",
      "@username — твой уникальный адрес: по нему тебя находят и пишут. Его можно сменить в профиле.",
      "Вход на новом устройстве подтверждается кодом — так чужой не зайдёт в аккаунт с одним только паролем.",
    ],
  },
  {
    icon: <Search size={19} />, title: "Найти человека и написать",
    items: [
      "Нажми кнопку нового сообщения вверху списка чатов и выбери «Личное сообщение».",
      "Введи @username человека — он появится в результатах. Открой чат и пиши.",
      "Группы и каналы создаются там же. Ссылкой-приглашением можно позвать в группу кого угодно.",
    ],
  },
  {
    icon: <MessageCircle size={19} />, title: "Сообщения: ответ, реакции, правка",
    items: [
      "Нажми на сообщение (или удержи) — откроется меню: ответить, переслать, закрепить, изменить, удалить.",
      "Быстрые реакции — в верхней строке этого же меню.",
      "Фото и файлы — кнопка скрепки слева от поля ввода. Стикеры и эмодзи — значок смайла в поле.",
    ],
  },
  {
    icon: <Mic size={19} />, title: "Голосовые и видеокружки",
    items: [
      "Удерживай кнопку микрофона — идёт запись, отпусти — отправится. Свайп вверх фиксирует запись, свайп влево отменяет.",
      "Короткое нажатие на микрофон переключает режим: голосовое ⇄ видеокружок.",
    ],
  },
  {
    icon: <AlarmClock size={19} />, title: "Отложенная отправка",
    items: [
      "Напиши сообщение, затем нажми и удержи кнопку отправки (на компьютере — правая кнопка мыши) и выбери «Отправить позже».",
      "Выбери готовое время (через час, вечером, завтра утром) или укажи своё.",
      "Над полем ввода появится плашка «Запланировано». В ней можно отправить сообщение сразу или отменить.",
      "Сообщение уйдёт само, даже если приложение закрыто. В секретных чатах отложенная отправка недоступна.",
    ],
  },
  {
    icon: <RotateCw size={19} />, title: "Если сообщение не отправилось",
    items: [
      "При обрыве связи MiliGram сам пробует отправить ещё раз и повторяет, когда интернет вернётся. Дублей не будет.",
      "Если всё равно не вышло, под сообщением появится «Не отправлено» с кнопками «Повторить» и «Удалить». Это работает и для фото, файлов и голосовых.",
    ],
  },
  {
    icon: <Folder size={19} />, title: "Папки и порядок в чатах",
    items: [
      "Папки — вкладки над списком чатов. Создаются в «Настройки → Папки чатов».",
      "Свайп по чату открывает быстрые действия: закрепить, без звука, архив.",
    ],
  },
  {
    icon: <ShieldCheck size={19} />, title: "Безопасность",
    items: [
      "Секретный чат: «Новое сообщение» → «Секретный чат (сквозное шифрование)». Ключ создаётся на твоём устройстве, на сервер уходит только публичная часть.",
      "«Настройки → Устройства» показывает все входы. Чужой сеанс можно завершить одной кнопкой.",
      "Никому не сообщай код входа — он нужен только тебе, чтобы войти.",
    ],
  },
];

export function InstallGuide() {
  const [plat, setPlat] = useState<Plat>("other");
  const [rel, setRel] = useState<Release | null>(null);
  const [relLoaded, setRelLoaded] = useState(false);

  useEffect(() => {
    const ua = navigator.userAgent;
    setPlat(/Android/i.test(ua) ? "android" : isIos() ? "ios" : /Windows/i.test(ua) ? "windows" : "other");
    fetch("/api/messenger/app-release").then((r) => r.json()).then((d) => setRel(d.release ?? null)).catch(() => {}).finally(() => setRelLoaded(true));
  }, []);

  const cur = STEPS[plat];
  const file = (k: "apk" | "exe") => (k === "apk" ? rel?.android : rel?.windows);

  return (
    <div className="sl-auth nx-auth">
      <NxBg />
      <div className="nx-col nx-legal nx-wide">
        <div className="nx-top">
          <Link href="/m" className="nx-back" aria-label="Назад"><ArrowLeft size={18} /></Link>
          <span className="nx-brand-sm">MiliGram</span>
        </div>
        <h1 className="nx-h1">Установка и первые шаги</h1>
        <p className="nx-p">Поставь MiliGram за пару минут и узнай главное: как писать, планировать сообщения и защищать аккаунт.</p>

        <div className="ig-tabs" role="tablist" aria-label="Платформа">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={plat === t.id} data-on={plat === t.id || undefined} onClick={() => setPlat(t.id)}>{t.label}</button>
          ))}
        </div>

        <p className="nx-p" style={{ marginTop: 14 }}>{cur.intro}</p>

        <ol className="ig-steps">
          {cur.steps.map((s, i) => {
            const f = s.dl ? file(s.dl) : undefined;
            return (
              <li key={s.t}>
                <b>{i + 1}</b>
                <div>
                  <p className="ig-t">{s.t}</p>
                  {s.d && <p className="ig-d">{s.d}</p>}
                  {s.dl && f && (
                    <a href={f.url} className="nx-btn nx-btn-primary ig-dl"><Download size={18} />{s.dl === "apk" ? "Скачать для Android" : "Скачать для Windows"}<small>{f.sizeMb} МБ</small></a>
                  )}
                  {s.dl && !f && relLoaded && (
                    <p className="ig-d ig-warn">Файл пока не опубликован. Установи MiliGram как приложение из браузера — способ ниже.</p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        {cur.alt && <div className="ig-alt"><Smartphone size={17} /><span>{cur.alt}</span></div>}

        <h2 className="ig-h2">Как пользоваться</h2>
        <div className="ig-acc">
          {GUIDE.map((g) => (
            <details key={g.title}>
              <summary>
                <span className="ig-ico">{g.icon}</span>
                <span>{g.title}</span>
                <ChevronDown size={18} className="ig-chev" />
              </summary>
              <ul>{g.items.map((it) => <li key={it}>{it}</li>)}</ul>
            </details>
          ))}
        </div>

        <div className="ig-foot">
          <Link href="/m" className="nx-btn nx-btn-primary">Открыть MiliGram</Link>
          <p className="nx-hint"><Lock size={13} style={{ display: "inline", verticalAlign: "-2px" }} /> Вопросы по входу и аккаунту — в чате поддержки внутри приложения.</p>
        </div>
      </div>
    </div>
  );
}
