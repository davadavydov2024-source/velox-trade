/**
 * Сквозное шифрование секретных чатов (браузер). Только стандартный Web Crypto — собственной криптографии нет:
 *   ECDH P-256 (ключи на устройстве, приватный — неизвлекаемый) -> HKDF-SHA256 (salt = chatId) -> AES-256-GCM.
 * Приватный ключ каждого секретного чата живёт в IndexedDB ЭТОГО устройства и не покидает его, поэтому
 * чат читается только на устройстве, где он создан/принят. Потеряешь данные браузера — потеряешь переписку.
 */
import { Sealed, canonicalPub } from "@/lib/messenger/e2eShared";

const DB_NAME = "miligram-e2e";
const KEYS = "keys"; // { chatId, priv: CryptoKey, pub: string }
const PINS = "pins"; // { chatId, peerPub: string } — «запомнили ключ собеседника» (TOFU)

export const e2eSupported = (): boolean => typeof window !== "undefined" && !!window.crypto?.subtle && !!window.indexedDB;

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(KEYS)) d.createObjectStore(KEYS, { keyPath: "chatId" });
      if (!d.objectStoreNames.contains(PINS)) d.createObjectStore(PINS, { keyPath: "chatId" });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await idb();
  return new Promise<T>((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => { d.close(); resolve(req.result); };
    t.onerror = () => { d.close(); reject(t.error); };
    t.onabort = () => { d.close(); reject(t.error); };
  });
}

const enc = (s: string) => new TextEncoder().encode(s);
const toB64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(u.subarray(i, i + 0x8000))); return btoa(s); };
/** Разные версии TypeScript по-разному типизируют буферы Web Crypto — приводим явно. */
const bs = (u: Uint8Array) => u as unknown as BufferSource;
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Новая пара ключей для секретного чата. Приватный ключ неизвлекаем — даже скрипт на странице не сможет его прочитать. */
export async function generateChatKey(): Promise<{ priv: CryptoKey; pubStr: string }> {
  const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const pubStr = canonicalPub(jwk);
  if (!pubStr) throw new Error("Не удалось создать ключ шифрования");
  return { priv: kp.privateKey, pubStr };
}

export const saveChatKey = (chatId: string, priv: CryptoKey, pub: string) => run(KEYS, "readwrite", (s) => s.put({ chatId, priv, pub }));
export const deleteChatKey = (chatId: string) => run(KEYS, "readwrite", (s) => s.delete(chatId));
export async function loadChatKey(chatId: string): Promise<{ priv: CryptoKey; pub: string } | null> {
  const rec = await run<{ priv: CryptoKey; pub: string } | undefined>(KEYS, "readonly", (s) => s.get(chatId));
  return rec ? { priv: rec.priv, pub: rec.pub } : null;
}

/** Запоминает ключ собеседника при первом открытии чата; потом сообщает, если он вдруг изменился (подмена). */
export async function checkPin(chatId: string, peerPub: string): Promise<"new" | "same" | "changed"> {
  const rec = await run<{ peerPub: string } | undefined>(PINS, "readonly", (s) => s.get(chatId));
  if (!rec) {
    await run(PINS, "readwrite", (s) => s.put({ chatId, peerPub }));
    return "new";
  }
  return rec.peerPub === peerPub ? "same" : "changed";
}

const sessions = new Map<string, CryptoKey>();

/** Общий ключ чата (AES-GCM) из моего приватного и публичного ключа собеседника. */
export async function getSession(chatId: string, priv: CryptoKey, myPubStr: string, peerPubStr: string): Promise<CryptoKey> {
  const cacheKey = `${chatId}|${myPubStr}|${peerPubStr}`; // в ключе кэша — обе стороны, иначе чужой ключ мог бы получить чужую сессию
  const hit = sessions.get(cacheKey);
  if (hit) return hit;
  const peer = await crypto.subtle.importKey("jwk", JSON.parse(peerPubStr), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, priv, 256);
  const hk = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  const aes = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: bs(enc(chatId)), info: bs(enc("miligram-e2e-v1")) },
    hk,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  sessions.set(cacheKey, aes);
  return aes;
}

