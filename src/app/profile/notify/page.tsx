"use client";

import { useCallback, useEffect, useState } from "react";
import { Link2, Copy } from "lucide-react";
import { authedFetch } from "@/lib/authedFetch";
import { useToast } from "@/lib/toastContext";

type State = { enabled: boolean; myId: string; links: { notifyId: string; chatId: string; name: string }[]; requests: { requestId: string; notifyId: string }[]; outgoing: { requestId: string; notifyId: string }[] };

export default function NotifyLinkPage() {
  const { toast } = useToast();
  const [s, setS] = useState<State | null>(null);
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => authedFetch("/api/messenger/notify").then((r) => r.json()).then(setS).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);

  async function act(body: Record<string, string>, ok: string) {
    setBusy(true);
    try {
      const res = await authedFetch("/api/messenger/notify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast("success", data.result === "linked" ? "Связь подтверждена" : ok);
      setId("");
      await load();
    } catch (e: any) { toast("error", e?.message || "Не удалось"); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4 max-w-lg">
      <h1 className="text-xl font-bold flex items-center gap-2"><Link2 size={20} className="text-accent" /> Notify</h1>
      <p className="text-sm text-white/40">Личная переписка с пользователями Notify. Данные диалога передаются только после взаимного подтверждения; отключить связь можно в любой момент.</p>
      {s && !s.enabled && <div className="card p-4 text-sm text-yellow-300">Связь с Notify на сервере ещё не настроена.</div>}
      {s?.enabled && (
        <>
          <div className="card p-4 space-y-2">
            <div className="text-xs text-white/40">Твой ID для Notify</div>
            <div className="flex items-center gap-2"><span className="font-mono text-sm break-all">{s.myId}</span>
              <button onClick={() => { navigator.clipboard?.writeText(s.myId); toast("success", "Скопировано"); }} className="text-white/50 hover:text-white"><Copy size={16} /></button></div>
          </div>
          <div className="card p-4 space-y-2">
            <div className="text-xs text-white/40">Добавить контакт по ID Notify</div>
            <div className="flex gap-2">
              <input value={id} onChange={(e) => setId(e.target.value.replace(/\D/g, ""))} placeholder="42" className="input flex-1" inputMode="numeric" />
              <button disabled={busy || !id} onClick={() => act({ action: "request", notifyId: id }, "Заявка отправлена")} className="btn-primary px-4 text-sm disabled:opacity-40">Отправить заявку</button>
            </div>
          </div>
          {s.requests.map((r) => (
            <div key={r.requestId} className="card p-4 flex items-center justify-between gap-2 text-sm">
              <span>Заявка от Notify · ID {r.notifyId}</span>
              <span className="flex gap-2">
                <button disabled={busy} onClick={() => act({ action: "accept", requestId: r.requestId }, "Связь подтверждена")} className="btn-primary px-3 py-1.5">Принять</button>
                <button disabled={busy} onClick={() => act({ action: "decline", requestId: r.requestId }, "Заявка отклонена")} className="px-3 py-1.5 text-white/60">Отклонить</button>
              </span>
            </div>
          ))}
          {s.outgoing.map((r) => <div key={r.requestId} className="card p-4 text-sm text-white/50">Ждём подтверждения от Notify · ID {r.notifyId}</div>)}
          {s.links.map((l) => (
            <div key={l.notifyId} className="card p-4 flex items-center justify-between gap-2 text-sm">
              <span>{l.name} · ID {l.notifyId}</span>
              <span className="flex gap-3">
                <a href={`/m/app?chat=${l.chatId}`} className="text-accent">Открыть диалог</a>
                <button disabled={busy} onClick={() => act({ action: "revoke", notifyId: l.notifyId }, "Связь отключена")} className="text-red-300">Отключить</button>
              </span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
