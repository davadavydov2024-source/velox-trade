import { createHash, createPrivateKey, randomBytes, sign, KeyObject } from "crypto";
import { readFileSync } from "fs";
import { parseBlocks, parseInline, InlineNode, ESC_SET } from "@/lib/chatFormat";

/**
 * Клиент Federation API Notify (сторона miligram). Подпись RFC 9421 (Ed25519) + Content-Digest RFC 9530.
 * Env:
 *   MILIGRAM_SIGNING_KEY       — приватный ключ Ed25519 в PEM (допустимы «\n» вместо переводов строк)
 *   MILIGRAM_SIGNING_KEY_FILE  — либо путь к PEM-файлу
 *   MILIGRAM_FEDERATION_KEY_ID — id ключа, переданный админу Notify (например miligram-2026-01)
 *   NOTIFY_FEDERATION_ORIGIN   — origin Notify (по умолчанию https://notify-messenger-app.duckdns.org)
 * Приватный ключ только на сервере. Без ключа обмен выключен.
 */

const BASE_PATH = "/federation/v1";
export const PEER_ID = "notify";

interface Cfg { origin: string; keyId: string; key: KeyObject }
let cached: Cfg | null | undefined;

export function fedConfig(): Cfg | null {
  if (cached !== undefined) return cached;
  try {
    const keyId = process.env.MILIGRAM_FEDERATION_KEY_ID || "";
    const pem = process.env.MILIGRAM_SIGNING_KEY ? process.env.MILIGRAM_SIGNING_KEY.replace(/\\n/g, "\n") : process.env.MILIGRAM_SIGNING_KEY_FILE ? readFileSync(process.env.MILIGRAM_SIGNING_KEY_FILE, "utf8") : "";
    if (!keyId || !pem) return (cached = null);
    const origin = (process.env.NOTIFY_FEDERATION_ORIGIN || "https://notify-messenger-app.duckdns.org").replace(/\/+$/, "");
    return (cached = { origin, keyId, key: createPrivateKey(pem) });
  } catch (e) {
    console.error("federation config:", (e as Error)?.message);
    return (cached = null);
  }
}
export const fedEnabled = () => fedConfig() !== null;

export class FedHttpError extends Error {
  constructor(public status: number, public body: any, path: string) {
    super(`Notify ${path} → HTTP ${status}`);
  }
  /** Повтор бессмысленен: данные неверны или связь/файл недоступны. */
  get permanent() { return [400, 404, 413, 415].includes(this.status); }
  get retryAfterMs() { const r = Number(this.body?.retryAfter); return Number.isFinite(r) && r > 0 ? Math.min(r * 1000, 300_000) : 0; }
}

/** Подписанный POST. Тело — JSON-объект или точные байты (application/octet-stream). Возвращает сырой Response. */
async function post(path: string, value: unknown): Promise<Response> {
  const cfg = fedConfig();
  if (!cfg) throw new Error("Federation не настроена (нет ключа miligram)");
  const url = cfg.origin + BASE_PATH + path;
  const binary = Buffer.isBuffer(value);
  const body = binary ? (value as Buffer) : Buffer.from(JSON.stringify(value), "utf8");
  const digest = "sha-256=:" + createHash("sha256").update(body).digest("base64") + ":";
  const created = Math.floor(Date.now() / 1000);
  const nonce = randomBytes(18).toString("base64url"); // новый nonce на каждую HTTP-попытку
  const params = '("@method" "@target-uri" "content-digest")' + `;created=${created};expires=${created + 120};keyid="${cfg.keyId}";nonce="${nonce}";tag="notify-federation-v1"`;
  const base = ['"@method": POST', '"@target-uri": ' + url, '"content-digest": ' + digest, '"@signature-params": ' + params].join("\n");
  return fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: {
      "Content-Type": binary ? "application/octet-stream" : "application/json",
      "Content-Digest": digest,
      "Signature-Input": "notify=" + params,
      Signature: "notify=:" + sign(null, Buffer.from(base), cfg.key).toString("base64") + ":",
    },
    body: new Uint8Array(body),
  });
}

/** JSON-запрос: при не-2xx бросает FedHttpError. */
export async function fedCall<T = any>(path: string, value: unknown = {}): Promise<{ status: number; data: T }> {
  const res = await post(path, value);
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 200) }; }
  if (!res.ok) throw new FedHttpError(res.status, data, path);
  return { status: res.status, data };
}

/** Запрос, который возвращает байты (media/read, profiles/media/read, media/emoji/read). */
export async function fedBytes(path: string, value: unknown): Promise<Buffer> {
  const res = await post(path, value);
  if (!res.ok) throw new FedHttpError(res.status, await res.json().catch(() => null), path);
  return Buffer.from(await res.arrayBuffer());
}

/** Загрузка файла для Notify: /media/upload/{userId}/{viewerId}/{assetId}. userId — Notify, viewerId — miligram. Повтор с теми же байтами допустим. */
export async function fedUpload(notifyId: string, uid: string, assetId: string, bytes: Buffer): Promise<void> {
  const seg = (s: string) => encodeURIComponent(s);
  const res = await post(`/media/upload/${seg(notifyId)}/${seg(uid)}/${seg(assetId)}`, bytes);
  if (!res.ok) throw new FedHttpError(res.status, await res.json().catch(() => null), "/media/upload");
}

