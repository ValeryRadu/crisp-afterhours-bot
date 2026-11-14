// Drafturile: răspunsurile pregătite de bot care așteaptă un om (tabelul drafts).
// Fără DATABASE_URL (teste) se țin în memorie.
import { neon } from "@neondatabase/serverless";
import { config } from "../config";
import type { Decision } from "../agent";

const sql = config.databaseUrl ? neon(config.databaseUrl) : null;
const memDrafts: { id: number; sessionId: string; customerMessage: string; decision: Decision; telegramMessageId?: number }[] = [];

export function getDraftsForTests() {
  return memDrafts;
}

// Salvează draftul și întoarce numărul lui (îl folosesc butoanele din Telegram)
export async function saveDraft(sessionId: string, customerMessage: string, decision: Decision): Promise<number> {
  if (!sql) {
    const id = memDrafts.length + 1;
    memDrafts.push({ id, sessionId, customerMessage, decision });
    return id;
  }
  const rows = await sql`
    INSERT INTO drafts (session_id, customer_message, draft_text, confidence, decision)
    VALUES (${sessionId}, ${customerMessage}, ${decision.text}, ${decision.confidence ?? null}, ${JSON.stringify(decision)})
    RETURNING id`;
  return Number(rows[0].id);
}

// Textul notei private din Crisp: ce ar primi clientul și de ce
export function formatDraftNote(draftId: number, decision: Decision): string {
  const head =
    decision.action === "reply"
      ? `Reply · confidence ${decision.confidence.toFixed(2)} · ${decision.kbIds.join(", ") || "no KB entry"}`
      : `Handoff to a human · reason: ${decision.reason}${decision.urgent ? " · URGENT" : ""}\nSummary: ${decision.summary}`;
  return `🤖 AI DRAFT #${draftId} — NOT sent to the customer\n${head}\n———\n${decision.text}`;
}

// După ce draftul a ajuns în Telegram, ținem minte numărul mesajului (ca să-l actualizăm la apăsarea butonului)
export async function setDraftTelegramMessage(draftId: number, telegramMessageId: number): Promise<void> {
  if (!sql) {
    const d = memDrafts.find((x) => x.id === draftId);
    if (d) d.telegramMessageId = telegramMessageId;
    return;
  }
  await sql`UPDATE drafts SET telegram_message_id = ${telegramMessageId} WHERE id = ${draftId}`;
}