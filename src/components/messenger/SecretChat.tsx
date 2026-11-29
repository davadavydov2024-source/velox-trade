"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Lock, ShieldAlert } from "lucide-react";
import { useToast } from "@/lib/toastContext";
import { mApi, MApiError } from "./api";
import { Sheet } from "./ui";
import type { MChat, MMessage } from "./mtypes";
import { checkPin, deleteChatKey, e2eSupported, generateChatKey, getSession, loadChatKey, openText, safetyNumber, saveChatKey, sealText } from "./e2e";

export type SecretState = "off" | "unsupported" | "loading" | "waiting" | "invite" | "active" | "nokey" | "declined" | "tampered";

const BLOCK: Partial<Record<SecretState, string>> = {
  unsupported: "Этот браузер не поддерживает шифрование — секретный чат здесь недоступен",
  loading: "Готовим ключи шифрования…",
  waiting: "Ждём, пока собеседник примет секретный чат",
  invite: "Сначала прими приглашение в секретный чат",
  nokey: "Секретный чат открыт на другом устройстве — здесь его не прочитать",
  declined: "Приглашение в секретный чат отклонено",
  tampered: "Ключи шифрования не совпадают — отправка отключена из соображений безопасности",
};

/** Состояние секретного чата на ЭТОМ устройстве: есть ли ключ, принят ли чат, не подменили ли ключи. */
export function useSecretChat(chat: MChat, me: string) {
  const secret = !!chat.secret;
  const status = chat.e2e?.status;
  const peer = chat.members.find((m) => m !== me);
  const myPub = chat.e2e?.pub?.[me];
  const peerPub = peer ? chat.e2e?.pub?.[peer] : undefined;
  const { toast } = useToast();

  const [supported, setSupported] = useState(true);
  const [local, setLocal] = useState<{ priv: CryptoKey; pub: string } | null | undefined>(undefined); // undefined — читаем хранилище
  const [reload, setReload] = useState(0);
  const [session, setSession] = useState<CryptoKey | null>(null);
  const [pin, setPin] = useState<"new" | "same" | "changed" | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setSupported(e2eSupported()); }, []);

  useEffect(() => {
    if (!secret) return;
    let dead = false;
    (async () => {
      if (!e2eSupported()) return void (!dead && setLocal(null));
      const rec = await loadChatKey(chat.id).catch(() => null);
      if (!dead) setLocal(rec);
    })();
    return () => { dead = true; };
  }, [chat.id, secret, reload]);

  useEffect(() => {
    setSession(null); setPin(null); setFailed(false);
    if (!secret || status !== "active" || !local || !peerPub || !myPub || myPub !== local.pub) return;
    let dead = false;
    (async () => {
      try {
        const p = await checkPin(chat.id, peerPub); // запомнили ключ собеседника; если потом он изменится — это подмена
        if (dead) return;
        setPin(p);
        if (p === "changed") return;
        const s = await getSession(chat.id, local.priv, local.pub, peerPub);
        if (!dead) setSession(s);
      } catch {
        if (!dead) setFailed(true);
      }
    })();
    return () => { dead = true; };
  }, [chat.id, secret, status, local, peerPub, myPub]);

  const state: SecretState = !secret ? "off"
    : !supported || failed ? "unsupported"
    : status === "declined" ? "declined"
    : status === "pending" ? (chat.createdBy === me ? (local === undefined ? "loading" : local ? "waiting" : "nokey") : "invite")
    : status === "active" ? (local === undefined ? "loading" : !local ? "nokey" : myPub !== local.pub || pin === "changed" ? "tampered" : session ? "active" : "loading")
    : "loading";

  const accept = useCallback(async () => {
    setBusy(true);
    try {
      const kp = await generateChatKey();
      await saveChatKey(chat.id, kp.priv, kp.pubStr); // сначала сохраняем ключ у себя, потом сообщаем серверу
      try { await mApi("e2e", { chatId: chat.id, action: "accept", pub: kp.pubStr }); }
      catch (e) { await deleteChatKey(chat.id).catch(() => {}); throw e; }
      setReload((n) => n + 1);
    } catch (err) {
      toast("error", err instanceof MApiError ? err.message : "Не удалось принять приглашение");
    }
    setBusy(false);
  }, [chat.id, toast]);

  const decline = useCallback(async () => {
    setBusy(true);
    try { await mApi("e2e", { chatId: chat.id, action: "decline" }); }
    catch (err) { toast("error", err instanceof MApiError ? err.message : "Не удалось отклонить"); }
    setBusy(false);
  }, [chat.id, toast]);

  /** Превращает обычную полезную нагрузку отправки в зашифрованную (только текст). null — чат не секретный/ключи не готовы. */
  const sealer = useMemo(
    () => session
      ? async (payload: Record<string, unknown>) => {
          if (payload.kind !== "text") throw new Error("В секретных чатах пока только текст");
          const e2e = await sealText(session, chat.id, me, String(payload.text ?? ""));
          return { kind: "text", e2e, replyTo: payload.replyTo, ...(payload.silent ? { silent: true } : {}) };
        }
      : null,
    [session, chat.id, me]
  );

  return { state, blockReason: BLOCK[state], session, sealer, accept, decline, busy, myPub, peerPub };
}

