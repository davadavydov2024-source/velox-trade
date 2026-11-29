/**
 * Общие для сервера и браузера правила секретных чатов (сквозное шифрование).
 * Алгоритмы: ECDH P-256 -> HKDF-SHA256 -> AES-256-GCM. Ключи создаются и хранятся ТОЛЬКО на устройствах;
 * сервер видит публичные ключи и шифртекст (iv + ct).
 */
export const E2E_VERSION = 1;
export const E2E_MAX_CT = 24_000; // символов base64: с запасом под 4000 символов текста в UTF-8 + паддинг + тег GCM

export interface Sealed { v: 1; iv: string; ct: string }

export const SECRET_PREVIEW = "🔒 Сообщение";

const B64URL43 = /^[A-Za-z0-9_-]{43}$/;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Приводит публичный ключ P-256 (JWK-объект или JSON-строка) к канонической строке; null — если это не ключ P-256. */
export function canonicalPub(input: unknown): string | null {
  try {
    const j = typeof input === "string" ? JSON.parse(input) : input;
    if (!j || typeof j !== "object") return null;
    const { kty, crv, x, y } = j as Record<string, unknown>;
    if (kty !== "EC" || crv !== "P-256" || typeof x !== "string" || typeof y !== "string") return null;
    if (!B64URL43.test(x) || !B64URL43.test(y)) return null;
    return JSON.stringify({ crv, kty, x, y });
  } catch {
    return null;
  }
}

/** Проверяет форму зашифрованного сообщения от клиента. Содержимое сервер прочитать не может — только размеры и формат. */
export function parseSealed(x: unknown): Sealed | null {
  if (!x || typeof x !== "object") return null;
  const { v, iv, ct } = x as Record<string, unknown>;
  if (v !== E2E_VERSION || typeof iv !== "string" || typeof ct !== "string") return null;
  if (iv.length !== 16 || !B64.test(iv)) return null; // 12 байт IV -> 16 символов base64
  if (ct.length < 24 || ct.length > E2E_MAX_CT || !B64.test(ct)) return null;
  return { v: 1, iv, ct };
}
