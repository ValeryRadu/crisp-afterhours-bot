// Telegram: drafturile ajung în grupul „Aprobări”, cu butoanele „Trimite” / „Nu răspunde”.
// TELEGRAM_FAKE=true (în teste): nu se trimite nimic, mesajele se țin în memorie.
import type { Decision } from "./agent";
import { config } from "./config";
import type { Proposal } from "./kb/proposals";
 
const fakeSent: { text: string; buttons: string[]; entities: TgEntity[] }[] = [];
const fakeEdits: { messageId: number; text: string; entities: TgEntity[] }[] = [];
export function getFakeTelegramEditsForTests() {
  return fakeEdits;
}
export function getFakeTelegramForTests() {
  return fakeSent;
}
 
type Button = { text: string; callback_data: string };
 
// ───────── 03.12.2026: citatele (bara colorată din stânga) ─────────
// Citatele se trimit ca „entities” (offset + lungime), NU cu parse_mode HTML/Markdown.
// Textul rămâne simplu: ce scrie clientul (ex. „<3”, „&”, „*”) nu poate strica mesajul și nici formata ceva (riscul C).
export type TgEntity = { type: string; offset: number; length: number };
export type TgMessage = { text: string; entities: TgEntity[] };
const MAX_TG_CHARS = 4000; // limita Telegram e 4096
 
// O bucată de mesaj: text simplu sau citat. Rândurile se unesc cu „\n”.
type Part = string | { quote: string };
export const quote = (text: string): Part => ({ quote: text });
 
// Construiește textul și citatele. Offset-urile sunt în unități UTF-16 — exact ce numără .length în JavaScript.
export function rich(parts: Part[]): TgMessage {
  let text = "";
  const entities: TgEntity[] = [];
  parts.forEach((p, i) => {
    if (i > 0) text += "\n";
    if (typeof p === "string") {
      text += p;
    } else if (p.quote.trim()) {
      entities.push({ type: "blockquote", offset: text.length, length: p.quote.length });
      text += p.quote;
    } else {
      text += p.quote;
    }
  });
  return clip({ text, entities });
}
 
// Prea lung → tăiem textul și citatele care ies din el (un citat tăiat rămâne citat)
function clip(m: TgMessage): TgMessage {
  if (m.text.length <= MAX_TG_CHARS) return m;
  const text = m.text.slice(0, MAX_TG_CHARS);
  const entities = m.entities
    .filter((e) => e.offset < MAX_TG_CHARS)
    .map((e) => ({ ...e, length: Math.min(e.length, MAX_TG_CHARS - e.offset) }));
  return { text, entities };
}
 
// Adaugă un rând la un mesaj existent (ex. „✅ Trimis de @ana”), păstrând citatele lui
export function withLine(m: TgMessage, line: string): TgMessage {
  return clip({ text: `${m.text}\n\n${line}`, entities: m.entities });
}
 
const asMessage = (m: string | TgMessage): TgMessage => (typeof m === "string" ? { text: m, entities: [] } : m);
 
async function telegramRequest<T>(method: string, body: unknown): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${config.telegram.botToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
  if (!json?.ok) throw new Error(`Telegram ${method} → ${res.status}: ${json?.description ?? "fără detalii"}`);
  return json.result as T;
}
// Trimite un mesaj în grup; întoarce numărul mesajului (ca să-l putem modifica după apăsarea butonului).
// forceReply = Telegram îi deschide omului direct câmpul „Reply” la acest mesaj (pentru corectură).
async function sendToGroup(content: string | TgMessage, buttons: Button[] = [], forceReply = false): Promise<number> {
  const { text, entities } = clip(asMessage(content));
  if (config.telegram.fake) {
    fakeSent.push({ text, buttons: buttons.map((b) => b.callback_data), entities });
    return fakeSent.length;
  }
  const msg = await telegramRequest<{ message_id: number }>("sendMessage", {
    chat_id: config.telegram.chatId,
    text,
    ...(entities.length && { entities }),
    disable_web_page_preview: true,
    ...(buttons.length && { reply_markup: { inline_keyboard: [buttons] } }),
    ...(forceReply && { reply_markup: { force_reply: true, selective: true, input_field_placeholder: "Textul corect pentru client" } }),
  });
  return msg.message_id;
}
 