/** Расшифровывает сообщения секретного чата на устройстве; для обычных чатов возвращает список как есть. */
export function useSecretMessages(chat: MChat, me: string, raw: MMessage[], session: CryptoKey | null): MMessage[] {
  const cache = useRef(new Map<string, string | null>()); // msgId|iv -> текст (null — не расшифровалось)
  const [ver, setVer] = useState(0);

  useEffect(() => { cache.current = new Map(); setVer((v) => v + 1); }, [chat.id, session]);

  useEffect(() => {
    if (!chat.secret || !session) return;
    const todo = raw.filter((m) => m.e2e && !cache.current.has(m.id + m.e2e.iv));
    if (!todo.length) return;
    let dead = false;
    (async () => {
      for (const m of todo) cache.current.set(m.id + m.e2e!.iv, await openText(session, chat.id, m.from, m.e2e!));
      if (!dead) setVer((v) => v + 1);
    })();
    return () => { dead = true; };
  }, [raw, session, chat.id, chat.secret]);

  return useMemo(() => {
    if (!chat.secret) return raw;
    const byId = new Map<string, string>();
    const list = raw.map((m) => {
      if (!m.e2e) return m;
      const t = cache.current.get(m.id + m.e2e.iv);
      const text = t === undefined ? (session ? "…" : "🔒") : t === null ? "🔒 Не удалось расшифровать" : t;
      if (typeof t === "string") byId.set(m.id, t);
      return { ...m, text };
    });
    // превью ответа берём из уже расшифрованного сообщения — сервер его содержимого не знает
    return list.map((m) => (m.replyTo ? { ...m, replyTo: { ...m.replyTo, preview: byId.get(m.replyTo.msgId)?.slice(0, 100) ?? m.replyTo.preview } } : m));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, ver, session, chat.secret]);
}

/** Плашка под шапкой секретного чата: статус, принять/отклонить, проверка ключей. */
export function SecretBar({ s, title }: { s: ReturnType<typeof useSecretChat>; title: string }) {
  const [keys, setKeys] = useState(false);
  const [num, setNum] = useState<{ emoji: string[]; digits: string[] } | null>(null);

  useEffect(() => {
    if (!keys || !s.myPub || !s.peerPub) return;
    safetyNumber(s.myPub, s.peerPub).then(setNum).catch(() => setNum(null));
  }, [keys, s.myPub, s.peerPub]);

  if (s.state === "off") return null;
  const warn = s.state === "tampered";
  const text: Record<string, string> = {
    active: "Сквозное шифрование: прочитать сообщения можете только вы двое",
    waiting: `Ждём, пока ${title} примет приглашение. Писать можно будет после этого.`,
    invite: `${title} приглашает вас в секретный чат. Сообщения шифруются на устройствах, ключи хранятся только здесь.`,
    nokey: "Ключи этого секретного чата есть только на устройстве, где он создан или принят. Здесь переписку прочитать нельзя.",
    declined: "Приглашение отклонено.",
    tampered: "Ключи шифрования не совпадают с теми, что были при создании чата. Возможна подмена — не пишите ничего важного и сверьте ключи с собеседником другим способом.",
    unsupported: "Не удалось подготовить шифрование в этом браузере.",
    loading: "Готовим ключи…",
  };
  return (
    <div className="shrink-0" style={{ padding: "10px 14px", background: warn ? "rgba(255,69,58,.12)" : "var(--mx-surface)", borderBottom: "1px solid var(--mx-line)" }}>
      <div className="flex items-start gap-2.5">
        {warn ? <ShieldAlert size={18} className="shrink-0 mt-0.5" color="#ff453a" /> : <Lock size={17} className="shrink-0 mt-0.5" style={{ color: "var(--mx-accent)" }} />}
        <p className="text-[13px] leading-snug flex-1" style={{ color: warn ? "#ff9f99" : "var(--mx-muted)" }}>{text[s.state]}</p>
      </div>
      {s.state === "invite" && (
        <div className="flex gap-2 mt-2.5">
          <button className="mx-btn" style={{ height: 40 }} disabled={s.busy} onClick={s.accept}>{s.busy ? "…" : "Принять"}</button>
          <button className="mx-btn" style={{ height: 40, background: "var(--mx-surface2)", color: "var(--mx-text)" }} disabled={s.busy} onClick={s.decline}>Отклонить</button>
        </div>
      )}
      {(s.state === "active" || s.state === "tampered") && s.myPub && s.peerPub && (
        <button className="text-[13px] mt-1.5 underline" style={{ color: warn ? "#ff9f99" : "var(--mx-accent)" }} onClick={() => setKeys(true)}>Проверить ключи</button>
      )}

      <Sheet open={keys} onClose={() => setKeys(false)} title="Ключи шифрования">
        <div className="px-5 pb-8 space-y-4">
          <p className="mx-muted text-[14px] leading-snug">Сравните эти символы с собеседником — лично или по звонку. Если у вас обоих они одинаковые, переписку никто не перехватывает.</p>
          {num ? (
            <>
              <p className="text-center" style={{ fontSize: 34, letterSpacing: 4 }} aria-label="Эмодзи-код ключей">{num.emoji.join(" ")}</p>
              <p className="text-center font-mono text-[17px] tracking-wider leading-relaxed">{num.digits.join("  ")}</p>
            </>
          ) : <p className="mx-muted text-center">Считаем…</p>}
          <p className="mx-muted text-[12.5px] leading-snug">Ключи хранятся только на устройствах участников. Если сменить браузер или очистить его данные, этот чат и его история станут недоступны — восстановить их нельзя.</p>
        </div>
      </Sheet>
    </div>
  );
}
