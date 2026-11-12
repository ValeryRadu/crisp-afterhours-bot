// Adresa la care Crisp trimite notificările: .../api/crisp-webhook?key=PAROLA
import { timingSafeEqual } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { config } from "../src/config";
import { processWebhook } from "../src/crisp/process";

// Compară parola din adresă cu cea din setări, în timp constant (nu se poate ghici literă cu literă)
function keyIsValid(given: string | null): boolean {
  const expected = config.crisp.webhookSecret;
  if (!expected || !given) return false; // fără parolă în setări: refuzăm tot
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request): Promise<Response> {
  // 1. Parola
  const key = new URL(request.url).searchParams.get("key");
  if (!keyIsValid(key)) return new Response("unauthorized", { status: 401 });

  // 2. JSON valid
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response("bad request", { status: 400 });
  }
  if (typeof body !== "object" || body === null) return new Response("bad request", { status: 400 });

  // 3. Lucrul continuă în fundal, după răspuns
  waitUntil(processWebhook(body));

  // 4. Răspundem imediat „am primit”
  return new Response("ok");
}