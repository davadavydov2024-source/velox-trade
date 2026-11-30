"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlarmClock, Clock, Send, Trash2, X } from "lucide-react";
import { Sheet } from "./ui";
import { MApiError, mApi } from "@/lib/messenger/client";
import { useToast } from "@/lib/toastContext";

export interface ScheduledItem { id: string; chatId: string; text: string; sendAt: number; error?: string; failedAt?: number }

/** «15 дек, 20:00» / «сегодня, 20:00» / «завтра, 09:00» */
export function whenLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const day0 = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day0(d) - day0(now)) / 86400000);
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (diff === 0) return `сегодня, ${time}`;
  if (diff === 1) return `завтра, ${time}`;
  return `${d.toLocaleDateString("ru-RU", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) })}, ${time}`;
}

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (ts: number) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function atHour(dayOffset: number, hour: number): number {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}

export function ScheduleSheet({
  open, onClose, chatId, text, replyTo, silent, onScheduled, onChanged,
}: {
  open: boolean;
  onClose: () => void;
  chatId: string;
  /** текст из поля ввода; пусто — окно работает как список запланированного */
  text: string;
  replyTo?: string;
  silent?: boolean;
  /** сообщение запланировано — очистить поле ввода */
  onScheduled: () => void;
  /** список изменился (чтобы пересчитать плашку «Запланировано: N») */
  onChanged?: (pendingCount: number) => void;
}) {
  const { toast } = useToast();
  const [pending, setPending] = useState<ScheduledItem[]>([]);
  const [failed, setFailed] = useState<ScheduledItem[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await mApi<{ pending: ScheduledItem[]; failed: ScheduledItem[] }>("scheduled", { op: "list", chatId });
      setPending(r.pending); setFailed(r.failed);
      onChanged?.(r.pending.length);
    } catch { /* список не критичен */ }
  }, [chatId, onChanged]);

  useEffect(() => { if (open) { setPicked(null); setCustom(""); load(); } }, [open, load]);

  const presets = useMemo(() => {
    const now = Date.now();
    const list: { label: string; ts: number }[] = [{ label: "Через 1 час", ts: now + 3600_000 }];
    const evening = atHour(0, 20);
    if (evening > now + 20 * 60_000) list.push({ label: "Сегодня вечером", ts: evening });
    list.push({ label: "Завтра утром", ts: atHour(1, 9) }, { label: "Завтра вечером", ts: atHour(1, 20) });
    const d = new Date(); const toSat = (6 - d.getDay() + 7) % 7 || 7;
    list.push({ label: "В субботу утром", ts: atHour(toSat, 10) });
    return list;
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const when = picked ?? (custom ? new Date(custom).getTime() : null);
  const valid = !!when && Number.isFinite(when) && when > Date.now() + 15_000;
  const canCreate = text.trim().length > 0;

  const create = async () => {
    if (!valid || !canCreate || busy || when == null) return;
    setBusy(true);
    try {
      await mApi("scheduled", { op: "create", chatId, text: text.trim(), sendAt: when, ...(replyTo ? { replyTo } : {}), ...(silent ? { silent: true } : {}) });
      toast("success", `Отправим ${whenLabel(when)}`);
      onScheduled();
      await load();
      onClose();
    } catch (e) {
      toast("error", e instanceof MApiError ? e.message : "Не удалось запланировать");
    } finally { setBusy(false); }
  };

  const act = async (op: "cancel" | "now" | "dismiss", id: string) => {
    try {
      await mApi("scheduled", { op, id });
      if (op === "now") toast("success", "Отправлено");
      await load();
    } catch (e) {
      toast("error", e instanceof MApiError ? e.message : "Не удалось выполнить");
      load();
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Отложенная отправка">
      <div className="px-5 pb-5">
        {canCreate ? (
          <>
            <p className="text-[13px] mx-muted mb-1.5">Сообщение</p>
            <div className="mx-sch-preview">{text.trim().slice(0, 300)}</div>

            <p className="text-[13px] mx-muted mt-4 mb-2">Когда отправить</p>
            <div className="flex flex-wrap gap-2">
              {presets.map((p) => (
                <button key={p.label} type="button" className="mx-sch-chip" data-on={picked === p.ts || undefined} onClick={() => { setPicked(p.ts); setCustom(""); }}>
                  <b>{p.label}</b><span>{whenLabel(p.ts)}</span>
                </button>
              ))}
            </div>
            <label className="mx-sch-custom mt-3">
              <Clock size={18} />
              <span>Своё время</span>
              <input type="datetime-local" value={custom} min={toLocalInput(Date.now() + 60_000)} onChange={(e) => { setCustom(e.target.value); setPicked(null); }} />
            </label>
            <button type="button" disabled={!valid || busy} onClick={create} className="mx-sch-go mt-4">
              <AlarmClock size={19} />
              {valid && when ? `Отправить ${whenLabel(when)}` : "Выбери время"}
            </button>
            <p className="text-[12px] mx-muted mt-2 leading-snug">Сообщение уйдёт само, даже если приложение будет закрыто. В секретных чатах отложенная отправка недоступна — там сообщения шифруются на твоём устройстве.</p>
          </>
        ) : (
          <p className="text-[14px] mx-muted leading-snug">Чтобы запланировать сообщение, напиши его в поле ввода, затем нажми и удержи кнопку отправки и выбери «Отправить позже».</p>
        )}

        {pending.length > 0 && (
          <>
            <p className="text-[13px] mx-muted mt-5 mb-2">Запланировано в этом чате · {pending.length}</p>
            <div className="grid gap-2">
              {pending.map((m) => (
                <div key={m.id} className="mx-sch-row">
                  <div className="min-w-0 flex-1">
                    <p className="text-[14.5px] line-clamp-2 break-words">{m.text}</p>
                    <p className="text-[12.5px] mx-muted mt-0.5 flex items-center gap-1"><Clock size={12} /> {whenLabel(m.sendAt)}</p>
                  </div>
                  <button type="button" className="mx-sch-ico" onClick={() => act("now", m.id)} aria-label="Отправить сейчас" title="Отправить сейчас"><Send size={17} /></button>
                  <button type="button" className="mx-sch-ico danger" onClick={() => act("cancel", m.id)} aria-label="Отменить" title="Отменить"><Trash2 size={17} /></button>
                </div>
              ))}
            </div>
          </>
        )}

        {failed.length > 0 && (
          <>
            <p className="text-[13px] mt-5 mb-2" style={{ color: "var(--mx-danger)" }}>Не отправилось · {failed.length}</p>
            <div className="grid gap-2">
              {failed.map((m) => (
                <div key={m.id} className="mx-sch-row">
                  <div className="min-w-0 flex-1">
                    <p className="text-[14.5px] line-clamp-2 break-words">{m.text}</p>
                    <p className="text-[12.5px] mt-0.5" style={{ color: "var(--mx-danger)" }}>{m.error || "Ошибка отправки"}</p>
                  </div>
                  <button type="button" className="mx-sch-ico" onClick={() => act("dismiss", m.id)} aria-label="Убрать" title="Убрать"><X size={17} /></button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
