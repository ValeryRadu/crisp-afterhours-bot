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
  | "error" // eroare tehnică
  | "budget"; // evenimente legate de credite

export interface LogEntry {
  sessionId?: string;
  type: EventType;
  message?: string;
  confidence?: number;
  payload?: Record<string, unknown>;
}

const sql = config.databaseUrl ? neon(config.databaseUrl) : null;

export async function logEvent(entry: LogEntry): Promise<void> {
  const message = entry.message ? maskText(entry.message) : null;
  const payload = entry.payload ? maskDeep(entry.payload) : null;

  if (!sql) {
    // Un singur rând pe eveniment, ca să se citească ușor în terminal
    console.log(`  [jurnal: ${entry.type}]`, message ?? "", payload ? JSON.stringify(payload).slice(0, 160) : "");
    return;
  }
  try {
    await sql`
      INSERT INTO events_log (session_id, event_type, message, confidence, payload)
      VALUES (${entry.sessionId ?? null}, ${entry.type}, ${message},
              ${entry.confidence ?? null}, ${payload ? JSON.stringify(payload) : null})`;
  } catch (err) {
    // Jurnalul nu are voie să oprească agentul: dacă baza cade, scriem măcar în consolă
    console.error("Nu am putut scrie în events_log:", err, { ...entry, message, payload });
  }
}
