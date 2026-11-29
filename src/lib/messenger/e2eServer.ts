import { createPublicKey } from "crypto";
import { canonicalPub } from "./e2eShared";

/** Канонический публичный ключ + проверка, что точка действительно лежит на кривой P-256 (иначе null). */
export function validPub(input: unknown): string | null {
  const s = canonicalPub(input);
  if (!s) return null;
  try {
    createPublicKey({ key: JSON.parse(s), format: "jwk" });
    return s;
  } catch {
    return null;
  }
}
