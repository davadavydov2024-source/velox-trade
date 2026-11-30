"use client";

import { useState } from "react";
import { EmailAuthProvider, reauthenticateWithCredential, signOut } from "firebase/auth";
import { ChevronRight, Loader2, Trash2 } from "lucide-react";
import { auth } from "@/lib/firebase";
import { useAuth } from "@/lib/authContext";
import { useToast } from "@/lib/toastContext";
import { mApi, MApiError } from "./api";
import { IconBox, Sheet } from "./ui";

const isServiceEmail = (e?: string | null) => !e || e.endsWith("@telegram.local");

/** «Удалить аккаунт» в настройках: подтверждение словом УДАЛИТЬ (и паролем, если вход по почте). */
export function DeleteAccount() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<{ bot: boolean; email: string | null } | null>(null);
  const needPw = !isServiceEmail(user?.email);

  async function run() {
    setError("");
    if (word.trim().toUpperCase() !== "УДАЛИТЬ") return setError("Напиши слово УДАЛИТЬ");
    if (needPw && !pw) return setError("Введи пароль от аккаунта");
    if (needCode && code.replace(/\D/g, "").length !== 6) return setError("Введи 6-значный код");
    setBusy(true);
    try {
      if (needPw) {
        const u = auth.currentUser;
        if (!u?.email) throw new Error("no-email");
        await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, pw));
      }
      const res = await mApi<{ needCode?: boolean; sentTo?: { bot: boolean; email: string | null } }>("delete-account", { confirm: "УДАЛИТЬ", ...(needCode ? { code: code.replace(/\D/g, "") } : {}) });
      if (res?.needCode) { setNeedCode(true); setSentTo(res.sentTo ?? null); setCode(""); setBusy(false); return; }
      toast("success", "Аккаунт удалён");
      await signOut(auth).catch(() => {});
      window.location.href = "/m";
    } catch (err: any) {
      const code = err?.code as string | undefined;
      setError(
        err instanceof MApiError ? err.message
        : code === "auth/wrong-password" || code === "auth/invalid-credential" ? "Пароль неверный"
        : code === "auth/too-many-requests" ? "Слишком много попыток, подожди немного"
        : "Не удалось удалить аккаунт"
      );
      setBusy(false);
    }
  }

  return (
    <>
      <button onClick={() => { setOpen(true); setWord(""); setPw(""); setError(""); setNeedCode(false); setCode(""); }} className="w-full flex items-center gap-3.5 px-4 py-3 text-left active:bg-white/5">
        <IconBox color="#ff3b30"><Trash2 size={17} /></IconBox>
        <span className="flex-1 text-[16px]" style={{ color: "var(--mx-danger)" }}>Удалить аккаунт</span>
        <ChevronRight size={18} className="mx-muted" />
      </button>

      <Sheet open={open} onClose={() => !busy && setOpen(false)} title="Удаление аккаунта">
        <div className="px-4 pb-8 space-y-4">
          <div className="mx-card px-4 py-3 space-y-2 text-[14px]">
            <p className="font-semibold" style={{ color: "var(--mx-danger)" }}>Это действие нельзя отменить</p>
            <ul className="mx-muted list-disc pl-5 space-y-1">
              <li>Профиль, @username и привязка Telegram будут удалены, имя освободится.</li>
              <li>Ты выйдешь из всех групп и каналов.</li>
              <li>В личных переписках у собеседников сообщения останутся.</li>
              <li>Подарки, баланс 🪙 и Premium восстановить не получится.</li>
            </ul>
          </div>
          {needPw && (
            <div className="mx-card"><input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Пароль от аккаунта" className="w-full px-4 py-3 bg-transparent outline-none text-[16px]" /></div>
          )}
          <div className="mx-card"><input value={word} onChange={(e) => setWord(e.target.value)} placeholder="Напиши слово УДАЛИТЬ" autoCapitalize="characters" className="w-full px-4 py-3 bg-transparent outline-none text-[16px]" /></div>
          {needCode && (
            <div className="space-y-2">
              <p className="mx-muted text-[14px] px-1">Мы отправили код подтверждения {[sentTo?.bot ? "в Telegram-бота" : "", sentTo?.email ? `на почту ${sentTo.email}` : ""].filter(Boolean).join(" и ") || "вам"}. Введите его, чтобы удалить аккаунт.</p>
              <div className="mx-card"><input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="Код из 6 цифр" className="w-full px-4 py-3 bg-transparent outline-none text-[18px] tracking-[.3em] tabular-nums" /></div>
            </div>
          )}
          {error && <p className="text-[14px] px-1" style={{ color: "var(--mx-danger)" }}>{error}</p>}
          <button onClick={run} disabled={busy} className="mx-btn w-full flex items-center justify-center gap-2" style={{ background: "#ff3b30", color: "#fff" }}>
            {busy ? <Loader2 size={17} className="animate-spin" /> : <Trash2 size={17} />} Удалить навсегда
          </button>
          <button onClick={() => setOpen(false)} disabled={busy} className="block mx-auto text-[14px] mx-muted">Отмена</button>
        </div>
      </Sheet>
    </>
  );
}
