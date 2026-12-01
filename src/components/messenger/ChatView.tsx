"use client";

import { ghostNow } from "./ghost";
import { wallpaperClass } from "./Wallpaper";
import { useMxPrefs } from "./prefs";
import { StickerPackSheet } from "./StickersUI";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlarmClock, Archive, BellOff, Phone, ChevronDown, Search, ChevronLeft, Copy, CornerUpLeft, Forward, Info, MoreVertical, Pencil, Pin, PinOff, Trash2, X, CheckSquare, Bell, LogOut, Bookmark, Gift,
} from "lucide-react";
import { GiftShopSheet } from "./Gifts";
import { ScheduleSheet } from "./ScheduleSheet";
import { useToast } from "@/lib/toastContext";
import { mApi, mUpload, MApiError } from "./api";
import { GiveawaySheet } from "./Giveaway";
import { Avatar, MenuList, Sheet, TagChip, VerifiedBadge, VerifyMark, Spinner, TypingDots, StreakBadge, NotifyChip } from "./ui";
import { StatusBadge } from "./StatusBadge";
import { MessageRow } from "./MessageBubble";
import { EmptyChatGreeting } from "./EmptyChatGreeting";
import { Composer, ComposerReply } from "./Composer";
import { ImageViewer, ViewerItem } from "./ImageViewer";
import { ForwardSheet } from "./ForwardSheet";
import { ChatInfoSheet } from "./ChatInfoSheet";
import { useAccounts, useLiveAccount, useMessages, useNow, useTyping } from "./hooks";
import { useCall } from "./CallProvider";
import { MAccount, MChat, MMessage, MPending, MUserChat } from "./mtypes";
import { formatTime, chatPhoto, chatTitle, dayLabel, DOUBLE_TAP_REACTION, extFromMime, isChatMuted, isOnline, isSavedMessages, isVideoUrl, lastSeenText, peerUid, plural, previewText, QUICK_REACTIONS, sameDay, shortCount } from "./util";
import type { RecordedAudio, RecordedVideo } from "./Recorders";
import { DEFAULT_PERMISSIONS } from "@/lib/messenger/types";

const NEAR_BOTTOM = 140;

function readDims(file: File): Promise<{ width?: number; height?: number }> {
  return new Promise((resolve) => {
    if (file.type.startsWith("video/")) {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.onloadedmetadata = () => {
        resolve({ width: v.videoWidth, height: v.videoHeight });
        URL.revokeObjectURL(v.src);
      };
      v.onerror = () => resolve({});
      v.src = URL.createObjectURL(file);
      return;
    }
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => resolve({});
    img.src = URL.createObjectURL(file);
  });
}

