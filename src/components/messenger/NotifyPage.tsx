"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { useToast } from "@/lib/toastContext";
import { mApi, MApiError } from "./api";
import { NotifyChip, PageHeader, Section, Spinner } from "./ui";

interface State {
  enabled: boolean;
  myId: string;
  links: { notifyId: string; chatId: string; name: string; since: number }[];
  requests: { requestId: string; notifyId: string }[];
  outgoing: { requestId: string; notifyId: string }[];
}

/** Настройки → Notify: свой ID, заявки, подтверждённые диалоги. Чаты с людьми из Notify помечены цветной обводкой аватарки и меткой Notify. */
export function NotifyPage({ onBack, onOpenChat }: { onBack: () => void; onOpenChat?: (chatId: string) => void }) {
  const { toast } = useToast();
  const [s, setS] = useState<State | null>(null);
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => mApi<State>("notify").then(setS).catch(() => toast("error", "Не удалось загрузить данные Notify")), [toast]);
  useEffect(() => {
    load();
    const t = setInterval(load, 15000); // заявки и подтверждения приходят в фоне — обновляем страницу
    return () => clearInterval(t);
  }, [load]);

  const act = async (body: Record<string, string>, ok: string) => {
    setBusy(true);
    try {
      const r = await mApi<{ result?: string; chatId?: string }>("notify", body);
      toast("success", r.result === "linked" ? "Связь подтверждена" : ok);
      setId("");
      await load();
      if (body.action === "accept" && r.chatId) onOpenChat?.(r.chatId);
    } catch (e) {
      toast("error", e instanceof MApiError ? e.message : "Не удалось выполнить действие");
    } finally {
      setBusy(false);
    }
  };

  const copy = (t: string) => { try { navigator.clipboard.writeText(t); toast("success", "Скопировано"); } catch { toast("info", t); } };

  return (
    <>
      <PageHeader title="Notify" onBack={onBack} />
      <div className="mx-scroll flex-1 pb-24 pt-3">
        {!s ? <div className="flex justify-center py-10"><Spinner /></div> : !s.enabled ? (
          <p className="mx-muted text-[14px] px-8">Связь с Notify на сервере ещё не настроена.</p>
        ) : (
          <>
            <p className="mx-muted text-[13.5px] px-8 mb-4">Здесь можно переписываться с людьми из Notify прямо в miligram. Диалог открывается, только когда подтвердили оба. Отключить его можно в любой момент.</p>

            <Section title="Если тебя добавляет человек из Notify" footer="Нажми на ID, чтобы скопировать, и отправь его человеку. В Notify он откроет Настройки → miligram и вставит твой ID. Его заявка появится здесь, останется нажать «Принять».">
              <button onClick={() => copy(s.myId)} className="w-full flex items-center gap-2 px-4 py-3 text-left">
                <span className="flex-1 min-w-0 break-all text-[14px] font-mono">{s.myId}</span>
                <Copy size={17} className="mx-muted shrink-0" />
              </button>
            </Section>

            <Section title="Если ты добавляешь человека из Notify" footer="Попроси у человека его ID: в Notify это Настройки → miligram → скопировать ID. Вставь его сюда и нажми «Отправить». Когда человек примет заявку у себя, диалог появится в чатах.">
              <div className="flex items-center gap-2 px-4">
                <input className="bg-transparent outline-none flex-1 min-w-0 py-3.5 text-[17px]" value={id} inputMode="numeric" placeholder="ID человека из Notify" maxLength={20}
                  onChange={(e) => setId(e.target.value.replace(/\D/g, ""))} />
                <button className="mx-btn-ghost px-3 py-1.5 disabled:opacity-40" disabled={busy || !id} onClick={() => act({ action: "request", notifyId: id }, "Заявка отправлена")}>{busy ? <Spinner size={16} /> : "Отправить"}</button>
              </div>
            </Section>

            {s.requests.length > 0 && (
              <Section title="Входящие заявки">
                {s.requests.map((r) => (
                  <div key={r.requestId} className="flex items-center gap-2 px-4 py-3">
                    <span className="flex-1 min-w-0 text-[15px] truncate">Notify · ID {r.notifyId}</span>
                    <button className="mx-btn-ghost px-3 py-1.5" disabled={busy} onClick={() => act({ action: "accept", requestId: r.requestId }, "Связь подтверждена")}>Принять</button>
                    <button className="px-2 py-1.5 mx-muted" disabled={busy} onClick={() => act({ action: "decline", requestId: r.requestId }, "Заявка отклонена")}>Отклонить</button>
                  </div>
                ))}
              </Section>
            )}

            {s.outgoing.length > 0 && (
              <Section title="Ждём ответа" footer="Заявка действует сутки.">
                {s.outgoing.map((r) => <div key={r.requestId} className="px-4 py-3 text-[15px] mx-muted">Notify · ID {r.notifyId}</div>)}
              </Section>
            )}

            {s.links.length > 0 && (
              <Section title="Подключённые">
                {s.links.map((l) => (
                  <div key={l.notifyId} className="flex items-center gap-2 px-4 py-3">
                    <button className="flex-1 min-w-0 text-left flex items-center gap-2" onClick={() => onOpenChat?.(l.chatId)}>
                      <span className="truncate text-[16px]">{l.name}</span><NotifyChip />
                    </button>
                    <button className="px-2 py-1.5" style={{ color: "var(--mx-danger)" }} disabled={busy} onClick={() => { if (confirm(`Отключить ${l.name}? Переписка перестанет синхронизироваться.`)) act({ action: "revoke", notifyId: l.notifyId }, "Связь отключена"); }}>Отключить</button>
                  </div>
                ))}
              </Section>
            )}
          </>
        )}
      </div>
    </>
  );
}