// ID-ul botului = partea dinaintea „:” din token (ca să recunoaștem mesajele lui)
export function botId(): string {
  return config.telegram.botToken.split(":")[0];
}
 
// Linkul spre conversație în Crisp (pentru omul de gardă)
export function crispLink(sessionId: string): string {
  return `https://app.crisp.chat/website/${config.crisp.websiteId}/inbox/${sessionId}/`;
}
 
// Textul mesajului din Telegram: întrebarea, decizia botului și răspunsul pregătit (ambele ca citate)
export function formatDraftForTelegram(draftId: number, sessionId: string, customerMessage: string, decision: Decision, reofferedFrom?: number): TgMessage {
  const head =
    decision.action === "reply"
      ? `💬 Răspuns · încredere ${decision.confidence.toFixed(2)} · ${decision.kbIds.join(", ") || "fără intrare"}`
      : `🙋 Transfer la om · motiv: ${decision.reason}${decision.urgent ? " · ⚠️ URGENT" : ""}\nRezumat: ${decision.summary}`;
  const question = customerMessage.length > 500 ? `${customerMessage.slice(0, 500)}…` : customerMessage;
  return rich([
    `📝 DRAFT #${draftId}`,
    ...(reofferedFrom ? [`⚠️ Întrebare respinsă în draftul #${reofferedFrom} — suportul încă nu i-a răspuns`] : []),
    "Clientul:",
    quote(question),
    head,
    quote(decision.text),
    crispLink(sessionId),
  ]);
}
 
// Draftul în grupul „Aprobări”, cu cele trei butoane. callback_data = „send:12” / „edit:12” / „skip:12”
export async function sendDraftToTelegram(draftId: number, sessionId: string, customerMessage: string, decision: Decision, reofferedFrom?: number): Promise<number> {
  return sendToGroup(formatDraftForTelegram(draftId, sessionId, customerMessage, decision, reofferedFrom), [
    { text: "✅ Trimite", callback_data: `send:${draftId}` },
    { text: "✏️ Corectează", callback_data: `edit:${draftId}` },
    { text: "🚫 Nu răspunde", callback_data: `skip:${draftId}` },
  ]);
}
 
 
// Butonul „Corectează”, pasul 1: botul cere textul corect. Omul face Reply la ACEST mesaj.
// Numărul draftului e în text: după el recunoaștem la ce draft e corectura.
export const CORRECTION_PROMPT = "✏️ Corectare pentru draftul #";
export async function askForCorrection(draftId: number, who: string): Promise<number> {
  return sendToGroup(`${CORRECTION_PROMPT}${draftId} (${who})\nFaceți Reply la ACEST mesaj cu textul corect pentru client.`, [], true);
}
 
// Pasul 2: corectura primită, cu butoanele de confirmare. callback_data = „esend:12” / „ecancel:12”
export async function sendCorrectionPreview(draftId: number, text: string, who: string): Promise<number> {
  return sendToGroup(rich([`✏️ CORECTURĂ pentru draftul #${draftId} (de ${who})`, "Clientul va primi:", quote(text)]), [
    { text: "✅ Trimite corectura", callback_data: `esend:${draftId}` },
    { text: "❌ Anulează", callback_data: `ecancel:${draftId}` },
  ]);
}
 
// Corectura nu mai poate fi trimisă (draftul a expirat sau a fost decis altfel): rândul cu motivul, fără butoane
export async function closeCorrection(draftId: number, correctionMessageId: number, correctedText: string, line: string): Promise<void> {
  await editGroupMessage(correctionMessageId, rich([`✏️ CORECTURĂ pentru draftul #${draftId}`, quote(correctedText), "", line]));
}
 
// Mesaj simplu în grup (ex. „draftul a fost deja decis”)
export async function sendInfoToGroup(text: string): Promise<void> {
  await sendToGroup(text);
}
 
 
// Răspunsul scurt la apăsarea butonului (apare sus, peste chat, câteva secunde)
export async function answerButton(callbackQueryId: string, text: string): Promise<void> {
  if (config.telegram.fake) return;
  await telegramRequest("answerCallbackQuery", { callback_query_id: callbackQueryId, text });
}
 
