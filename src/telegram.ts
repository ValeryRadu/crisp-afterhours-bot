// Telegram: drafturile ajung în grupul „Aprobări”, cu butoanele „Trimite” / „Nu răspunde”.
// TELEGRAM_FAKE=true (în teste): nu se trimite nimic, mesajele se țin în memorie.
import type { Decision } from "./agent";
import { config } from "./config";
import type { Proposal } from "./kb/proposals";

const fakeSent: { text: string; buttons: string[] }[] = [];
const fakeEdits: { messageId: number; text: string }[] = [];
export function getFakeTelegramEditsForTests() {
  return fakeEdits;
}
export function getFakeTelegramForTests() {
  return fakeSent;
}

type Button = { text: string; callback_data: string };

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
async function sendToGroup(text: string, buttons: Button[] = [], forceReply = false): Promise<number> {
  if (config.telegram.fake) {
    fakeSent.push({ text, buttons: buttons.map((b) => b.callback_data) });
    return fakeSent.length;
  }
  const msg = await telegramRequest<{ message_id: number }>("sendMessage", {
    chat_id: config.telegram.chatId,
    text: text.slice(0, 4000), // limita Telegram: 4096 caractere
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

// Textul mesajului din Telegram: întrebarea, decizia botului și răspunsul pregătit
export function formatDraftForTelegram(draftId: number, sessionId: string, customerMessage: string, decision: Decision, reofferedFrom?: number): string {
  const head =
    decision.action === "reply"
      ? `💬 Răspuns · încredere ${decision.confidence.toFixed(2)} · ${decision.kbIds.join(", ") || "fără intrare"}`
      : `🙋 Transfer la om · motiv: ${decision.reason}${decision.urgent ? " · ⚠️ URGENT" : ""}\nRezumat: ${decision.summary}`;
  const question = customerMessage.length > 500 ? `${customerMessage.slice(0, 500)}…` : customerMessage;
  return [
    `📝 DRAFT #${draftId}`,
    ...(reofferedFrom ? [`⚠️ Întrebare respinsă în draftul #${reofferedFrom} — suportul încă nu i-a răspuns`] : []),
    `Clientul: ${question}`,
    head,
    "———",
    decision.text,
    "———",
    crispLink(sessionId),
  ].join("\n");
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
  return sendToGroup([`✏️ CORECTURĂ pentru draftul #${draftId} (de ${who})`, "Clientul va primi:", "———", text, "———"].join("\n"), [
    { text: "✅ Trimite corectura", callback_data: `esend:${draftId}` },
    { text: "❌ Anulează", callback_data: `ecancel:${draftId}` },
  ]);
}

// Corectura nu mai poate fi trimisă (draftul a expirat sau a fost decis altfel): rândul cu motivul, fără butoane
export async function closeCorrection(draftId: number, correctionMessageId: number, correctedText: string, line: string): Promise<void> {
  await editGroupMessage(correctionMessageId, [`✏️ CORECTURĂ pentru draftul #${draftId}`, "———", correctedText, "———", "", line].join("\n"));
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
export async function editGroupMessage(messageId: number, text: string): Promise<void> {
  if (config.telegram.fake) {
    fakeEdits.push({ messageId, text });
    return;
  }
  await telegramRequest("editMessageText", {
    chat_id: config.telegram.chatId,
    message_id: messageId,
    text: text.slice(0, 4000),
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
export function formatProposalForTelegram(p: Proposal, oldAnswer?: string): string {
  const clients = Number(p.evidence.clients ?? 0);
  const flags = Array.isArray(p.evidence.flags) ? (p.evidence.flags as string[]) : [];
  const pairs = Array.isArray(p.evidence.pairs) ? (p.evidence.pairs as EvidencePair[]) : [];
  const head =
    p.kind === "new"
      ? `📚 PROPUNERE #${p.id} · 🆕 întrebare nouă · ${clients} ${clients === 1 ? "client" : "clienți"}`
      : `📚 PROPUNERE #${p.id} · ⚠️ actualizare ${p.kbId} · ${clients} ${clients === 1 ? "client" : "clienți"}`;
  const evidence = pairs.slice(0, SHOWN_PAIRS).map((x) =>
    [
      `• Clientul: ${short(x.question ?? "", 300)}`,
      `  Omul${x.source === "correction" ? ` (corectură ✏️, draftul #${x.draftId})` : ""}: ${short(x.answer ?? "", 300)}`,
      ...(x.sessionId ? [`  ${crispLink(x.sessionId)}`] : []),
    ].join("\n"),
  );
  return [
    head,
    ...flags.map((f) => FLAG_TEXT[f] ?? `⚠️ ${f}`),
    ...(p.kind === "new" && p.topic ? [`Temă: ${p.topic}`] : []),
    `Întrebare: ${p.question}`,
    ...(p.kind === "update" ? [`Acum în bază (${p.kbId}):`, "———", oldAnswer ?? "(intrarea nu mai există)", "———", "Propus:"] : ["Răspuns propus:"]),
    "———",
    p.answer,
    "———",
    `Motiv: ${p.reason}`,
    "",
    `Dovada (${pairs.length}):`,
    ...evidence,
    ...(pairs.length > SHOWN_PAIRS ? [`… și încă ${pairs.length - SHOWN_PAIRS}`] : []),
  ].join("\n");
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