"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlarmClock, BellOff, Camera, Check, ChevronLeft, ChevronUp, File as FileIcon, ImageIcon, Lock, Mic, Paperclip, Send, Smile, Video, X, Keyboard, LayoutGrid, Trash2, Zap } from "lucide-react";
import { useToast } from "@/lib/toastContext";
import { EmojiPanel } from "./EmojiPanel";
import { StickerSuggest } from "./StickersUI";
import { safeImageSrc } from "@/lib/safeImage";
import { MenuList, Sheet } from "./ui";
import { RecordedAudio, REC_CSS, useVoiceRecorder, VideoNoteRecorder, RecordedVideo } from "./Recorders";
import { useMxPrefs } from "./prefs";
import { MX_FEATURES } from "./features";
import { formatDuration } from "./util";
import { Avatar } from "./ui";
import { PhotoEditor } from "./PhotoEditor";
import { QuickReplies } from "./QuickReplies";
import type { MAccount } from "./mtypes";

export interface ComposerReply {
  msgId: string;
  from: string;
  name: string;
  preview: string;
  thumb?: string;
}

export function Composer({
  chatId,
  disabledReason,
  reply,
  editing,
  onCancelReply,
  onJumpReply,
  onCancelEdit,
  onSendText,
  mentionables = [],
  onSaveEdit,
  onSendMedia,
  onSendFile,
  onSendVoice,
  onSendVideoNote,
  onSendSticker,
  onTyping,
  commands = [],
  onSchedule,
  clearToken,
}: {
  chatId: string;
  disabledReason?: string;
  reply: ComposerReply | null;
  editing: { msgId: string; text: string } | null;
  onCancelReply: () => void;
  /** тап по панели ответа — перейти к исходному сообщению */
  onJumpReply?: () => void;
  onCancelEdit: () => void;
  onSendText: (text: string, opts?: { silent?: boolean }) => void;
  /** участники группы для подсказок @упоминаний (в личных чатах и каналах — пусто) */
  mentionables?: MAccount[];
  onSaveEdit: (msgId: string, text: string) => void;
  onSendMedia: (files: File[], caption: string) => void;
  onSendFile: (file: File) => void;
  onSendVoice: (a: RecordedAudio) => void;
  onSendVideoNote: (v: RecordedVideo) => void;
  onSendSticker?: (pack: string, index: number) => void;
  onTyping: () => void;
  /** команды бота для кнопки «Меню» (только в чате с ботом) */
  commands?: { cmd: string; desc: string }[];
  /** «Отправить позже»: открыть окно отложенной отправки с этим текстом (нет — пункта в меню нет) */
  onSchedule?: (text: string) => void;
  /** меняется, когда сообщение запланировано, — поле ввода очищается */
  clearToken?: number;
}) {
  const { toast } = useToast();
  const enterToSend = useMxPrefs((s) => s.enterToSend);
  const [text, setText] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [mode, setMode] = useState<"voice" | "video">("voice");
  const [videoOpen, setVideoOpen] = useState(false);
  const [videoAuto, setVideoAuto] = useState(false);
  const [locked, setLocked] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [dragY, setDragY] = useState(0);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const mediaInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // лимит длины голосового достигнут — запись останавливается сама и сразу уходит
  const autoSend = useRef<(a: RecordedAudio) => void>(() => {});
  const voice = useVoiceRecorder((a) => autoSend.current(a));
  autoSend.current = (a) => {
    hold.current.locked = false;
    hold.current.starting = null;
    setLocked(false);
    setDragX(0);
    setDragY(0);
    onSendVoice(a);
  };

  const draftKey = `mx-draft-${chatId}`;

  // черновик: подхватываем при открытии чата, сохраняем при наборе
  useEffect(() => {
    try {
      setText(localStorage.getItem(draftKey) ?? "");
    } catch {
      setText("");
    }
    setEmojiOpen(false);
  }, [draftKey]);

  useEffect(() => {
    if (editing) setText(editing.text);
  }, [editing]);

  useEffect(() => {
    if (editing) return;
    const t = setTimeout(() => {
      try {
        if (text) localStorage.setItem(draftKey, text);
        else localStorage.removeItem(draftKey);
      } catch {}
    }, 300);
    return () => clearTimeout(t);
  }, [text, draftKey, editing]);

  const autosize = useCallback(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, []);
  useEffect(autosize, [text, autosize]);

  const [silentOpen, setSilentOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const holdSend = useRef<any>(null);
  const [caret, setCaret] = useState(0);

  // подсказки @упоминаний: слово после @ перед курсором
  const mentionQuery = (() => {
    if (mentionables.length === 0) return null;
    const m = /(^|\s)@([a-z0-9_]*)$/i.exec(text.slice(0, caret));
    return m ? m[2].toLowerCase() : null;
  })();
  const mentionList =
    mentionQuery === null
      ? []
      : mentionables.filter((a) => a.handle.startsWith(mentionQuery) || a.displayName.toLowerCase().includes(mentionQuery)).slice(0, 5);
  const pickMention = (a: MAccount) => {
    const before = text.slice(0, caret).replace(/@[a-z0-9_]*$/i, "");
    const next = `${before}@${a.handle} ${text.slice(caret)}`;
    setText(next);
    const pos = before.length + a.handle.length + 2;
    requestAnimationFrame(() => {
      const el = taRef.current;
      if (el) {
        el.focus();
        el.selectionStart = el.selectionEnd = pos;
        setCaret(pos);
      }
    });
  };

  useEffect(() => {
    if (clearToken) {
      setText("");
      try { localStorage.removeItem(draftKey); } catch {}
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clearToken]);

  const submit = (silent = false) => {
    const value = text.trim();
    if (!value) return;
    if (editing) {
      onSaveEdit(editing.msgId, value);
      setText("");
      return;
    }
    onSendText(value, silent ? { silent: true } : undefined);
    setText("");
    try {
      localStorage.removeItem(draftKey);
    } catch {}
    taRef.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const touch = typeof window !== "undefined" && "ontouchstart" in window;
    if (e.key === "Enter" && !e.shiftKey && enterToSend && !touch) {
      e.preventDefault();
      submit();
    }
  };

  const insertEmoji = (emoji: string) => {
    const el = taRef.current;
    if (!el) return setText((t) => t + emoji);
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = start + emoji.length;
    });
  };

  // фото сначала открываются в редакторе (обрезка, рисунок, «замазать», текст, фильтры); гифки и svg уходят как есть
  const [editFiles, setEditFiles] = useState<File[] | null>(null);
  const sendOrEdit = (files: File[]) => {
    if (files.some((f) => /gif|svg/i.test(f.type))) { onSendMedia(files, text.trim()); setText(""); return; }
    setEditFiles(files);
  };
  const pickFiles = (list: FileList | null, kind: "media" | "file") => {
    const files = Array.from(list ?? []);
    if (files.length === 0) return;
    if (kind === "file") return onSendFile(files[0]);
    sendOrEdit(files);
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (files.length > 0) {
      e.preventDefault();
      sendOrEdit(files);
    }
  };

  // ---- кнопка микрофона/кружка (как в Telegram) ----
  // короткое нажатие — переключить «голосовое ⇄ видеокружок»; удержание — записывать в выбранном режиме
  // (голос: отпустил — отправилось, влево — отмена, вверх — зафиксировать; кружок: открывается запись и стартует сразу)
  const hold = useRef({ x: 0, y: 0, timer: 0 as any, started: false, cancelled: false, locked: false, long: false, starting: null as Promise<string | null> | null });
  const modeHinted = useRef(false);

  const onMicDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const h = hold.current;
    h.x = e.clientX;
    h.y = e.clientY;
    h.started = false;
    h.cancelled = false;
    h.locked = false;
    h.long = false;
    h.starting = null;
    setLocked(false);
    setDragX(0);
    setDragY(0);
    h.timer = setTimeout(() => {
      h.long = true;
      if (mode === "video") {
        navigator.vibrate?.(10);
        setVideoAuto(true);
        setVideoOpen(true);
        return;
      }
      h.starting = voice.start().then((err) => {
        if (err) toast("error", err);
        else h.started = true;
        return err;
      });
    }, mode === "video" ? 260 : 180);
  };

  const onMicMove = (e: React.PointerEvent) => {
    const h = hold.current;
    if (!h.started || h.locked) return;
    const dx = e.clientX - h.x;
    const dy = e.clientY - h.y;
    setDragX(Math.min(0, dx));
    setDragY(Math.min(0, dy));
    if (dx < -90 && !h.cancelled) {
      h.cancelled = true;
      voice.cancel();
      h.started = false;
      setDragX(0);
      setDragY(0);
      navigator.vibrate?.(12);
    } else if (dy < -70) {
      h.locked = true;
      setLocked(true);
      setDragX(0);
      setDragY(0);
      navigator.vibrate?.(12);
    }
  };

  const onMicUp = async () => {
    const h = hold.current;
    clearTimeout(h.timer);
    setDragX(0);
    setDragY(0);
    if (!h.long) {
      // короткое нажатие — переключаем голос ⇄ видеокружок
      const next = mode === "voice" ? "video" : "voice";
      setMode(next);
      if (!modeHinted.current) {
        modeHinted.current = true;
        toast("info", next === "video" ? "Видеосообщение: удерживай кнопку, чтобы записать. Нажми ещё раз — вернуться к голосовому" : "Голосовое: удерживай кнопку, чтобы записать");
      }
      return;
    }
    if (mode === "video") return; // запись кружка уже открыта
    await h.starting;
    h.starting = null;
    if (h.locked || h.cancelled || !h.started) return;
    h.started = false;
    const audio = await voice.stop();
    if (audio) onSendVoice(audio);
    else toast("info", "Слишком коротко — удерживай кнопку, чтобы записать");
  };

  // палец «потерялся» (системный жест, звонок…): запись не должна остаться висеть
  const onMicCancel = () => {
    const h = hold.current;
    clearTimeout(h.timer);
    setDragX(0);
    setDragY(0);
    if (h.locked) return;
    h.cancelled = true;
    if (h.starting) h.starting.then(() => voice.cancel());
    else voice.cancel();
  };

  const sendLocked = async () => {
    hold.current.locked = false;
    hold.current.starting = null;
    setLocked(false);
    const audio = await voice.stop();
    if (audio) onSendVoice(audio);
  };
  const cancelLocked = () => {
    hold.current.locked = false;
    hold.current.starting = null;
    setLocked(false);
    voice.cancel();
  };

  if (disabledReason) {
    return (
      <div className="mx-safe-bottom shrink-0 mx-glass px-4 py-3.5 text-center mx-muted text-[14px]" style={{ borderWidth: "1px 0 0" }}>
        {disabledReason}
      </div>
    );
  }

  const hasText = text.trim().length > 0;
  const recordingUi = voice.recording;

  return (
    <div className="shrink-0 mx-safe-bottom relative" style={{ background: "var(--mx-bg)" }}>
      {!editing && onSendSticker && <StickerSuggest text={text} onPick={(slug, i) => { onSendSticker(slug, i); setText(""); }} />}
      {(reply || editing) && (
        <div className="flex items-center gap-3 px-4 py-2 mx-fade" style={{ borderTop: "1px solid var(--mx-line)", background: "var(--mx-surface)" }}>
          <div className="w-[3px] self-stretch rounded-full" style={{ background: "var(--mx-accent)" }} />
          {!editing && reply?.thumb && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={safeImageSrc(reply.thumb)} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0" draggable={false} />
          )}
          <div className="min-w-0 flex-1 text-[13.5px]" onClick={() => { if (!editing) onJumpReply?.(); }} style={{ cursor: !editing && onJumpReply ? "pointer" : undefined }}>
            <p className="font-semibold" style={{ color: "var(--mx-accent)" }}>
              {editing ? "Редактирование" : `Ответ: ${reply!.name}`}
            </p>
            <p className="truncate mx-muted">{editing ? editing.text : reply!.preview}</p>
          </div>
          <button
            onClick={() => {
              if (editing) {
                onCancelEdit();
                setText("");
              } else onCancelReply();
            }}
            className="mx-muted p-1"
            aria-label="Отмена"
          >
            <X size={20} />
          </button>
        </div>
      )}

      <div className="flex items-end gap-2 px-2.5 py-2">
        {recordingUi ? (
          <div className="mx-rec-bar flex-1 min-w-0 flex items-center gap-3 h-[52px] pl-4 pr-3 rounded-full" style={{ background: "var(--mx-surface2)" }}>
            {locked ? (
              <button onClick={cancelLocked} className="w-8 h-8 -ml-2 rounded-full flex items-center justify-center shrink-0 active:scale-90 transition-transform" style={{ color: "var(--mx-danger)" }} aria-label="Отменить запись">
                <Trash2 size={21} />
              </button>
            ) : (
              <span className="mx-rec-dot2" />
            )}
            <span className="tabular-nums text-[16px] w-[44px] shrink-0">{formatDuration(voice.seconds)}</span>
            <div className="mx-rec-wave" aria-hidden>
              {voice.levels.map((l, i) => (
                <span key={i} style={{ height: `${Math.max(12, l * 100)}%` }} />
              ))}
            </div>
            {!locked && (
              <span className="mx-muted text-[13.5px] whitespace-nowrap shrink-0 select-none" style={{ transform: `translateX(${dragX / 3}px)`, opacity: Math.max(0.15, 1 - Math.abs(dragX) / 110) }}>
                <span className="mx-rec-nudge"><ChevronLeft size={16} />Отмена</span>
              </span>
            )}
          </div>
        ) : (
          <>
            {commands.length > 0 && !editing && (
              <button onClick={() => setCmdOpen((v) => !v)} className="mx-menu-pill shrink-0" aria-label="Меню бота">
                {cmdOpen ? <X size={19} /> : <LayoutGrid size={19} />}<span>Меню</span>
              </button>
            )}
            <button onClick={() => setAttachOpen(true)} className="mx-lg-round shrink-0 flex items-center justify-center" aria-label="Прикрепить"><Paperclip size={22} /></button>
            <div className="mx-composer-field mx-pillfield flex-1 flex items-end pl-1 pr-1" style={{ background: "var(--mx-surface)", border: "1px solid var(--mx-line)" }}>
              <button onClick={() => setEmojiOpen((v) => !v)} className="w-11 h-[50px] flex items-center justify-center mx-muted shrink-0" aria-label="Эмодзи">
                {emojiOpen ? <Keyboard size={23} /> : <Smile size={23} />}
              </button>
              <textarea
                ref={taRef}
                value={text}
                rows={1}
                placeholder="Сообщение"
                className="mx-composer-input"
                onChange={(e) => {
                  setText(e.target.value);
                  setCaret(e.target.selectionStart ?? e.target.value.length);
                  if (e.target.value) onTyping();
                }}
                onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                onFocus={() => { setEmojiOpen(false); setCmdOpen(false); }}
                enterKeyHint="enter"
              />
              {!editing && <button onClick={() => setQuickOpen(true)} className="w-9 h-[50px] flex items-center justify-center mx-muted shrink-0" aria-label="Быстрые ответы"><Zap size={20} /></button>}
            </div>
          </>
        )}

        {hasText || editing ? (
          <button
            onClick={() => submit()}
            onContextMenu={(e) => { if (!editing) { e.preventDefault(); setSilentOpen(true); } }}
            onTouchStart={() => { if (!editing) holdSend.current = setTimeout(() => { navigator.vibrate?.(8); setSilentOpen(true); holdSend.current = null; }, 450); }}
            onTouchEnd={(e) => { if (!holdSend.current) e.preventDefault(); clearTimeout(holdSend.current); }}
            onTouchMove={() => clearTimeout(holdSend.current)}
            className="mx-roundbtn rounded-full flex items-center justify-center shrink-0 mx-send-pop select-none active:scale-90 transition-transform"
            style={{ background: "var(--mx-sendbg, var(--mx-accent))", color: "var(--mx-sendfg, var(--mx-accent-text))", WebkitTouchCallout: "none" }}
            aria-label="Отправить"
          >
            {editing ? <Check size={22} /> : <Send size={20} className="ml-0.5" />}
          </button>
        ) : !MX_FEATURES.upload ? (
          <button disabled className="w-11 h-11 rounded-full flex items-center justify-center shrink-0 opacity-40" style={{ background: "var(--mx-surface)", color: "var(--mx-muted)" }} aria-label="Отправить">
            <Send size={20} className="ml-0.5" />
          </button>
        ) : locked ? (
          <button onClick={sendLocked} className="w-11 h-11 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--mx-accent)", color: "var(--mx-accent-text)" }} aria-label="Отправить голосовое">
            <Send size={20} className="ml-0.5" />
          </button>
        ) : (
          <div className="relative mx-roundbtn shrink-0">
            {recordingUi && !locked && <span className="mx-rec-halo" style={{ transform: `scale(${1.8 + voice.level * 1.4})` }} />}
            {recordingUi && !locked && (
              <div className="mx-rec-lock" style={{ height: 108 - Math.min(1, Math.abs(dragY) / 70) * 34, color: Math.abs(dragY) > 40 ? "var(--mx-accent)" : undefined }}>
                <Lock size={18} />
                <ChevronUp className="up" size={16} />
              </div>
            )}
            <button
              onPointerDown={onMicDown}
              onPointerMove={onMicMove}
              onPointerUp={onMicUp}
              onPointerCancel={onMicCancel}
              onContextMenu={(e) => e.preventDefault()}
              className="relative mx-roundbtn rounded-full flex items-center justify-center touch-none select-none"
              style={{
                background: recordingUi ? "var(--mx-accent)" : "var(--mx-sendbg, transparent)",
                color: recordingUi ? "var(--mx-accent-text)" : "var(--mx-sendfg, var(--mx-muted))",
                transform: recordingUi ? `translate(${dragX / 2.5}px, ${dragY / 2.5}px) scale(1.22)` : undefined,
                transition: recordingUi ? "transform 0.08s linear" : "transform 0.2s var(--mx-ease, ease)",
                WebkitTouchCallout: "none",
                zIndex: 2,
              }}
              aria-label={mode === "voice" ? "Голосовое сообщение (удерживай). Нажми — переключить на видео" : "Видеосообщение (удерживай). Нажми — переключить на голос"}
            >
              {mode === "voice" ? <Mic size={24} /> : <Video size={24} />}
            </button>
          </div>
        )}
      </div>

      <style>{REC_CSS}</style>

      {cmdOpen && commands.length > 0 && (
        <div className="mx-cmdmenu mx-pop absolute left-2.5 right-2.5 bottom-[calc(100%-2px)]" style={{ zIndex: 30 }}>
          {commands.map((c) => (
            <button key={c.cmd} onClick={() => { setCmdOpen(false); onSendText(c.cmd); }} className="mx-cmdrow">
              <b>{c.cmd}</b>{c.desc && <span>{c.desc}</span>}
            </button>
          ))}
        </div>
      )}


      {mentionList.length > 0 && (
        <div className="mx-glass mx-pop absolute left-2 right-2 bottom-[calc(100%-4px)] rounded-2xl overflow-hidden" style={{ zIndex: 30 }}>
          {mentionList.map((a) => (
            <button key={a.uid} onMouseDown={(e) => e.preventDefault()} onClick={() => pickMention(a)} className="w-full flex items-center gap-3 px-3 py-2 text-left active:bg-white/5">
              <Avatar src={a.photoURL} name={a.displayName} seed={a.uid} size={32} />
              <span className="min-w-0"><span className="block text-[14.5px] truncate">{a.displayName}</span><span className="block text-[12px] mx-muted">@{a.handle}</span></span>
            </button>
          ))}
        </div>
      )}

      {emojiOpen && <EmojiPanel onPick={insertEmoji} onSticker={onSendSticker} />}

      <QuickReplies open={quickOpen} onClose={() => setQuickOpen(false)} draft={text} onPick={(t) => { setText((v) => (v.trim() ? `${v.trimEnd()} ${t}` : t)); requestAnimationFrame(() => taRef.current?.focus()); }} />
      <Sheet open={silentOpen} onClose={() => setSilentOpen(false)}>
        <MenuList
          onDone={() => setSilentOpen(false)}
          items={[
            { label: "Отправить позже", icon: <AlarmClock size={20} />, onPress: () => onSchedule?.(text.trim()), hidden: !onSchedule || editing !== null },
            { label: "Отправить без звука", icon: <BellOff size={20} />, onPress: () => submit(true) },
            { label: "Отправить", icon: <Send size={20} />, onPress: () => submit() },
          ]}
        />
      </Sheet>

      <input ref={mediaInput} type="file" accept="image/*" multiple hidden onChange={(e) => { pickFiles(e.target.files, "media"); e.target.value = ""; }} />
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { pickFiles(e.target.files, "media"); e.target.value = ""; }} />
      <input ref={fileInput} type="file" accept=".pdf,.zip,.txt,application/pdf,application/zip,text/plain" hidden onChange={(e) => { pickFiles(e.target.files, "file"); e.target.value = ""; }} />

      <Sheet open={attachOpen} onClose={() => setAttachOpen(false)}>
        <MenuList
          onDone={() => setAttachOpen(false)}
          items={[
            { label: "Фото", icon: <ImageIcon size={21} />, onPress: () => mediaInput.current?.click() },
            { label: "Камера", icon: <Camera size={21} />, onPress: () => cameraInput.current?.click() },
            { label: "Файл (PDF, ZIP, TXT)", icon: <FileIcon size={21} />, onPress: () => fileInput.current?.click() },
          ]}
        />
      </Sheet>

      {editFiles && (
        <PhotoEditor
          files={editFiles}
          caption={text.trim()}
          onCancel={() => setEditFiles(null)}
          onDone={(fs, cap) => { setEditFiles(null); onSendMedia(fs, cap); setText(""); }}
        />
      )}

      {videoOpen && (
        <VideoNoteRecorder
          autoStart={videoAuto}
          onCancel={() => { setVideoOpen(false); setVideoAuto(false); }}
          onSend={(v) => {
            setVideoOpen(false);
            setVideoAuto(false);
            onSendVideoNote(v);
          }}
        />
      )}
    </div>
  );
}