// ---------- Текст: разметка miligram <-> entities ----------

/** Названия типов отрезков. Если Notify называет их иначе — правится только здесь (список приходит в /capabilities). */
export const ENT = { bold: "bold", italic: "italic", underline: "underline", strike: "strike", mono: "mono", spoiler: "spoiler", quote: "quote", code: "code", link: "link" } as const;
export interface Entity { type: string; offset: number; length: number; url?: string; assetId?: string }

/** Текст с метками miligram (**жирный**, ^^курсив^^ …) -> простой текст + отрезки (смещения в единицах UTF-16). */
export function markupToEntities(markup: string): { text: string; entities: Entity[] } {
  let text = "";
  const entities: Entity[] = [];
  const walk = (nodes: InlineNode[]) => {
    for (const n of nodes) {
      if (n.t === "text") text += n.v;
      else if (n.t === "mono") { if (n.v) { entities.push({ type: ENT.mono, offset: text.length, length: n.v.length }); text += n.v; } }
      else {
        const start = text.length;
        walk(n.c);
        if (text.length > start) entities.push({ type: ENT[n.k], offset: start, length: text.length - start });
      }
    }
  };
  const blocks = parseBlocks(markup);
  blocks.forEach((b, bi) => {
    if (bi > 0) text += "\n";
    const qStart = text.length;
    b.lines.forEach((l, li) => { if (li > 0) text += "\n"; walk(parseInline(l)); });
    if (b.type === "quote" && text.length > qStart) entities.push({ type: ENT.quote, offset: qStart, length: text.length - qStart });
  });
  return { text, entities: entities.sort((a, b) => a.offset - b.offset || b.length - a.length) };
}

const MARK: Record<string, string> = { [ENT.bold]: "**", [ENT.italic]: "^^", [ENT.underline]: "__", [ENT.strike]: "~~", [ENT.spoiler]: "||", [ENT.mono]: "`", [ENT.code]: "`" };

/** Простой текст + отрезки Notify -> текст с метками miligram. Лишнее и сломанное (вне границ, пересечения) отбрасывается. */
export function entitiesToMarkup(text: string, entities: unknown): string {
  const ents: Entity[] = (Array.isArray(entities) ? entities : []).filter((e: any) => e && typeof e.type === "string" && Number.isInteger(e.offset) && Number.isInteger(e.length) && e.length > 0 && e.offset >= 0 && e.offset + e.length <= text.length);
  const linkTails = new Map<number, string>();
  const quoteLines = new Set<number>(); // номера строк, которые идут цитатой
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") lineStarts.push(i + 1);
  const lineOf = (pos: number) => { let k = 0; while (k + 1 < lineStarts.length && lineStarts[k + 1] <= pos) k++; return k; };

  const segs: { s: number; e: number; mark: string }[] = [];
  for (const en of ents) {
    let s = en.offset, e = en.offset + en.length;
    while (e > s && text[e - 1] === "\n") e--;
    if (e <= s) continue;
    if (en.type === ENT.quote) { for (let l = lineOf(s); l <= lineOf(e - 1); l++) quoteLines.add(l); continue; }
    if (en.type === ENT.link) {
      if (typeof en.url === "string" && /^https?:\/\//i.test(en.url) && text.slice(s, e).trim() !== en.url) linkTails.set(e, ` (${en.url})`);
      continue;
    }
    const mark = MARK[en.type];
    if (!mark) continue;
    // разметка miligram работает в пределах строки — режем отрезок по переносам
    let a = s;
    for (let i = s; i <= e; i++) if (i === e || text[i] === "\n") { if (i > a) segs.push({ s: a, e: i, mark }); a = i + 1; }
  }
  // отбрасываем частично пересекающиеся отрезки (вложенность допустима)
  const kept: typeof segs = [];
  for (const g of segs.sort((a, b) => a.s - b.s || b.e - a.e)) {
    if (kept.every((k) => g.e <= k.s || g.s >= k.e || (g.s >= k.s && g.e <= k.e) || (k.s >= g.s && k.e <= g.e))) kept.push(g);
  }
  const open = new Map<number, typeof segs>(), close = new Map<number, typeof segs>();
  for (const g of kept) { (open.get(g.s) ?? open.set(g.s, []).get(g.s)!).push(g); (close.get(g.e) ?? close.set(g.e, []).get(g.e)!).push(g); }
  let out = "";
  const emitMarks = (i: number) => {
    for (const g of (close.get(i) ?? []).sort((a, b) => b.s - a.s)) out += g.mark; // внутренние закрываются первыми
    out += linkTails.get(i) ?? "";
    if (lineStarts.includes(i) && quoteLines.has(lineOf(i))) out += "> ";
    for (const g of (open.get(i) ?? []).sort((a, b) => b.e - a.e)) out += g.mark;
  };
  for (let i = 0; i < text.length; i++) {
    emitMarks(i);
    const ch = text[i];
    out += ESC_SET.includes(ch) ? "\\" + ch : ch;
  }
  emitMarks(text.length);
  return out;
}

export const isValidMiligramId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(s);
export const isNotifyId = (s: unknown): s is string => typeof s === "string" && /^\d{1,20}$/.test(s);
