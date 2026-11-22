// Drafturile: răspunsurile pregătite de bot care așteaptă un om (tabelul drafts).
// Fără DATABASE_URL (teste) se țin în memorie.
import { neon } from "@neondatabase/serverless";
import { config } from "../config";
import type { Decision } from "../agent";

const sql = config.databaseUrl ? neon(config.databaseUrl) : null;
export type DraftStatus = "pending" | "sent" | "rejected" | "expired"  | "edited";
interface Draft {
  id: number;
  sessionId: string;
  customerMessage: string;
  decision: Decision;
  status: DraftStatus;
  createdAt: Date;
  telegramMessageId?: number;
  decidedAt?: Date;
  reofferedFrom?: number; // dacă e reoferirea unei întrebări respinse: numărul draftului respins
  correctedText?: string; // butonul „Corectează”: textul scris de om (așteaptă confirmarea)
  correctionMessageId?: number; // mesajul din Telegram cu butoanele „Trimite corectura / Anulează”
}
const memDrafts: Draft[] = [];

export function getDraftsForTests() {
  return memDrafts;
}

// Salvează draftul și întoarce numărul lui (îl folosesc butoanele din Telegram)
export async function saveDraft(sessionId: string, customerMessage: string, decision: Decision, reofferedFrom?: number): Promise<number> {
  if (!sql) {
    const id = memDrafts.length + 1;
    memDrafts.push({ id, sessionId, customerMessage, decision, status: "pending", createdAt: new Date(), reofferedFrom });
    return id;
  }
  const rows = await sql`
    INSERT INTO drafts (session_id, customer_message, draft_text, confidence, decision, reoffered_from)
    VALUES (${sessionId}, ${customerMessage}, ${decision.text}, ${decision.confidence ?? null}, ${JSON.stringify(decision)}, ${reofferedFrom ?? null})
    RETURNING id`;
  return Number(rows[0].id);
}

// Textul notei private din Crisp: ce ar primi clientul și de ce
export function formatDraftNote(draftId: number, decision: Decision, reofferedFrom?: number): string {
  const head =
    decision.action === "reply"
      ? `Reply · confidence ${decision.confidence.toFixed(2)} · ${decision.kbIds.join(", ") || "no KB entry"}`
      : `Handoff to a human · reason: ${decision.reason}${decision.urgent ? " · URGENT" : ""}\nSummary: ${decision.summary}`;
  const label = reofferedFrom ? `\n⚠️ Re-offered: question rejected in draft #${reofferedFrom}, still unanswered by the team` : "";
  return `🤖 AI DRAFT #${draftId} — NOT sent to the customer${label}\n${head}\n———\n${decision.text}`;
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
    SELECT id, session_id, customer_message, decision, status, created_at, telegram_message_id, decided_at, reoffered_from,
           corrected_text, correction_message_id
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
    decidedAt: r.decided_at ? new Date(r.decided_at as string) : undefined,
    reofferedFrom: r.reoffered_from ? Number(r.reoffered_from) : undefined,
        correctedText: (r.corrected_text as string | null) ?? undefined,
    correctionMessageId: r.correction_message_id ? Number(r.correction_message_id) : undefined,
  };
}


// Butonul „Corectează”: păstrăm textul omului până apasă „Trimite corectura”.
// Doar la un draft încă nedecis; o corectură nouă o înlocuiește pe cea veche.
export async function saveCorrection(draftId: number, text: string, by: string, correctionMessageId: number): Promise<boolean> {
  if (!sql) {
    const d = memDrafts.find((x) => x.id === draftId);
    if (!d || d.status !== "pending") return false;
    d.correctedText = text;
    d.correctionMessageId = correctionMessageId;
    return true;
  }
  const rows = await sql`
    UPDATE drafts SET corrected_text = ${text}, corrected_by = ${by}, correction_message_id = ${correctionMessageId}
    WHERE id = ${draftId} AND status = 'pending'
    RETURNING id`;
  return rows.length > 0;
}

// „Anulează”: ștergem corectura (doar dacă e tot cea din mesajul apăsat)
export async function clearCorrection(draftId: number, correctionMessageId: number): Promise<void> {
  if (!sql) {
    const d = memDrafts.find((x) => x.id === draftId);
    if (d && d.status === "pending" && d.correctionMessageId === correctionMessageId) {
      d.correctedText = undefined;
      d.correctionMessageId = undefined;
    }
    return;
  }
  await sql`
    UPDATE drafts SET corrected_text = NULL, corrected_by = NULL, correction_message_id = NULL
    WHERE id = ${draftId} AND status = 'pending' AND correction_message_id = ${correctionMessageId}`;
}

