// Legătura cu Crisp (REST API). Toate cererile către Crisp trec pe aici.
// CRISP_FAKE=true (în teste): nu se trimite nimic în rețea, răspunsurile sunt simulate.
import { config } from "../config";
import { AGENT_NAME } from "../prompt";

const BASE = "https://api.crisp.chat/v1";

// Istoricul simulat al chaturilor (doar în modul fals)
const fakeMessages = new Map<string, CrispMessage[]>();
export function setFakeMessagesForTests(sessionId: string, messages: CrispMessage[]): void {
  fakeMessages.set(sessionId, messages);
}

// Notele simulate (doar în modul fals), ca testele să vadă ce s-ar fi scris în Crisp
const fakeNotes = new Map<string, string[]>();
export function getFakeNotesForTests(sessionId: string): string[] {
  return fakeNotes.get(sessionId) ?? [];
}

// Ce s-ar fi trimis clientului și ce chaturi s-ar fi marcat (doar în modul fals)
const fakeSentToCustomer = new Map<string, string[]>();
const fakeNeedsHuman = new Set<string>();
export function getFakeSentToCustomerForTests(sessionId: string): string[] {
  return fakeSentToCustomer.get(sessionId) ?? [];
}
export function isMarkedNeedsHumanForTests(sessionId: string): boolean {
  return fakeNeedsHuman.has(sessionId);
}

// Statusul simulat (doar în modul fals), ca testele să poată spune „un om e online”
let fakeAvailability: Availability = "offline";
export function setFakeAvailabilityForTests(status: Availability): void {
  fakeAvailability = status;
}

async function crispRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { tokenId, tokenKey } = config.crisp;
  const auth = Buffer.from(`${tokenId}:${tokenKey}`).toString("base64");
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Basic ${auth}`, "X-Crisp-Tier": "website", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as { reason?: string; data?: T } | null;
  if (!res.ok) throw new Error(`Crisp ${method} ${path} → ${res.status}: ${json?.reason ?? "fără detalii"}`);
  return json?.data as T;
}

export type Availability = "online" | "away" | "offline";

// E cineva din suport online acum? (statusul general al site-ului în Crisp)
export async function getAvailability(): Promise<Availability> {
  if (config.crisp.fake) return fakeAvailability;
  const data = await crispRequest<{ status?: string }>("GET", `/website/${config.crisp.websiteId}/availability/status`);
  return data?.status === "online" || data?.status === "away" ? data.status : "offline";
}


// Un mesaj din istoricul unui chat, cum îl dă Crisp (doar câmpurile de care avem nevoie)
export interface CrispMessage {
  from: "user" | "operator";
  type: string; // "text", "file", "note", "event"...
  content: unknown;
  fingerprint: number;
  timestamp: number; // milisecunde
  user?: { nickname?: string };
}

// Istoricul chatului (ultimele mesaje, așa cum le dă Crisp)
export async function getMessages(sessionId: string): Promise<CrispMessage[]> {
  if (config.crisp.fake) return fakeMessages.get(sessionId) ?? [];
  const data = await crispRequest<CrispMessage[]>(
    "GET",
    `/website/${config.crisp.websiteId}/conversation/${encodeURIComponent(sessionId)}/messages`,
  );
  return Array.isArray(data) ? data : [];
}


// Notă privată în chat: o vede doar suportul în Crisp, clientul NU
export async function sendNote(sessionId: string, text: string): Promise<void> {
  if (config.crisp.fake) {
    fakeNotes.set(sessionId, [...getFakeNotesForTests(sessionId), text]);
    return;
  }
  await crispRequest("POST", `/website/${config.crisp.websiteId}/conversation/${encodeURIComponent(sessionId)}/message`, {
    type: "note",
    from: "operator",
    origin: "chat",
    content: text,
    user: { nickname: AGENT_NAME },
  });
}


// Mesaj ADEVĂRAT către client (îl vede). Întoarce fingerprint-ul dat de Crisp (dacă îl dă).
// Numele agentului în `user.nickname` ne ajută să-l recunoaștem când Crisp ni-l trimite înapoi.
export async function sendMessageToCustomer(sessionId: string, text: string): Promise<number | null> {
  if (config.crisp.fake) {
    fakeSentToCustomer.set(sessionId, [...getFakeSentToCustomerForTests(sessionId), text]);
    return 1_000_000 + getFakeSentToCustomerForTests(sessionId).length;
  }
  const data = await crispRequest<{ fingerprint?: number }>(
    "POST",
    `/website/${config.crisp.websiteId}/conversation/${encodeURIComponent(sessionId)}/message`,
    { type: "text", from: "operator", origin: "chat", content: text, user: { nickname: AGENT_NAME }, automated: true },
  );
  return typeof data?.fingerprint === "number" ? data.fingerprint : null;
}

// Transfer la om: chatul devine „unresolved” și primește etichetele night-bot + needs-human.
// Etichetele existente se păstrează: întâi le citim, apoi le adăugăm pe ale noastre.
export async function markNeedsHuman(sessionId: string): Promise<void> {
  if (config.crisp.fake) {
    fakeNeedsHuman.add(sessionId);
    return;
  }
  const base = `/website/${config.crisp.websiteId}/conversation/${encodeURIComponent(sessionId)}`;
  await crispRequest("PATCH", `${base}/state`, { state: "unresolved" });
  const meta = await crispRequest<{ segments?: string[] }>("GET", `${base}/meta`);
  const segments = Array.from(new Set([...(meta?.segments ?? []), "night-bot", "needs-human"]));
  await crispRequest("PATCH", `${base}/meta`, { segments });
}