// Starea chaturilor: e mesajul nostru? a scris un om din suport și când?
// Se ține în Neon (tabelele chats și own_message_fingerprints).
// Fără DATABASE_URL (teste) se ține în memorie, ca testele să nu atingă baza reală.
import { neon } from "@neondatabase/serverless";
import { config } from "../config";
import { AGENT_NAME } from "../prompt";

const sql = config.databaseUrl ? neon(config.databaseUrl) : null;
const memOwn = new Set<string>(); // "session_id:fingerprint"
const memHumanAt = new Map<string, Date>(); // session_id → ultimul mesaj al unui om

// Se cheamă ÎNAINTE să trimitem un mesaj în Crisp (pasul 5), ca să-l recunoaștem când Crisp ni-l trimite înapoi
export async function rememberOwnMessage(sessionId: string, fingerprint: number): Promise<void> {
  if (!sql) {
    memOwn.add(`${sessionId}:${fingerprint}`);
    return;
  }
  await sql`
    INSERT INTO own_message_fingerprints (session_id, fingerprint)
    VALUES (${sessionId}, ${String(fingerprint)})
    ON CONFLICT DO NOTHING`;
}

// E mesajul agentului? Întâi după nume (rapid), apoi după fingerprint (sigur)
export async function isOwnMessage(sessionId: string, fingerprint: number, nickname: string): Promise<boolean> {
  if (nickname === AGENT_NAME) return true;
  if (!sql) return memOwn.has(`${sessionId}:${fingerprint}`);
  const rows = await sql`
    SELECT 1 FROM own_message_fingerprints
    WHERE session_id = ${sessionId} AND fingerprint = ${String(fingerprint)}
    LIMIT 1`;
  return rows.length > 0;
}

// Un om din suport a scris în chat: notăm și ORA (la pasul 2 contează dacă a fost în noaptea asta)
// Un om din suport a scris în chat: notăm și ORA (la verificarea 4 contează dacă a fost în noaptea asta)
// (`at` se dă doar în teste; pe server e ora reală)
export async function markHumanReplied(sessionId: string, at: Date = new Date()): Promise<void> {
  if (!sql) {
    memHumanAt.set(sessionId, at);
    return;
  }
  await sql`
    INSERT INTO chats (session_id, website_id, human_took_over, human_took_over_at)
    VALUES (${sessionId}, ${config.crisp.websiteId}, TRUE, ${at.toISOString()})
    ON CONFLICT (session_id) DO UPDATE
    SET human_took_over = TRUE, human_took_over_at = ${at.toISOString()}, updated_at = now()`;
}

// Când a scris ultima dată un om în acest chat (null = niciodată)
export async function lastHumanReplyAt(sessionId: string): Promise<Date | null> {
  if (!sql) return memHumanAt.get(sessionId) ?? null;
  const rows = await sql`SELECT human_took_over_at FROM chats WHERE session_id = ${sessionId}`;
  return rows[0]?.human_took_over_at ? new Date(rows[0].human_took_over_at as string) : null;
}