// Decizia omului. Merge DOAR dacă draftul e încă „pending” (apăsare dublă → a doua oară false).
// UPDATE ... WHERE status = 'pending' e atomic: doi oameni nu pot câștiga amândoi.
export async function decideDraft(draftId: number, status: Exclude<DraftStatus, "pending">, decidedBy: string): Promise<boolean> {
  if (!sql) {
    const d = memDrafts.find((x) => x.id === draftId);
    if (!d || d.status !== "pending") return false;
    d.status = status;
    d.decidedAt = new Date();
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
// Întoarce și corectura în așteptare (dacă există), ca să-i scoatem butoanele în Telegram
type ExpiredDraft = { id: number; telegramMessageId?: number; correctionMessageId?: number; correctedText?: string };
// keepDraftId (21.11): reamintirea B făcută chiar înaintea lui A nu expiră
export async function expireOlderDrafts(sessionId: string, newDraftId: number, keepDraftId?: number): Promise<ExpiredDraft[]> {
  const keep = keepDraftId ?? 0;
  if (!sql) {
        const old = memDrafts.filter((d) => d.sessionId === sessionId && d.status === "pending" && d.id < newDraftId && d.id !== keep);
    for (const d of old) d.status = "expired";
    return old.map((d) => ({ id: d.id, telegramMessageId: d.telegramMessageId, correctionMessageId: d.correctionMessageId, correctedText: d.correctedText }));
  }
  const rows = await sql`
    UPDATE drafts SET status = 'expired', decided_by = 'bot', decided_at = now()
        WHERE session_id = ${sessionId} AND status = 'pending' AND id < ${newDraftId} AND id <> ${keep}
    RETURNING id, telegram_message_id, correction_message_id, corrected_text`;
  return rows.map((r) => ({
    id: Number(r.id),
    telegramMessageId: r.telegram_message_id ? Number(r.telegram_message_id) : undefined,
    correctionMessageId: r.correction_message_id ? Number(r.correction_message_id) : undefined,
    correctedText: (r.corrected_text as string | null) ?? undefined,
  }));
}

// Ultimul draft RESPINS din chat la care încă n-a răspuns un om și care n-a mai fost reoferit.
// Reguli: (1) un om a răspuns după respingere → nu; (2) doar O reîncercare: nici draftul respins
// reoferit deja, nici o reoferire respinsă la rândul ei; (3) doar ultimul draft respins.
export async function findUnansweredRejected(sessionId: string, lastHumanAt: Date | null): Promise<{ id: number; createdAt: Date } | null> {
  if (!sql) {
    const d = memDrafts
      .filter((x) => x.sessionId === sessionId && x.status === "rejected" && x.reofferedFrom === undefined)
      .filter((x) => !lastHumanAt || (x.decidedAt ?? new Date(0)) > lastHumanAt)
      .filter((x) => !memDrafts.some((r) => r.reofferedFrom === x.id && (r.status === "sent" || r.status === "rejected" || r.status === "edited")))
      .at(-1);
    return d ? { id: d.id, createdAt: d.createdAt } : null;
  }
  const rows = await sql`
    SELECT d.id, d.created_at FROM drafts d
    WHERE d.session_id = ${sessionId} AND d.status = 'rejected' AND d.reoffered_from IS NULL
      AND (${lastHumanAt ? lastHumanAt.toISOString() : null}::timestamptz IS NULL OR d.decided_at > ${lastHumanAt ? lastHumanAt.toISOString() : null}::timestamptz)
      AND NOT EXISTS (SELECT 1 FROM drafts r WHERE r.reoffered_from = d.id AND r.status IN ('sent', 'rejected', 'edited'))
    ORDER BY d.id DESC LIMIT 1`;
  return rows[0] ? { id: Number(rows[0].id), createdAt: new Date(rows[0].created_at as string) } : null;
}

// Când a fost făcut ultimul draft RESPINS din chat (null = niciunul). Mesajele de până atunci le-a preluat
// echipa (sau sunt reoferite separat) → în conversația pentru Claude punem după ele marcajul HANDLED_MARKER.
// Bug 4 (19.11): o reoferire „consumă” reîncercarea doar dacă un OM a apăsat pe ea (sent / rejected).
// Dacă a expirat nevăzută (clientul a mai scris), întrebarea se reoferă din nou.

// beforeDraftId (bug 5): doar drafturile respinse ÎNAINTE de acest draft (pentru istoricul reamintirii).
export async function latestRejectedAt(sessionId: string, beforeDraftId?: number): Promise<Date | null> {
  const limit = beforeDraftId ?? Number.MAX_SAFE_INTEGER;
  if (!sql) return memDrafts.filter((d) => d.sessionId === sessionId && d.status === "rejected" && d.id < limit).at(-1)?.createdAt ?? null;
  const rows = await sql`
    SELECT created_at FROM drafts
    WHERE session_id = ${sessionId} AND status = 'rejected' AND id < ${limit}
    ORDER BY id DESC LIMIT 1`;
  return rows[0] ? new Date(rows[0].created_at as string) : null;
}


// 22.11: drafturile corectate de om (✏️) de la `since` încoace — pentru propunerile de bază
export interface EditedDraft {
  id: number;
  sessionId: string;
  question: string; // deja mascată (așa se salvează draftul)
  botText: string;
  correctedText: string;
  kbIds: string[];
}
export async function editedDraftsSince(since: Date): Promise<EditedDraft[]> {
  if (!sql) {
    return memDrafts
      .filter((d) => d.status === "edited" && (d.decidedAt ?? new Date(0)) >= since && d.correctedText)
      .map((d) => ({ id: d.id, sessionId: d.sessionId, question: d.customerMessage, botText: d.decision.text, correctedText: d.correctedText!, kbIds: d.decision.kbIds ?? [] }));
  }
  const rows = await sql`
    SELECT id, session_id, customer_message, decision, corrected_text FROM drafts
    WHERE status = 'edited' AND decided_at >= ${since.toISOString()} AND corrected_text IS NOT NULL
    ORDER BY id`;
  return rows.map((r) => {
    const decision = r.decision as Decision;
    return { id: Number(r.id), sessionId: r.session_id as string, question: r.customer_message as string, botText: decision.text, correctedText: r.corrected_text as string, kbIds: decision.kbIds ?? [] };
  });
}