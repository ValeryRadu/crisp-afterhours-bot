// Jurnalul: tot ce face agentul se scrie în tabela events_log.
// Fără DATABASE_URL (teste locale) se scrie doar în consolă.
import { neon } from "@neondatabase/serverless";
import { config } from "./config";
import { maskDeep, maskText } from "./mask";

export type EventType =
  | "customer_message" // a scris clientul
  | "operator_message" // a scris un om din suport
  | "ignored" // notificare de la Crisp pe care n-o folosim (cu motivul)
  | "reply" // agentul a răspuns / a făcut draft
  | "handoff" // conversația a mers la om
  | "skipped" // agentul a tăcut (ore de lucru, om online etc.)
  | "draft" // s-a făcut un draft (notă în Crisp; în pasul 4 și în Telegram)  
  | "draft_decision" // omul a apăsat un buton: trimis / respins / expirat
  | "alert" // alertă trimisă în Telegram (message = tipul ei)
  | "error" // eroare tehnică
  | "budget"; // evenimente legate de credite

export interface LogEntry {
  sessionId?: string;
  type: EventType;
  message?: string;
  confidence?: number;
  costUsd?: number; // costul apelului la Claude (doar la reply/handoff)
  payload?: Record<string, unknown>;
}

const sql = config.databaseUrl ? neon(config.databaseUrl) : null;
const memCosts: { at: Date; usd: number }[] = []; // fără bază (teste): costurile se țin în memorie

export async function logEvent(entry: LogEntry): Promise<void> {
  const message = entry.message ? maskText(entry.message) : null;
  const payload = entry.payload ? maskDeep(entry.payload) : null;

  if (!sql) {
    if (entry.costUsd) memCosts.push({ at: new Date(), usd: entry.costUsd });
    // Un singur rând pe eveniment, ca să se citească ușor în terminal
    console.log(`  [jurnal: ${entry.type}]`, message ?? "", payload ? JSON.stringify(payload).slice(0, 160) : "");
    return;
  }
  try {
    await sql`
      INSERT INTO events_log (session_id, event_type, message, confidence, cost_usd, payload)
      VALUES (${entry.sessionId ?? null}, ${entry.type}, ${message},
              ${entry.confidence ?? null}, ${entry.costUsd ?? null}, ${payload ? JSON.stringify(payload) : null})`;
  } catch (err) {
    // Jurnalul nu are voie să oprească agentul: dacă baza cade, scriem măcar în consolă
    console.error("Nu am putut scrie în events_log:", err, { ...entry, message, payload });
  }
}

// Cât am cheltuit pe Claude de la `since` încoace (în dolari)
export async function spentUsdSince(since: Date): Promise<number> {
  if (!sql) return memCosts.filter((c) => c.at >= since).reduce((sum, c) => sum + c.usd, 0);
  const rows = await sql`
    SELECT coalesce(sum(cost_usd), 0)::float AS usd FROM events_log
    WHERE created_at >= ${since.toISOString()}`;
  return Number(rows[0]?.usd ?? 0);
}