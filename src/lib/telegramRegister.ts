/**
 * Создаёт заявку на регистрацию через Telegram и возвращает код для deep-ссылки на бота.
 * Заявку создаёт сервер (/api/auth/tg-register/start) — он проверяет данные и почту.
 * Бросает Error с понятным текстом, который можно показать пользователю.
 */
export async function createTelegramRegisterRequest(email: string, displayName: string, age: number, username: string): Promise<string> {
  const res = await fetch("/api/auth/tg-register/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, name: displayName, age, username }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.code) throw new Error(data.error || "Не удалось начать регистрацию");
  return data.code as string;
}
