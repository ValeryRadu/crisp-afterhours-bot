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
  | "budget" // evenimente legate de credite
  | "kb_scan" // 22.11: rularea zilnică „întrebările noi pentru bază” a reușit
  | "kb_decision"; // 22.11: ✅ / 🚫 la o propunere pentru bază (message = approved / rejected)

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
const memEvents: { sessionId?: string; type: EventType; at: Date; message?: string; payload?: Record<string, unknown> }[] = []; // fără bază (teste): ce s-a întâmplat

export async function logEvent(entry: LogEntry): Promise<void> {
  const message = entry.message ? maskText(entry.message) : null;
  const payload = entry.payload ? maskDeep(entry.payload) : null;

  if (!sql) {
    if (entry.costUsd) memCosts.push({ at: new Date(), usd: entry.costUsd });
        memEvents.push({ sessionId: entry.sessionId, type: entry.type, at: new Date(), message: message ?? undefined, payload: payload ?? undefined });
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


// 22.11: chaturile în care a avut loc un eveniment de la `since` încoace (ex. a scris un om din suport)
export async function sessionsWithEventSince(type: EventType, since: Date): Promise<string[]> {
  if (!sql) return [...new Set(memEvents.filter((e) => e.type === type && e.at >= since && e.sessionId).map((e) => e.sessionId!))];
  const rows = await sql`
    SELECT DISTINCT session_id FROM events_log
    WHERE event_type = ${type} AND created_at >= ${since.toISOString()} AND session_id IS NOT NULL`;
  return rows.map((r) => r.session_id as string);
}


// 22.11: ultimul eveniment de acest tip (ex. ultima rulare zilnică reușită), sau null
export async function lastEvent(type: EventType): Promise<{ at: Date; payload: Record<string, unknown> | null } | null> {
  if (!sql) {
    const e = memEvents.filter((x) => x.type === type).at(-1);
    return e ? { at: e.at, payload: e.payload ?? null } : null;
  }
  const rows = await sql`
    SELECT created_at, payload FROM events_log
    WHERE event_type = ${type} ORDER BY created_at DESC LIMIT 1`;
  if (!rows.length) return null;
  return { at: new Date(rows[0].created_at as string), payload: (rows[0].payload as Record<string, unknown> | null) ?? null };
}