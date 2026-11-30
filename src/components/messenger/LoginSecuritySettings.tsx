"use client";

import { useState } from "react";
import { Check, ChevronRight, Loader2, ShieldCheck } from "lucide-react";
import { useToast } from "@/lib/toastContext";
import { mApi, MApiError } from "./api";
import { IconBox, Sheet } from "./ui";

type Via = "auto" | "bot" | "email" | "both" | "off";
interface Info { via: Via; bot: boolean; email: string | null; effective: { bot: boolean; email: string | null } }

const NAMES: Record<Via, string> = { auto: "Авто", bot: "Telegram-бот", email: "Почта", both: "Бот и почта", off: "Выключено" };

/** «Код при входе»: куда присылать код, когда кто-то входит в аккаунт с нового устройства. */
export function LoginSecuritySettings() {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState<Via | null>(null);

  const load = () => mApi<Info>("login-security").then(setInfo).catch(() => toast("error", "Не удалось загрузить настройки"));

  const options: { v: Via; desc: string; ok: boolean }[] = [
    { v: "auto", desc: "В Telegram-бота, а если он не привязан — на почту", ok: true },
    { v: "bot", desc: info?.bot ? "Код придёт в бота и в чат «MiliGram Push» на ваших устройствах" : "Сначала привяжите бота в «Вход и пароль»", ok: !!info?.bot },
    { v: "email", desc: info?.email ? `Код придёт на ${info.email}` : "Сначала добавьте почту и пароль в «Вход и пароль»", ok: !!info?.email },
    { v: "both", desc: info?.bot && info?.email ? "Код придёт сразу и в бота, и на почту" : "Нужны и привязанный бот, и почта", ok: !!info?.bot && !!info?.email },
    { v: "off", desc: "Вход с нового устройства без кода — не рекомендуем", ok: true },
  ];

  const pick = async (v: Via) => {
    if (busy || info?.via === v) return;
    if (v === "off" && !window.confirm("Без кода любой, кто узнает ваш пароль, сможет войти в аккаунт. Выключить?")) return;
    setBusy(v);
    try {
      setInfo(await mApi<Info>("login-security", { via: v }));
      toast("success", v === "off" ? "Код при входе выключен" : "Сохранено");
    } catch (e) {
      toast("error", e instanceof MApiError ? e.message : "Не удалось сохранить");
    } finally { setBusy(null); }
  };

  return (
    <>
      <button onClick={() => { setOpen(true); load(); }} className="w-full flex items-center gap-3.5 px-4 py-3 text-left active:bg-white/5">
        <IconBox color="#34c759"><ShieldCheck size={17} /></IconBox>
        <span className="flex-1 text-[16px]">Код при входе</span>
        {info && <span className="mx-muted text-[15px]">{NAMES[info.via]}</span>}
        <ChevronRight size={18} className="mx-muted" />
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} title="Код при входе">
        <div className="px-4 pb-8 space-y-3">
          <p className="mx-muted text-[14px] px-1">Когда кто-то входит в ваш аккаунт с нового устройства, мы просим ввести код. Выберите, куда его присылать.</p>
          {!info ? <div className="flex justify-center py-6"><Loader2 className="animate-spin" /></div> : (
            <div className="mx-card overflow-hidden">
              {options.map((o) => (
                <button key={o.v} onClick={() => o.ok && pick(o.v)} disabled={!o.ok} className="w-full flex items-center gap-3 px-4 py-3 text-left disabled:opacity-50" style={{ borderBottom: "1px solid var(--mx-line)" }}>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[16px] font-medium" style={o.v === "off" ? { color: "var(--mx-danger)" } : undefined}>{NAMES[o.v]}</span>
                    <span className="block mx-muted text-[13px]">{o.desc}</span>
                  </span>
                  {busy === o.v ? <Loader2 size={18} className="animate-spin" /> : info.via === o.v ? <Check size={20} style={{ color: "var(--mx-accent)" }} /> : null}
                </button>
              ))}
            </div>
          )}
          {info && info.via !== "off" && !info.effective.bot && !info.effective.email && (
            <p className="text-[13px] px-1" style={{ color: "var(--mx-danger)" }}>Сейчас код некуда отправить — привяжите бота или добавьте почту, иначе защита не сработает.</p>
          )}
          <p className="mx-muted text-[13px] px-1">Тот же код понадобится, чтобы удалить аккаунт.</p>
        </div>
      </Sheet>
    </>
  );
}
