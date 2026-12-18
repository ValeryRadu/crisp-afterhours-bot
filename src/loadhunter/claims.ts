import { neon } from "@neondatabase/serverless";
import { config } from "../config";

const sql = config.databaseUrl ? neon(config.databaseUrl) : null;
const memClaims = new Set<string>();

export async function claimMessage(threadId: number, messageId: number): Promise<boolean> {
  const sessionId = `lh:${threadId}`;
  const fingerprint = `received:${messageId}`;
  if (!sql) {
    const key = `${sessionId}:${fingerprint}`;
    if (memClaims.has(key)) return false;
    memClaims.add(key);
    return true;
  }
  const rows = await sql`
    INSERT INTO own_message_fingerprints (session_id, fingerprint)
    VALUES (${sessionId}, ${fingerprint})
    ON CONFLICT DO NOTHING
    RETURNING id`;
  return rows.length > 0;
}
