// Drafturile: răspunsurile pregătite de bot care așteaptă un om (tabelul drafts).
// Fără DATABASE_URL (teste) se țin în memorie.
import { neon } from "@neondatabase/serverless";
import { config } from "../config";
import type { Decision } from "../agent";

const sql = config.databaseUrl ? neon(config.databaseUrl) : null;
export type DraftStatus = "pending" | "sent" | "rejected" | "expired";
interface Draft {
  id: number;
  sessionId: string;
  customerMessage: string;
  decision: Decision;
  status: DraftStatus;
  createdAt: Date;
  telegramMessageId?: number;
}
const memDrafts: Draft[] = [];

export function getDraftsForTests() {
  return memDrafts;
}

// Salvează draftul și întoarce numărul lui (îl folosesc butoanele din Telegram)
export async function saveDraft(sessionId: string, customerMessage: string, decision: Decision): Promise<number> {
  if (!sql) {
    const id = memDrafts.length + 1;
    memDrafts.push({ id, sessionId, customerMessage, decision, status: "pending", createdAt: new Date() });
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

// Un draft după număr (null = nu există)
export async function getDraft(draftId: number): Promise<Draft | null> {
  if (!sql) return memDrafts.find((d) => d.id === draftId) ?? null;
  const rows = await sql`
    SELECT id, session_id, customer_message, decision, status, created_at, telegram_message_id
    FROM drafts WHERE id = ${draftId}`;
  const r = rows[0];
  if (!r) return null;
  return {
    id: Number(r.id),
    sessionId: r.session_id as string,
    customerMessage: (r.customer_message as string) ?? "",
    decision: r.decision as Decision,
    status: r.status as DraftStatus,
    createdAt: new Date(r.created_at as string),
    telegramMessageId: r.telegram_message_id ? Number(r.telegram_message_id) : undefined,
  };
}

// Decizia omului. Merge DOAR dacă draftul e încă „pending” (apăsare dublă → a doua oară false).
// UPDATE ... WHERE status = 'pending' e atomic: doi oameni nu pot câștiga amândoi.
export async function decideDraft(draftId: number, status: Exclude<DraftStatus, "pending">, decidedBy: string): Promise<boolean> {
  if (!sql) {
    const d = memDrafts.find((x) => x.id === draftId);
    if (!d || d.status !== "pending") return false;
    d.status = status;
    return true;
  }
  const rows = await sql`
    UPDATE drafts SET status = ${status}, decided_by = ${decidedBy}, decided_at = now()
    WHERE id = ${draftId} AND status = 'pending'
    RETURNING id`;
  return rows.length > 0;
}


// Riscul A: un draft nou în același chat le face „expirate” pe cele vechi încă neaprobate
// (clientul a mai scris cât botul lucra la primul mesaj → altfel ar fi două răspunsuri).
// Întoarce drafturile expirate, ca să le actualizăm mesajele din Telegram.
export async function expireOlderDrafts(sessionId: string, newDraftId: number): Promise<{ id: number; telegramMessageId?: number }[]> {
  if (!sql) {
    const old = memDrafts.filter((d) => d.sessionId === sessionId && d.status === "pending" && d.id < newDraftId);
    for (const d of old) d.status = "expired";
    return old.map((d) => ({ id: d.id, telegramMessageId: d.telegramMessageId }));
  }
  const rows = await sql`
    UPDATE drafts SET status = 'expired', decided_by = 'bot', decided_at = now()
    WHERE session_id = ${sessionId} AND status = 'pending' AND id < ${newDraftId}
    RETURNING id, telegram_message_id`;
  return rows.map((r) => ({ id: Number(r.id), telegramMessageId: r.telegram_message_id ? Number(r.telegram_message_id) : undefined }));
}