// Schimbă textul mesajului cu draftul și scoate butoanele (ca să nu mai fie apăsate)
// Primește text simplu sau un mesaj cu citate (ex. withLine(original, "✅ Trimis de …") păstrează citatele).
export async function editGroupMessage(messageId: number, content: string | TgMessage): Promise<void> {
  const { text, entities } = clip(asMessage(content));
  if (config.telegram.fake) {
    fakeEdits.push({ messageId, text, entities });
    return;
  }
  await telegramRequest("editMessageText", {
    chat_id: config.telegram.chatId,
    message_id: messageId,
    text,
    ...(entities.length && { entities }),
    disable_web_page_preview: true,
  });
}
 
 
// Alertă în grupul „Aprobări” (fără butoane)
export async function sendAlertToGroup(text: string): Promise<void> {
  await sendToGroup(text);
}
 
 
 
 
// ───────── 22.11, pasul 4: propunerile pentru baza de cunoștințe ─────────
 
const SHOWN_PAIRS = 3; // din dovadă arătăm cel mult 3 perechi
const short = (t: string, max: number) => (t.length > max ? `${t.slice(0, max)}…` : t);
 
// Semnalele puse de cod (review.ts) → rânduri de avertizare pentru omul care aprobă
const FLAG_TEXT: Record<string, string> = {
  numbers_or_money: "⚠️ Conține cifre sau sume — verificați cu proprietarul înainte de ✅",
  always_human_entry: "⚠️ Intrare „mereu la om” (bani, securitate etc.) — atenție la schimbare",
};
 
type EvidencePair = { source?: string; sessionId?: string; question?: string; answer?: string; draftId?: number };
 
// Textul mesajului. oldAnswer = textul de acum al intrării (doar la update), ca omul să compare.
export function formatProposalForTelegram(p: Proposal, oldAnswer?: string): TgMessage {
  const clients = Number(p.evidence.clients ?? 0);
  const flags = Array.isArray(p.evidence.flags) ? (p.evidence.flags as string[]) : [];
  const pairs = Array.isArray(p.evidence.pairs) ? (p.evidence.pairs as EvidencePair[]) : [];
  const head =
    p.kind === "new"
      ? `📚 PROPUNERE #${p.id} · 🆕 întrebare nouă · ${clients} ${clients === 1 ? "client" : "clienți"}`
      : `📚 PROPUNERE #${p.id} · ⚠️ actualizare ${p.kbId} · ${clients} ${clients === 1 ? "client" : "clienți"}`;
  const evidence: Part[] = pairs.slice(0, SHOWN_PAIRS).flatMap((x) => [
    "• Clientul:",
    quote(short(x.question ?? "", 300)),
    `  Omul${x.source === "correction" ? ` (corectură ✏️, draftul #${x.draftId})` : ""}:`,
    quote(short(x.answer ?? "", 300)),
    ...(x.sessionId ? [`  ${crispLink(x.sessionId)}`] : []),
  ]);
  return rich([
    head,
    ...flags.map((f) => FLAG_TEXT[f] ?? `⚠️ ${f}`),
    ...(p.kind === "new" && p.topic ? [`Temă: ${p.topic}`] : []),
    `Întrebare: ${p.question}`,
    ...(p.kind === "update" ? [`Acum în bază (${p.kbId}):`, quote(oldAnswer ?? "(intrarea nu mai există)"), "Propus:"] : ["Răspuns propus:"]),
    quote(p.answer),
    `Motiv: ${p.reason}`,
    "",
    `Dovada (${pairs.length}):`,
    ...evidence,
    ...(pairs.length > SHOWN_PAIRS ? [`… și încă ${pairs.length - SHOWN_PAIRS}`] : []),
  ]);
}
 
// Propunerea în grupul „Aprobări”, cu butoanele. callback_data = „kbok:12” / „kbhum:12” / „kbno:12”.
// „Mereu la om” doar la new: la update regulile de siguranță rămân ale intrării de acum.
export async function sendProposalToTelegram(p: Proposal, oldAnswer?: string): Promise<number> {
  return sendToGroup(formatProposalForTelegram(p, oldAnswer), [
    { text: "✅ Aprobă", callback_data: `kbok:${p.id}` },
    ...(p.kind === "new" ? [{ text: "✅ Mereu la om", callback_data: `kbhum:${p.id}` }] : []),
    { text: "🚫 Respinge", callback_data: `kbno:${p.id}` },
  ]);
}
 