export function ChatView({
  chat,
  me,
  myAccount,
  userChat,
  allChats,
  onBack,
  onOpenChat,
}: {
  chat: MChat;
  me: string;
  myAccount: MAccount;
  userChat?: MUserChat;
  allChats: MChat[];
  onBack: () => void;
  onOpenChat: (id: string) => void;
}) {
  const { toast } = useToast();
  const wallpaper = useMxPrefs((s) => s.wallpaper);
  const now = useNow(15_000);
  const { messages: allMessages, loading, hasMore, loadMore } = useMessages(chat.id, 60, me);
  // сервер сам помечает «удалить у меня» (hiddenFor), автоудаление (expireAt) и «очистить историю» (clearedAt)
  const clearedAt = userChat?.clearedAt ?? 0;
  const messages = useMemo(
    () => allMessages.filter((m) => !m.hiddenFor?.includes(me) && !(m.expireAt && m.expireAt < now) && m.createdAt > clearedAt),
    [allMessages, me, now, clearedAt]
  );
  const typingUids = useTyping(chat.id, me);
  const accounts = useAccounts(Array.from(new Set([...chat.members, ...messages.map((m) => m.from)])));
  const peer = useLiveAccount(chat.type === "dm" && !isSavedMessages(chat, me) ? peerUid(chat, me) : null);
  const accountsAll = useMemo(() => ({ ...accounts, [me]: myAccount, ...(peer ? { [peer.uid]: peer } : {}) }), [accounts, me, myAccount, peer]);

  const [pending, setPending] = useState<MPending[]>([]);
  const [reply, setReply] = useState<ComposerReply | null>(null);
  const [editing, setEditing] = useState<{ msgId: string; text: string } | null>(null);
  const [menuMsg, setMenuMsg] = useState<MMessage | null>(null);
  const [deleteMsgs, setDeleteMsgs] = useState<MMessage[] | null>(null);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [forwardIds, setForwardIds] = useState<string[] | null>(null);
  const [stickerPack, setStickerPack] = useState<string | null>(null);
  const [viewer, setViewer] = useState<{ items: ViewerItem[]; start: number } | null>(null);
  const [headerMenu, setHeaderMenu] = useState(false);
  // отложенная отправка: окно, текст из поля ввода, сколько уже запланировано в этом чате
  const [schedOpen, setSchedOpen] = useState(false);
  const [schedText, setSchedText] = useState("");
  const [schedCount, setSchedCount] = useState(0);
  const [clearToken, setClearToken] = useState(0);
  const schedCountRef = useRef(0);
  schedCountRef.current = schedCount;
  const [gwOpen, setGwOpen] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [muteMenu, setMuteMenu] = useState(false);
  const [info, setInfo] = useState(false);
  const [pinIndex, setPinIndex] = useState(0);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [dividerId, setDividerId] = useState<string | null>(null);
  const dividerSet = useRef(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [searchRes, setSearchRes] = useState<MMessage[]>([]);
  const [searching, setSearching] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [showDown, setShowDown] = useState(false);
  const [unreadNew, setUnreadNew] = useState(0);
  const prevCount = useRef(0);
  const initialized = useRef(false);
  const lastTypingSent = useRef(0);
  const prevHeight = useRef(0);

  const title = chatTitle(chat, me, accountsAll);
  const photo = chatPhoto(chat, me, accountsAll);
  const saved = isSavedMessages(chat, me);
  const call = useCall();
  const isBotPeer = chat.type === "dm" && !!peer && (!!peer.bot || peer.uid === "velox_dating" || peer.uid === "miligram_ai");
  const botCmds: { cmd: string; desc: string }[] = !isBotPeer || !peer ? []
    : peer.uid === "miligram_ai" ? [{ cmd: "/start", desc: "Что умеет бот" }, { cmd: "/limit", desc: "Остаток запросов" }, { cmd: "/new", desc: "Новый диалог" }]
    : peer.uid === "velox_dating" ? [{ cmd: "/start", desc: "Главное меню" }]
    : (peer.botCommands ?? []).map((c) => ({ cmd: c.startsWith("/") ? c : `/${c}`, desc: "" }));
  const canCall = chat.type === "dm" && !saved && !chat.service && !!peer && !peer.bot && peer.uid !== "velox_dating" && peer.uid !== "miligram_ai" && call.available;
  const isAdmin = chat.admins?.includes(me) || chat.createdBy === me;
  const perms = { ...DEFAULT_PERMISSIONS, ...(chat.permissions ?? {}) };
  const restriction = chat.restricted?.[me];
  const restrictedNow = !!restriction && restriction.until > now && restriction.sendMessages === false;
  const blockedReason = chat.service
    ? "Это служебный чат — отвечать в нём нельзя"
    : chat.banned?.includes(me)
    ? "Вы заблокированы в этом чате"
    : chat.type === "channel" && !isAdmin
    ? "Только администраторы могут писать в канал"
    : chat.type === "group" && !isAdmin && !perms.sendMessages
    ? "В этой группе писать могут только администраторы"
    : restrictedNow
    ? `Вам ограничена отправка сообщений до ${new Date(restriction!.until).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`
    : undefined;
  const canPost = !blockedReason;
  const muted = isChatMuted(userChat?.muted, userChat?.mutedUntil, now);

  // ---- статус под названием ----
  const typingNames = typingUids.map((uid) => accountsAll[uid]?.displayName?.split(" ")[0] ?? "кто-то");
  let status = "";
  if (typingNames.length > 0) status = chat.type === "dm" ? "печатает…" : `${typingNames.join(", ")} печатает…`;
  else if (saved) status = "заметки для себя";
  else if (chat.type === "dm") status = lastSeenText(peer, now);
  else if (chat.type === "group") status = `${chat.members.length} ${plural(chat.members.length, "участник", "участника", "участников")}`;
  else status = `${shortCount(chat.members.length)} ${plural(chat.members.length, "подписчик", "подписчика", "подписчиков")}`;
  const online = chat.type === "dm" && isOnline(peer, now);

  // ---- прокрутка как в Telegram ----
  const scrollToBottom = useCallback((smooth = true) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  // «липкая» дата сверху при прокрутке, как в Telegram: видна только пока скроллишь, гаснет через ~0.9с после остановки
  const [scrolling, setScrolling] = useState(false);
  const scrollingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
    atBottom.current = near;
    setShowDown(!near);
    if (near) setUnreadNew(0);
    if (el.scrollTop < 80 && hasMore && !loading) {
      prevHeight.current = el.scrollHeight;
      loadMore();
    }
    setScrolling(true);
    if (scrollingTimer.current) clearTimeout(scrollingTimer.current);
    scrollingTimer.current = setTimeout(() => setScrolling(false), 900);
  };

  // разделитель «Новые сообщения»: ставим один раз при открытии чата перед первым непрочитанным
  useEffect(() => {
    dividerSet.current = false;
    setDividerId(null);
  }, [chat.id]);
  useEffect(() => {
    if (dividerSet.current || messages.length === 0 || userChat === undefined) return;
    dividerSet.current = true;
    if ((userChat.unread ?? 0) <= 0) return;
    const readAt = chat.readBy?.[me] ?? 0;
    const first = messages.find((m) => m.from !== me && m.createdAt > readAt);
    if (first) setDividerId(first.id);
  }, [messages, userChat, chat.readBy, me]);

  // поиск по сообщениям чата (недавняя история)
  useEffect(() => {
    const q = searchQ.trim();
    if (!searchOpen || q.length < 2) {
      setSearchRes([]);
      return;
    }
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const res = await mApi<{ messages?: MMessage[]; results?: MMessage[] }>(`search-messages?chatId=${encodeURIComponent(chat.id)}&q=${encodeURIComponent(q)}`);
        setSearchRes(res.messages ?? res.results ?? []);
      } catch {
        setSearchRes([]);
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [searchQ, searchOpen, chat.id]);

  useEffect(() => {
    initialized.current = false;
    prevCount.current = 0;
    setUnreadNew(0);
    setSelection(null);
    setReply(null);
    setEditing(null);
    setPending([]);
    setPinIndex(0);
  }, [chat.id]);

  const total = messages.length + pending.filter((p) => !(p.serverId && messages.some((m) => m.id === p.serverId))).length;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!initialized.current) {
      if (total > 0) {
        initialized.current = true;
        prevCount.current = total;
        scrollToBottom(false);
      }
      return;
    }
    // подгрузили более старые — сохраняем позицию
    if (prevHeight.current) {
      el.scrollTop = el.scrollHeight - prevHeight.current + el.scrollTop;
      prevHeight.current = 0;
      prevCount.current = total;
      return;
    }
    const added = total - prevCount.current;
    prevCount.current = total;
    if (added <= 0) return;
    const last = messages[messages.length - 1];
    const livePending = pending.some((p) => !(p.serverId && messages.some((m) => m.id === p.serverId)));
    if (atBottom.current || last?.from === me || livePending) scrollToBottom(true);
    else setUnreadNew((n) => n + added);
  }, [total, messages, pending.length, me, scrollToBottom]);

  // ---- «прочитано» ----
  const lastIncoming = [...messages].reverse().find((m) => m.from !== me);
  // Просмотры постов канала: засчитываем то, что реально видно на экране (один человек = один просмотр поста).
  useEffect(() => {
    if (chat.type !== "channel") return;
    const seen = new Set<string>();
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      const ids: string[] = [];
      scrollRef.current?.querySelectorAll<HTMLElement>("[data-mid]").forEach((el) => {
        const id = el.dataset.mid;
        if (!id || seen.has(id)) return;
        const r = el.getBoundingClientRect();
        if (r.height > 0 && r.bottom > 70 && r.top < window.innerHeight - 70) ids.push(id);
      });
      if (!ids.length) return;
      const batch = ids.slice(0, 30);
      batch.forEach((id) => seen.add(id));
      mApi("channel-view", { chatId: chat.id, msgIds: batch }).catch(() => batch.forEach((id) => seen.delete(id)));
    };
    const t = setInterval(tick, 1500);
    tick();
    return () => clearInterval(t);
  }, [chat.id, chat.type]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!lastIncoming || document.visibilityState !== "visible") return;
    const readAt = chat.readBy?.[me] ?? 0;
    const g = ghostNow();
    if (g.noRead && (userChat?.unread ?? 0) === 0) return;
    if (readAt >= lastIncoming.createdAt && (userChat?.unread ?? 0) === 0) return;
    const t = setTimeout(() => mApi("read", { chatId: chat.id, ...(g.noRead ? { ghost: true } : {}), ...(g.hideOnline ? { quiet: true } : {}) }).catch(() => {}), 400);
    return () => clearTimeout(t);
  }, [lastIncoming?.id, chat.id, me, userChat?.unread, chat.readBy, lastIncoming]);

  // ---- «печатает…» ----
  const sendTyping = () => {
    const t = Date.now();
    if (ghostNow().noTyping) return;
    if (t - lastTypingSent.current < 3000) return;
    lastTypingSent.current = t;
    mApi("typing", { chatId: chat.id }).catch(() => {});
  };

  // ---- отложенные сообщения: считаем плашку и «подталкиваем» отправку своих просроченных, пока чат открыт ----
  const canSchedule = !chat.secret && !chat.service;
  useEffect(() => {
    if (!canSchedule) { setSchedCount(0); return; }
    let stop = false;
    const refresh = async (run: boolean) => {
      try {
        if (run) await mApi("scheduled", { op: "run" });
        const r = await mApi<{ pending: unknown[] }>("scheduled", { op: "list", chatId: chat.id });
        if (!stop) setSchedCount(r.pending.length);
      } catch { /* нет сети — не страшно */ }
    };
    refresh(true);
    const t = setInterval(() => { if (schedCountRef.current > 0 && !document.hidden) refresh(true); }, 30_000);
    return () => { stop = true; clearInterval(t); };
  }, [chat.id, canSchedule]);

  // ---- отправка ----
  const replyPayload = () => (reply ? reply.msgId : undefined);

  const send = useCallback(
    async (tempId: string, payload: Record<string, unknown>, attempt = 0) => {
      try {
        // clientId + retry: если ответ потерялся, повторная отправка не создаст дубль (сервер ищет сообщение с тем же cid)
        const res = await mApi<{ id?: string }>("send", { chatId: chat.id, clientId: tempId, ...(attempt > 0 ? { retry: true } : {}), ...payload });
        // Плашка остаётся на месте и сама превращается в настоящее сообщение, когда оно придёт из Firestore
        // (тот же ключ строки — без мигания и повторной анимации). Если id нет — убираем через 0.4 с.
        if (res?.id) setPending((p) => p.map((x) => (x.tempId === tempId ? { ...x, serverId: res.id } : x)));
        setTimeout(() => setPending((p) => p.filter((x) => x.tempId !== tempId)), res?.id ? 25_000 : 400);
      } catch (err) {
        const net = !(err instanceof MApiError);
        // обрыв сети: тихо пробуем ещё 2 раза (через 1.5 и 4 с), и только потом показываем «Не отправлено»
        if (net && attempt < 2) {
          setTimeout(() => send(tempId, payload, attempt + 1), attempt === 0 ? 1500 : 4000);
          return;
        }
        toast("error", err instanceof MApiError ? err.message : "Нет связи — сообщение не отправлено");
        const discard = () => setPending((q) => q.filter((y) => y.tempId !== tempId));
        setPending((p) => p.map((x) => (x.tempId === tempId ? { ...x, status: "failed", net, discard, retry: () => { patchPending(tempId, { status: "sending", net: false }); send(tempId, payload, 1); } } : x)));
      }
    },
    [chat.id, toast]
  );

  const pendingRef = useRef<MPending[]>([]);
  pendingRef.current = pending;
  useEffect(() => {
    const onOnline = () => pendingRef.current.filter((p) => p.status === "failed" && p.net).forEach((p, i) => setTimeout(() => p.retry?.(), 300 + i * 400));
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  const addPending = (p: Omit<MPending, "tempId" | "chatId" | "createdAt" | "status">): string => {
    const tempId = `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    setPending((list) => [...list, { ...p, tempId, chatId: chat.id, createdAt: Date.now(), status: "sending" }]);
    return tempId;
  };
  const patchPending = (tempId: string, patch: Partial<MPending>) => setPending((list) => list.map((x) => (x.tempId === tempId ? { ...x, ...patch } : x)));

  const sendText = (text: string, opts?: { silent?: boolean }) => {
    const payload = { kind: "text", text, replyTo: replyPayload(), ...(opts?.silent ? { silent: true } : {}) };
    const tempId = addPending({ kind: "text", text });
    setReply(null);
    send(tempId, payload);
  };

  /** Нажатие на @юзернейм в сообщении: открываем (или создаём) личный чат с этим человеком. */
  const openHandle = async (handle: string) => {
    if (handle.toLowerCase() === myAccount.handle.toLowerCase()) return;
    try {
      const res = await mApi<{ chatId?: string; id?: string }>("chats", { type: "dm", memberHandles: [handle] });
      const id = res.chatId ?? res.id;
      if (id && id !== chat.id) onOpenChat(id);
    } catch (err) {
      toast("error", err instanceof MApiError ? err.message : "Не удалось открыть чат");
    }
  };

  const sendSticker = async (pack: string, index: number) => {
    try {
      await mApi("send", { chatId: chat.id, kind: "sticker", stickerPack: pack, stickerIndex: index, replyTo: replyPayload() });
      setReply(null);
    } catch (err) {
      toast("error", err instanceof MApiError ? err.message : "Не удалось отправить стикер");
    }
  };

  const failUpload = (tempId: string, err: unknown, again: () => void) => {
    toast("error", err instanceof MApiError ? err.message : "Не удалось загрузить файл");
    patchPending(tempId, { status: "failed", net: !(err instanceof MApiError), retry: again, discard: () => setPending((l) => l.filter((x) => x.tempId !== tempId)) });
  };

  const sendMedia = async (files: File[], caption: string) => {
    const valid = files.filter((f) => {
      const isVideo = f.type.startsWith("video/");
      if (isVideo) {
        toast("info", "Видео можно отправить только видеокружком (кнопка микрофона → камера)");
        return false;
      }
      const limit = 15;
      if (f.size > limit * 1024 * 1024) {
        toast("error", `«${f.name}» слишком большой (максимум ${limit} МБ)`);
        return false;
      }
      return true;
    });
    if (valid.length === 0) return;
    const tempId = addPending({ kind: "image", text: caption, progress: 0 });
    const rep = replyPayload();
    setReply(null);
    const run = async () => {
      patchPending(tempId, { status: "sending", progress: 0, net: false });
      try {
        const done = await Promise.all(
          valid.map(async (f, i) => {
            const [up, dims] = await Promise.all([
              mUpload(f, "image", { onProgress: (p) => patchPending(tempId, { progress: p * 0.95 }) }),
              readDims(f),
            ]);
            return { url: up.url, width: up.width ?? dims.width, height: up.height ?? dims.height, i };
          })
        );
        const urls = done.sort((a, b) => a.i - b.i).map((d) => d.url);
        send(tempId, {
          kind: "image",
          text: caption || undefined,
          ...(urls.length === 1 ? { mediaUrl: urls[0] } : { mediaUrls: urls, mediaUrl: urls[0] }),
          width: done[0].width,
          height: done[0].height,
          replyTo: rep,
        });
      } catch (err) {
        failUpload(tempId, err, run);
      }
    };
    run();
  };

  const sendFile = async (file: File) => {
    if (file.size > 25 * 1024 * 1024) return toast("error", "Файл слишком большой (максимум 25 МБ)");
    const tempId = addPending({ kind: "file", text: file.name, progress: 0 });
    const rep = replyPayload();
    setReply(null);
    const run = async () => {
      patchPending(tempId, { status: "sending", progress: 0, net: false });
      try {
        const up = await mUpload(file, "file", { fileName: file.name, onProgress: (p) => patchPending(tempId, { progress: p * 0.95 }) });
        send(tempId, { kind: "file", mediaUrl: up.url, text: file.name, replyTo: rep });
      } catch (err) {
        failUpload(tempId, err, run);
      }
    };
    run();
  };

  const sendVoice = async (a: RecordedAudio) => {
    const tempId = addPending({ kind: "voice", duration: a.duration, waveform: a.waveform, progress: 0 });
    const rep = replyPayload();
    setReply(null);
    const run = async () => {
      patchPending(tempId, { status: "sending", progress: 0, net: false });
      try {
        const up = await mUpload(a.blob, "voice", { duration: a.duration, fileName: `voice.${extFromMime(a.mime)}`, onProgress: (p) => patchPending(tempId, { progress: p * 0.95 }) });
        send(tempId, { kind: "voice", mediaUrl: up.url, duration: Math.round(a.duration), waveform: a.waveform.map((v) => Math.round(v * 100) / 100), replyTo: rep });
      } catch (err) {
        failUpload(tempId, err, run);
      }
    };
    run();
  };

  const sendVideoNote = async (v: RecordedVideo) => {
    const tempId = addPending({ kind: "videoNote", duration: v.duration, progress: 0 });
    const rep = replyPayload();
    setReply(null);
    const run = async () => {
      patchPending(tempId, { status: "sending", progress: 0, net: false });
      try {
        const up = await mUpload(v.blob, "videoNote", { duration: v.duration, fileName: `note.${extFromMime(v.mime)}`, onProgress: (p) => patchPending(tempId, { progress: p * 0.9 }) });
        send(tempId, { kind: "videoNote", mediaUrl: up.url, duration: Math.round(v.duration), replyTo: rep });
      } catch (err) {
        failUpload(tempId, err, run);
      }
    };
    run();
  };

  const saveEdit = async (msgId: string, text: string) => {
    setEditing(null);
    try {
      await mApi("edit", { chatId: chat.id, msgId, text });
    } catch (err) {
      toast("error", err instanceof MApiError ? err.message : "Не удалось изменить сообщение");
    }
  };

  // ---- действия над сообщениями ----
  const react = async (msg: MMessage, emoji: string) => {
    try {
      await mApi("react", { chatId: chat.id, msgId: msg.id, emoji });
    } catch (err) {
      toast("error", err instanceof MApiError ? err.message : "Не удалось поставить реакцию");
    }
  };

  const pinned = (chat.pinnedMessageIds ?? []).filter(Boolean);
  const togglePin = async (msg: MMessage) => {
    try {
      await mApi("pin", { chatId: chat.id, msgId: msg.id, pinned: !pinned.includes(msg.id) });
    } catch (err) {
      toast("error", err instanceof MApiError ? err.message : "Не удалось закрепить");
    }
  };

  const doDelete = async (list: MMessage[], forAll: boolean) => {
    setDeleteMsgs(null);
    setSelection(null);
    const results = await Promise.allSettled(list.map((m) => mApi("delete", { chatId: chat.id, msgId: m.id, forAll })));
    const bad = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    if (bad) toast("error", bad.reason instanceof MApiError ? bad.reason.message : "Не все сообщения удалось удалить");
  };

  const copyText = async (list: MMessage[]) => {
    const t = list.map((m) => m.text ?? "").filter(Boolean).join("\n");
    if (!t) return toast("info", "В этом сообщении нет текста");
    try {
      await navigator.clipboard.writeText(t);
      toast("success", "Скопировано");
    } catch {
      toast("error", "Не удалось скопировать");
    }
  };

  const startReply = (m: MMessage) => {
    setEditing(null);
    const photo = m.kind === "image" ? (m.mediaUrls?.[0] ?? m.mediaUrl) : undefined;
    const thumb = m.kind === "sticker" ? m.sticker?.preview : photo && !isVideoUrl(photo) ? photo : undefined;
    setReply({
      msgId: m.id, from: m.from, name: m.from === me ? "Вы" : accountsAll[m.from]?.displayName ?? "Сообщение",
      preview: m.kind === "sticker" ? `${m.sticker?.emoji ?? "🖼"} Стикер` : previewText(m.kind, m.text) || "Сообщение", thumb,
    });
  };

  // переход к сообщению из цитаты: если оно выше загруженной истории — подгружаем страницы, пока не найдём (до 15 раз)
  const hasMoreRef = useRef(hasMore);
  hasMoreRef.current = hasMore;
  const jumpTo = useCallback(
    async (msgId: string) => {
      const find = () => scrollRef.current?.querySelector(`[data-mid="${CSS.escape(msgId)}"]`) ?? null;
      let el = find();
      let tries = 0;
      if (!el && hasMoreRef.current) toast("info", "Ищу сообщение…");
      while (!el && hasMoreRef.current && tries < 15) {
        await loadMore();
        await new Promise((r) => setTimeout(r, 160));
        el = find();
        tries++;
      }
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        setHighlightId(msgId);
        setTimeout(() => setHighlightId(null), 1400);
      } else toast("info", "Сообщение не найдено — возможно, оно удалено");
    },
    [loadMore, toast]
  );

  const chatSetting = async (patch: Record<string, unknown>) => {
    try {
      await mApi("chat-settings", { chatId: chat.id, ...patch });
    } catch (err) {
      toast("error", err instanceof MApiError ? err.message : "Не удалось применить настройку");
    }
  };

  const leaveChat = async () => {
    if (!confirm(chat.type === "channel" ? "Отписаться от канала?" : "Покинуть группу?")) return;
    try {
      await mApi("chats/members", { chatId: chat.id, remove: [me] });
      onBack();
    } catch (err) {
      toast("error", err instanceof MApiError ? err.message : "Не удалось выйти");
    }
  };

  // ---- подготовка списка ----
  const mediaItems: ViewerItem[] = useMemo(() => {
    const out: ViewerItem[] = [];
    messages.forEach((m) => {
      if (m.kind !== "image" || m.deletedForAll) return;
      const urls = m.mediaUrls?.length ? m.mediaUrls : m.mediaUrl ? [m.mediaUrl] : [];
      urls.forEach((u) => out.push({ url: u, video: isVideoUrl(u) }));
    });
    return out;
  }, [messages]);

  const openMedia = (url: string) => {
    const idx = mediaItems.findIndex((i) => i.url === url);
    setViewer({ items: mediaItems, start: Math.max(0, idx) });
  };

  const isRead = (m: MMessage) => {
    if (saved) return true;
    const others = chat.members.filter((u) => u !== me);
    if (others.length === 0) return true;
    // в группах считаем прочитанным, когда прочитал хотя бы один; в личных — собеседник
    return chat.type === "dm" ? (chat.readBy?.[others[0]] ?? 0) >= m.createdAt : others.some((u) => (chat.readBy?.[u] ?? 0) >= m.createdAt);
  };

  // плашки, чьё настоящее сообщение уже пришло, скрываем (а ключ строки берём от плашки — без перерисовки)
  const realIds = new Set(messages.map((m) => m.id));
  const serverToTemp = new Map<string, string>();
  pending.forEach((p) => p.serverId && serverToTemp.set(p.serverId, p.tempId));
  const visiblePending = pending.filter((p) => !(p.serverId && realIds.has(p.serverId)));
  const pendingAsMessages: { msg: MMessage; pending: MPending }[] = visiblePending.map((p) => ({
    pending: p,
    msg: { id: p.tempId, from: me, kind: p.kind, text: p.text, mediaUrl: p.mediaUrl, duration: p.duration, waveform: p.waveform, createdAt: p.createdAt, reactions: {} },
  }));

  const rows: { msg: MMessage; pending?: MPending }[] = [...messages.map((m) => ({ msg: m })), ...pendingAsMessages];

  // анимация появления — только у НОВЫХ строк (не у истории при открытии чата)
  const knownRows = useRef<Set<string>>(new Set());
  const rowsReady = useRef(false);
  useEffect(() => {
    knownRows.current = new Set();
    rowsReady.current = false;
  }, [chat.id]);
  useEffect(() => {
    if (loading) return;
    rows.forEach((r) => {
      knownRows.current.add(r.msg.id);
      const k = serverToTemp.get(r.msg.id);
      if (k) knownRows.current.add(k);
    });
    rowsReady.current = true;
  });

  const selecting = selection !== null;
  const toggleSelect = (id: string) =>
    setSelection((s) => {
      const next = new Set(s ?? []);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next.size === 0 ? null : next;
    });

  const selectedMsgs = selecting ? messages.filter((m) => selection!.has(m.id)) : [];

  // «Сохранить»: переслать в Избранное (чат с самим собой), как в Telegram
  const saveToFavorites = async (ids: string[]) => {
    try {
      const r = await mApi<{ chatId: string }>("chats", { type: "dm", memberHandles: [myAccount.handle] });
      await mApi("forward", { fromChatId: chat.id, msgIds: ids, toChatIds: [r.chatId] });
      setSelection(null);
      toast("success", ids.length > 1 ? `Сохранено в Избранное: ${ids.length} 🔖` : "Сохранено в Избранное 🔖");
    } catch (err) {
      toast("error", err instanceof MApiError ? err.message : "Не удалось сохранить");
    }
  };

  // ---- меню сообщения ----
  const menuItems = (m: MMessage) => {
    const mine = m.from === me;
    const isPinned = pinned.includes(m.id);
    return [
      { label: "Ответить", icon: <CornerUpLeft size={20} />, onPress: () => startReply(m), hidden: !canPost || !!m.deletedForAll },
      { label: "Копировать", icon: <Copy size={20} />, onPress: () => copyText([m]), hidden: !m.text || !!chat.noForwards },
      { label: "Изменить", icon: <Pencil size={20} />, onPress: () => { setReply(null); setEditing({ msgId: m.id, text: m.text ?? "" }); }, hidden: !mine || m.kind !== "text" || !!m.deletedForAll },
      { label: isPinned ? "Открепить" : "Закрепить", icon: isPinned ? <PinOff size={20} /> : <Pin size={20} />, onPress: () => togglePin(m), hidden: chat.type !== "dm" && !isAdmin },
      { label: "Переслать", icon: <Forward size={20} />, onPress: () => setForwardIds([m.id]), hidden: !!m.deletedForAll || !!chat.noForwards },
      { label: "Сохранить", icon: <Bookmark size={20} />, onPress: () => saveToFavorites([m.id]), hidden: saved || !!m.deletedForAll || !!chat.noForwards },
      { label: "Выбрать", icon: <CheckSquare size={20} />, onPress: () => setSelection(new Set([m.id])) },
      { label: "Удалить", icon: <Trash2 size={20} />, danger: true, onPress: () => setDeleteMsgs([m]) },
    ];
  };

  const currentPinId = pinned.length ? pinned[Math.min(pinIndex, pinned.length - 1)] : null;
  const pinnedMsg = currentPinId ? messages.find((m) => m.id === currentPinId) : null;

  const muteOptions = [
    { label: "На 1 час", ms: 3_600_000 },
    { label: "На 8 часов", ms: 8 * 3_600_000 },
    { label: "На 2 дня", ms: 2 * 86_400_000 },
    { label: "Навсегда", ms: 0 },
  ];

  // актуальные обработчики для мемоизированных строк (см. MessageRow): строки зовут их через ref и не устаревают
  const H = useRef<any>({});
  H.current = { react, startReply, setMenuMsg, toggleSelect, jumpTo, openMedia, setStickerPack, openHandle };
  return (
    <div className="flex flex-col h-full relative" style={{ background: "var(--mx-bg)" }}>
      {/* ---- шапка ---- */}
      <div className="mx-chat-head mx-chat-head-tg mx-safe-top shrink-0 z-10">
        {selecting ? (
          <div className="h-14 flex items-center px-3 gap-2">
            <button onClick={() => setSelection(null)} className="p-2" aria-label="Отмена"><X size={22} /></button>
            <p className="font-semibold flex-1">{selection!.size} {plural(selection!.size, "сообщение", "сообщения", "сообщений")}</p>
            <button onClick={() => copyText(selectedMsgs)} className="p-2.5" aria-label="Копировать"><Copy size={21} /></button>
            {!saved && !chat.noForwards && <button onClick={() => saveToFavorites(selectedMsgs.map((m) => m.id))} className="p-2.5" aria-label="Сохранить в Избранное"><Bookmark size={21} /></button>}
            <button onClick={() => setForwardIds(selectedMsgs.map((m) => m.id))} className="p-2.5" aria-label="Переслать"><Forward size={21} /></button>
            <button onClick={() => setDeleteMsgs(selectedMsgs)} className="p-2.5" style={{ color: "var(--mx-danger)" }} aria-label="Удалить"><Trash2 size={21} /></button>
          </div>
        ) : (
          <div className="flex items-center gap-2 px-3 pt-1 pb-2">
            <button onClick={onBack} className="min-[900px]:hidden mx-pill-btn w-11 h-11 shrink-0" aria-label="Назад"><ChevronLeft size={26} /></button>
            <button onClick={() => setInfo(true)} className="mx-pill-btn flex-1 min-w-0 h-12 px-4 mx-auto" style={{ maxWidth: 360, flex: "1 1 auto" }}>
              <div className="min-w-0 text-center">
                <p className="font-bold truncate flex items-center justify-center gap-1 text-[16.5px] leading-tight">
                  {title}
                  <VerifyMark acc={chat.type === "dm" ? peer : chat} size={16} /><TagChip acc={chat.type === "dm" ? peer : chat} />{chat.type === "dm" && <StatusBadge acc={peer} />}
                  {chat.fed?.peer === "notify" && <NotifyChip />}
                  {chat.type === "dm" && <StreakBadge count={chat.streak?.count ?? 0} size={14} />}
                  {muted && <BellOff size={13} className="mx-muted shrink-0" />}
                </p>
                <p className="text-[12.5px] truncate leading-tight flex items-center gap-1.5" style={{ color: typingNames.length || online ? "var(--mx-accent)" : "var(--mx-muted)" }}>
                  {typingNames.length > 0 && <TypingDots />}
                  <span className="truncate">{typingNames.length > 0 ? status.replace("…", "") : status}</span>
                </p>
              </div>
            </button>
            <button onClick={() => setInfo(true)} className="shrink-0 rounded-full overflow-hidden" aria-label="Профиль" style={{ border: "2px solid rgba(255,255,255,0.18)" }}>
              <Avatar src={photo} name={title} seed={chat.type === "dm" ? peerUid(chat, me) : chat.id} size={44} online={online} notify={chat.fed?.peer === "notify"}>{saved ? "🔖" : undefined}</Avatar>
            </button>
            {canCall && (
              <button onClick={() => call.start(chat.id)} disabled={call.busy} className="mx-pill-btn w-11 h-11 shrink-0 disabled:opacity-50" aria-label="Позвонить"><Phone size={20} /></button>
            )}
            <button onClick={() => setHeaderMenu(true)} className="mx-pill-btn w-11 h-11 shrink-0" aria-label="Меню"><MoreVertical size={21} /></button>
          </div>
        )}
        {pinnedMsg || currentPinId ? (
          <button
            onClick={() => {
              jumpTo(currentPinId!);
              setPinIndex((i) => (i + 1) % pinned.length);
            }}
            className="w-full flex items-center gap-3 px-4 py-1.5 text-left"
            style={{ borderTop: "1px solid var(--mx-line)" }}
          >
            <div className="flex flex-col gap-[2px] self-stretch py-0.5">
              {pinned.slice(0, 4).map((id, i) => (
                <span key={id} className="w-[3px] flex-1 rounded-full" style={{ background: i === Math.min(pinIndex, pinned.length - 1) ? "var(--mx-accent)" : "var(--mx-line)" }} />
              ))}
            </div>
            <div className="min-w-0 flex-1 text-[13px]">
              <p className="font-semibold" style={{ color: "var(--mx-accent)" }}>Закреплённое сообщение{pinned.length > 1 ? ` #${Math.min(pinIndex, pinned.length - 1) + 1}` : ""}</p>
              <p className="truncate mx-muted">{pinnedMsg ? previewText(pinnedMsg.kind, pinnedMsg.text) || "Сообщение" : "Нажми, чтобы перейти"}</p>
            </div>
            <Pin size={16} className="mx-muted shrink-0" />
          </button>
        ) : null}
      </div>

      {/* ---- сообщения ---- */}
      <div ref={scrollRef} onScroll={onScroll} className={`mx-scroll mx-chat-wall flex-1 min-h-0 py-2 relative ${wallpaperClass(wallpaper)} ${scrolling ? "mx-scrolling" : ""}`}>
        {hasMore && <div className="flex justify-center py-3"><Spinner size={18} /></div>}
        {loading && messages.length === 0 && (
          <div className="px-3 pt-4 space-y-2.5">
            {[["in", 58], ["in", 36], ["out", 46], ["in", 70], ["out", 30], ["out", 52]].map(([side, w], i) => (
              <div key={i} className={`flex ${side === "out" ? "justify-end" : "justify-start"}`}>
                <div className="mx-skel rounded-[18px]" style={{ width: `${w}%`, height: 38 + (i % 3) * 8, animationDelay: `${i * 90}ms` }} />
              </div>
            ))}
          </div>
        )}
        {!loading && rows.length === 0 && (
          chat.type === "dm" && !saved ? (
            <EmptyChatGreeting canSend={canPost} onSend={sendSticker} />
          ) : (
            <div className="h-full flex items-center justify-center px-8 text-center mx-muted text-[14px]">
              {chat.type === "channel" ? "В канале пока нет публикаций." : "Сообщений пока нет. Напиши первым."}
            </div>
          )
        )}
        {(() => {
          type RowMeta = { msg: MMessage; pend?: MPending; sameAsPrev: boolean; sameAsNext: boolean; rowKey: string; isNewRow: boolean; newDay: boolean };
          const rowMeta: RowMeta[] = rows.map(({ msg, pending: pend }, i) => {
            const prev = rows[i - 1]?.msg;
            const next = rows[i + 1]?.msg;
            const newDay = !prev || !sameDay(prev.createdAt, msg.createdAt);
            const sameAsPrev = !!prev && prev.from === msg.from && !newDay && prev.kind !== "system" && msg.createdAt - prev.createdAt < 5 * 60_000;
            const sameAsNext = !!next && next.from === msg.from && sameDay(next.createdAt, msg.createdAt) && next.kind !== "system" && next.createdAt - msg.createdAt < 5 * 60_000;
            const rowKey = serverToTemp.get(msg.id) ?? msg.id;
            const isNewRow = rowsReady.current && !knownRows.current.has(msg.id) && !knownRows.current.has(rowKey);
            return { msg, pend, sameAsPrev, sameAsNext, rowKey, isNewRow, newDay };
          });
          const dayGroups: { key: string; label: string; items: RowMeta[] }[] = [];
          rowMeta.forEach((r) => {
            if (r.newDay || dayGroups.length === 0) dayGroups.push({ key: `day-${r.rowKey}`, label: dayLabel(r.msg.createdAt, now), items: [] });
            dayGroups[dayGroups.length - 1].items.push(r);
          });
          return dayGroups.map((g) => (
            <div key={g.key}>
              <div className="mx-sticky-date"><span className="mx-sticky-date-pill text-[12.5px] px-3 py-1 rounded-full mx-glass font-medium">{g.label}</span></div>
              {g.items.map((r) => (
                <div key={r.rowKey} className={r.isNewRow ? "mx-msg-in" : undefined}>
                  {dividerId === r.msg.id && (
                    <div className="flex items-center gap-3 px-4 my-2">
                      <span className="flex-1 h-px" style={{ background: "var(--mx-accent)", opacity: 0.4 }} />
                      <span className="text-[12.5px] font-medium px-3 py-1 rounded-full" style={{ background: "var(--mx-surface)", color: "var(--mx-accent)" }}>Новые сообщения</span>
                      <span className="flex-1 h-px" style={{ background: "var(--mx-accent)", opacity: 0.4 }} />
                    </div>
                  )}
                  <MessageRow
                    msg={r.msg}
                    pending={r.pend}
                    me={me}
                    chatType={chat.type}
                    accounts={accountsAll}
                    chatId={chat.id}
                    showAuthor={!r.sameAsPrev}
                    isLastInGroup={!r.sameAsNext}
                    read={isRead(r.msg)}
                    selecting={selecting}
                    selected={!!selection?.has(r.msg.id)}
                    highlight={highlightId === r.msg.id}
                    onOpenMedia={(u) => H.current.openMedia(u)}
                    onOpenStickerPack={(s) => H.current.setStickerPack(s)}
                    onOpenHandle={(h) => H.current.openHandle(h)}
                    onSwipeReply={canPost && !r.pend && !r.msg.deletedForAll && r.msg.kind !== "system" ? () => H.current.startReply(r.msg) : undefined}
                    onJumpTo={(id) => H.current.jumpTo(id)}
                    onReact={(e) => H.current.react(r.msg, e)}
                    onMenu={() => !r.pend && H.current.setMenuMsg(r.msg)}
                    onToggleSelect={() => H.current.toggleSelect(r.msg.id)}
                    onDoubleTap={() => !r.pend && !r.msg.deletedForAll && H.current.react(r.msg, DOUBLE_TAP_REACTION)}
                  />
                </div>
              ))}
            </div>
          ));
        })()}
      </div>

      {showDown && (
        <button
          onClick={() => scrollToBottom(true)}
          className="absolute right-3 z-10 w-11 h-11 rounded-full flex items-center justify-center mx-glass mx-pop"
          style={{ bottom: 78 + (reply || editing ? 52 : 0) }}
          aria-label="Вниз"
        >
          <ChevronDown size={22} />
          {unreadNew > 0 && <span className="mx-badge absolute -top-2 -right-1">{unreadNew > 99 ? "99+" : unreadNew}</span>}
        </button>
      )}

      {chat.type === "dm" && peer && (peer.plusUntil ?? 0) > Date.now() && (peer.messagePrice ?? 0) > 0 && !chat.freeFor?.includes(me) && (
        <div className="shrink-0 text-center text-[13px] px-4 py-1.5" style={{ background: "var(--mx-bg)", color: "#ffb400", borderTop: "1px solid var(--mx-line)" }}>
          💫 Сообщение этому человеку стоит {peer.messagePrice} 🪙 — они уйдут на его баланс
        </div>
      )}
      {(() => {
        const last = messages[messages.length - 1];
        const kb = last && (last.from === "velox_dating" || last.from === "miligram_ai" || last.from.startsWith("bot_")) ? last.kb : undefined;
        if (!kb?.length) return null;
        return (
          <div className="mx-kbgrid shrink-0" style={{ background: "var(--mx-bg)" }}>
            {kb.map((label) => (
              <button key={label} onClick={() => sendText(label)} className="mx-kbbtn">{label}</button>
            ))}
          </div>
        );
      })()}

      {isBotPeer && !messages.some((m) => m.from === me) ? (
        <div className="mx-safe-bottom shrink-0 px-3 pt-2 pb-3" style={{ background: "var(--mx-bg)" }}>
          <button onClick={() => sendText("/start")} className="mx-start-btn">СТАРТ</button>
        </div>
      ) : chat.type === "channel" && !isAdmin && !chat.service && !chat.banned?.includes(me) ? (
        <div className="mx-safe-bottom shrink-0" style={{ background: "var(--mx-bg)", borderTop: "1px solid var(--mx-line)" }}>
          <button onClick={() => (muted ? chatSetting({ muted: false, mutedUntil: 0 }) : setMuteMenu(true))} className="w-full h-12 text-[16px] font-medium flex items-center justify-center gap-2" style={{ color: "var(--mx-accent)" }}>
            {muted ? <Bell size={19} /> : <BellOff size={19} />}{muted ? "Включить звук" : "Отключить звук"}
          </button>
        </div>
      ) : (
      <>
      {canSchedule && schedCount > 0 && (
        <button type="button" className="mx-sched-chip" onClick={() => { setSchedText(""); setSchedOpen(true); }}>
          <AlarmClock size={15} /> Запланировано: {schedCount}
        </button>
      )}
      <Composer
        onSchedule={canSchedule ? (t) => { setSchedText(t); setSchedOpen(true); } : undefined}
        clearToken={clearToken}
        chatId={chat.id}
        disabledReason={blockedReason}
        reply={reply}
        editing={editing}
        onCancelReply={() => setReply(null)}
        onJumpReply={() => reply && jumpTo(reply.msgId)}
        onCancelEdit={() => setEditing(null)}
        onSendText={sendText}
        commands={botCmds}
        onSendSticker={sendSticker}
        mentionables={chat.type === "group" ? (chat.members.filter((u) => u !== me).map((u) => accountsAll[u]).filter(Boolean) as MAccount[]) : []}
        onSaveEdit={saveEdit}
        onSendMedia={sendMedia}
        onSendFile={sendFile}
        onSendVoice={sendVoice}
        onSendVideoNote={sendVideoNote}
        onTyping={sendTyping}
      />
      </>
      )}

      <ScheduleSheet
        open={schedOpen}
        onClose={() => setSchedOpen(false)}
        chatId={chat.id}
        text={schedText}
        replyTo={reply?.msgId}
        onScheduled={() => { setClearToken((n) => n + 1); setReply(null); }}
        onChanged={setSchedCount}
      />

      {/* ---- меню сообщения ---- */}
      <Sheet open={!!menuMsg} onClose={() => setMenuMsg(null)}>
        {menuMsg && (
          <>
            {!menuMsg.deletedForAll && (
              <div className="flex gap-1 px-4 pt-2 pb-3 overflow-x-auto mx-noscrollbar">
                {QUICK_REACTIONS.map((e) => (
                  <button key={e} onClick={() => { react(menuMsg, e); setMenuMsg(null); }} className="text-[28px] w-12 h-12 rounded-full shrink-0 flex items-center justify-center active:scale-90 transition-transform" style={{ background: menuMsg.reactions?.[e]?.includes(me) ? "var(--mx-surface2)" : "transparent" }}>
                    {e}
                  </button>
                ))}
              </div>
            )}
            <MenuList items={menuItems(menuMsg)} onDone={() => setMenuMsg(null)} />
          </>
        )}
      </Sheet>

      {/* ---- удаление ---- */}
      <Sheet open={!!deleteMsgs} onClose={() => setDeleteMsgs(null)} title={deleteMsgs && deleteMsgs.length > 1 ? `Удалить ${deleteMsgs.length} сообщ.?` : "Удалить сообщение?"}>
        {deleteMsgs && (
          <MenuList
            onDone={() => {}}
            items={[
              { label: "Удалить у всех", icon: <Trash2 size={20} />, danger: true, hidden: !(deleteMsgs.every((m) => m.from === me) || isAdmin), onPress: () => doDelete(deleteMsgs, true) },
              { label: "Удалить у меня", icon: <Trash2 size={20} />, danger: true, onPress: () => doDelete(deleteMsgs, false) },
              { label: "Отмена", icon: <X size={20} />, onPress: () => setDeleteMsgs(null) },
            ]}
          />
        )}
      </Sheet>

      {/* ---- меню чата ---- */}
      {chat.type === "dm" && peer && <GiftShopSheet open={giftOpen} onClose={() => setGiftOpen(false)} toUid={peer.uid} toName={peer.displayName} me={me} />}
      <Sheet open={headerMenu} onClose={() => setHeaderMenu(false)}>
        <MenuList
          onDone={() => setHeaderMenu(false)}
          items={[
            { label: "Информация", icon: <Info size={20} />, onPress: () => setInfo(true) },
            { label: "Подарить подарок", icon: <Gift size={20} />, hidden: chat.type !== "dm" || saved || peer?.uid === "velox_dating" || peer?.uid === "miligram_ai", onPress: () => setGiftOpen(true) },
            { label: "Запустить розыгрыш", icon: <Gift size={20} />, hidden: chat.type === "dm" || !isAdmin || !!chat.service, onPress: () => setGwOpen(true) },
            { label: "Поиск по сообщениям", icon: <Search size={20} />, onPress: () => { setSearchQ(""); setSearchOpen(true); } },
            { label: userChat?.pinned ? "Открепить чат" : "Закрепить чат", icon: userChat?.pinned ? <PinOff size={20} /> : <Pin size={20} />, onPress: () => chatSetting({ pinned: !userChat?.pinned }) },
            muted
              ? { label: "Включить звук", icon: <Bell size={20} />, onPress: () => chatSetting({ muted: false, mutedUntil: 0 }) }
              : { label: "Без звука", icon: <BellOff size={20} />, onPress: () => setMuteMenu(true) },
            { label: userChat?.archived ? "Вернуть из архива" : "В архив", icon: <Archive size={20} />, onPress: () => { chatSetting({ archived: !userChat?.archived }); if (!userChat?.archived) onBack(); } },
            { label: chat.type === "channel" ? "Отписаться" : "Покинуть группу", icon: <LogOut size={20} />, danger: true, hidden: chat.type === "dm", onPress: leaveChat },
          ]}
        />
      </Sheet>
      {chat.type !== "dm" && isAdmin && <GiveawaySheet open={gwOpen} onClose={() => setGwOpen(false)} chatId={chat.id} me={me} />}
      <Sheet open={muteMenu} onClose={() => setMuteMenu(false)} title="Отключить уведомления">
        <MenuList
          onDone={() => setMuteMenu(false)}
          items={muteOptions.map((o) => ({ label: o.label, icon: <BellOff size={20} />, onPress: () => chatSetting({ muted: true, mutedUntil: o.ms ? Date.now() + o.ms : 0 }) }))}
        />
      </Sheet>

      <Sheet open={searchOpen} onClose={() => setSearchOpen(false)} title="Поиск в чате" full>
        <div className="px-4 pb-2">
          <div className="flex items-center gap-2 rounded-xl px-3 h-10" style={{ background: "var(--mx-surface2)" }}>
            <Search size={17} className="mx-muted" />
            <input value={searchQ} onChange={(e) => setSearchQ(e.target.value)} placeholder="Что искать?" className="bg-transparent outline-none flex-1 text-[16px]" autoFocus />
            {searching && <Spinner size={16} />}
          </div>
        </div>
        <div className="pb-8">
          {searchQ.trim().length >= 2 && !searching && searchRes.length === 0 && <p className="mx-muted text-center py-8">Ничего не найдено в недавней истории</p>}
          {searchRes.map((m) => (
            <button key={m.id} onClick={() => { setSearchOpen(false); setTimeout(() => jumpTo(m.id), 250); }} className="w-full text-left px-5 py-2.5 active:bg-white/5">
              <p className="text-[13px]" style={{ color: "var(--mx-accent)" }}>{accountsAll[m.from]?.displayName ?? "Участник"} · {dayLabel(m.createdAt, now)} {formatTime(m.createdAt)}</p>
              <p className="text-[15px] line-clamp-2">{previewText(m.kind, m.text)}</p>
            </button>
          ))}
        </div>
      </Sheet>

      <StickerPackSheet slug={stickerPack} onClose={() => setStickerPack(null)} />

      <ForwardSheet
        open={!!forwardIds}
        onClose={() => setForwardIds(null)}
        chats={allChats}
        me={me}
        currentChatId={chat.id}
        onForward={async (toChatIds) => {
          const ids = forwardIds!;
          setForwardIds(null);
          setSelection(null);
          try {
            await mApi("forward", { fromChatId: chat.id, msgIds: ids, toChatIds });
            toast("success", "Переслано");
            if (toChatIds.length === 1 && toChatIds[0] !== chat.id) onOpenChat(toChatIds[0]);
          } catch (err) {
            toast("error", err instanceof MApiError ? err.message : "Не удалось переслать");
          }
        }}
      />

      <ChatInfoSheet open={info} onClose={() => setInfo(false)} chat={chat} me={me} accounts={accountsAll} peer={peer} isAdmin={isAdmin} onLeave={leaveChat} messages={allMessages} muted={muted} onToggleMute={() => (muted ? chatSetting({ muted: false, mutedUntil: 0 }) : setMuteMenu(true))} onSearch={() => { setSearchQ(""); setSearchOpen(true); }} />

      {viewer && <ImageViewer items={viewer.items} start={viewer.start} onClose={() => setViewer(null)} />}
    </div>
  );
}
