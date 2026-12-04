// Adresa la care Telegram trimite apăsările de butoane din grupul „Aprobări”.
import { timingSafeEqual } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { handleTelegramUpdate, type TelegramUpdate } from "../src/approvals";
import { config } from "../src/config";
import { logEvent } from "../src/log";

// Telegram trimite parola noastră în antetul X-Telegram-Bot-Api-Secret-Token (o setăm la setWebhook)
function secretIsValid(given: string | null): boolean {
  const expected = config.telegram.webhookSecret;
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request): Promise<Response> {
  if (!secretIsValid(request.headers.get("x-telegram-bot-api-secret-token"))) {
    return new Response("unauthorized", { status: 401 });
  }
  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return new Response("bad request", { status: 400 });
  }
  waitUntil(
    handleTelegramUpdate(update).catch((err) =>
      logEvent({ type: "error", message: `telegram-webhook: ${err instanceof Error ? err.message : String(err)}` }),
    ),
  );
  return new Response("ok");
}