// AAD привязывает шифртекст к чату и отправителю: сообщение нельзя «перенести» в другой чат или выдать за чужое.
const aad = (chatId: string, from: string) => enc(`${chatId}|${from}|1`);

/** Шифрует текст. Длина дополняется до кратной 64 байтам, чтобы шифртекст не выдавал точную длину сообщения. */
export async function sealText(session: CryptoKey, chatId: string, from: string, text: string): Promise<Sealed> {
  const body = JSON.stringify({ t: text });
  const pad = (64 - (enc(body).length % 64)) % 64;
  const plain = enc(pad ? body.slice(0, -1) + `,"p":"${" ".repeat(Math.max(0, pad - 7))}"}` : body);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: bs(iv), additionalData: bs(aad(chatId, from)) }, session, bs(plain));
  return { v: 1, iv: toB64(iv), ct: toB64(new Uint8Array(ct)) };
}

/** Расшифровывает; null — если ключ не тот, сообщение подделано или повреждено. */
export async function openText(session: CryptoKey, chatId: string, from: string, s: Sealed): Promise<string | null> {
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bs(fromB64(s.iv)), additionalData: bs(aad(chatId, from)) }, session, bs(fromB64(s.ct)));
    const obj = JSON.parse(new TextDecoder().decode(plain));
    return typeof obj?.t === "string" ? obj.t : null;
  } catch {
    return null;
  }
}

const EMOJI = ["🐶","🐱","🦊","🐼","🐨","🦁","🐸","🐵","🦄","🐙","🦋","🐢","🐳","🦉","🐝","🐞","🌵","🌴","🍀","🍄","🌻","🌙","⭐","🔥","🌈","❄️","🍎","🍋","🍉","🍇","🍓","🥑","🌽","🍕","🍪","🎈","🎁","🎸","🎲","🚀","🚲","⚓","🔑","🔔","📌","💎","🧲","🧩","🎯","⚽","🏀","🎧","📷","💡","🔭","🧭","⏰","☂️","👑","🪁","🪐","🌊","🍩","🥨"];

/** «Номер безопасности» пары ключей: у обоих собеседников одинаковый. Сверьте его голосом или лично — так видно, что между вами нет посредника. */
export async function safetyNumber(pubA: string, pubB: string): Promise<{ emoji: string[]; digits: string[] }> {
  const [a, b] = [pubA, pubB].sort();
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bs(enc(`${a}|${b}`))));
  const emoji = Array.from(h.subarray(0, 8), (x) => EMOJI[x % EMOJI.length]);
  const digits: string[] = [];
  for (let i = 8; i < 32; i += 4) {
    const n = ((h[i] << 24) | (h[i + 1] << 16) | (h[i + 2] << 8) | h[i + 3]) >>> 0;
    digits.push(String(n % 100000).padStart(5, "0"));
  }
  return { emoji, digits };
}

/**
 * Код защиты звонка: 4 эмодзи из отпечатков DTLS обеих сторон (из SDP). Звук и видео WebRTC шифрует между
 * собеседниками (DTLS-SRTP), а код нужен, чтобы заметить подмену: у обоих он обязан совпасть. Если сервер сигналинга
 * подменит отпечатки, коды разойдутся.
 */
export async function callCode(localSdp: string, remoteSdp: string): Promise<string> {
  const fp = (sdp: string) => /a=fingerprint:(\S+) (\S+)/i.exec(sdp)?.[2]?.toUpperCase() ?? "";
  const [a, b] = [fp(localSdp), fp(remoteSdp)].sort();
  if (!a || !b) return "";
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bs(enc(`call|${a}|${b}`))));
  return Array.from(h.subarray(0, 4), (x) => EMOJI[x % EMOJI.length]).join(" ");
}
