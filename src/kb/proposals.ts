// Propunerile pentru bază (tabelul kb_proposals): ce a propus Claude și așteaptă ✅ / 🚫.
// Fără DATABASE_URL (teste) se țin în memorie.
import { neon } from "@neondatabase/serverless";
import { config } from "../config";
 
const sql = config.databaseUrl ? neon(config.databaseUrl) : null;
 
export type ProposalKind = "new" | "update";
export type ProposalStatus = "pending" | "approved" | "rejected";
 
// O propunere care a trecut verificările din cod, gata de salvat
export interface NewProposal {
  kind: ProposalKind;
  kbId?: string; // doar la update
  topic?: string; // 22.11 (pasul 5): doar la new — tema aleasă de Claude din cele existente
  question: string;
  answer: string;
  reason: string;
  evidence: Record<string, unknown>; // perechile-dovadă (mascate), câți clienți au întrebat, semnalele
}
 
// Ce i se arată lui Claude ca „deja propus” (ca să nu repete)
export interface KnownProposal {
  kind: ProposalKind;
  kbId?: string;
  question: string;
  status: ProposalStatus;
}
 
// O propunere salvată (pentru Telegram și butoane)
export interface Proposal extends NewProposal {
  id: number;
  status: ProposalStatus;
  telegramMessageId?: number;
  kbEntryId?: string; // pasul 5: intrarea KB creată / actualizată la ✅
}
 
interface MemProposal extends Proposal {
  createdAt: Date;
  decidedAt?: Date;
  decidedBy?: string;
}
const memProposals: MemProposal[] = [];
 
export function getProposalsForTests() {
  return memProposals;
}
 
// Doar pentru teste: schimbă statusul (în pasul 4 o vor face butoanele din Telegram)
export function setProposalStatusForTests(id: number, status: ProposalStatus, decidedAt = new Date()): void {
  const p = memProposals.find((x) => x.id === id);
  if (p) Object.assign(p, { status, decidedAt });
}
 
// Salvează propunerile și întoarce ID-urile lor, în aceeași ordine
export async function saveProposals(list: NewProposal[]): Promise<number[]> {
  const ids: number[] = [];
  for (const p of list) {
    if (!sql) {
      const id = memProposals.length + 1;
      memProposals.push({ ...p, id, status: "pending", createdAt: new Date() });
      ids.push(id);
      continue;
    }
    const rows = await sql`
      INSERT INTO kb_proposals (kind, kb_id, topic, question, answer, reason, evidence)
      VALUES (${p.kind}, ${p.kbId ?? null}, ${p.topic ?? null}, ${p.question}, ${p.answer}, ${p.reason}, ${JSON.stringify(p.evidence)})
      RETURNING id`;
    ids.push(Number(rows[0].id));
  }
  return ids;
}
 
// Propunerile care așteaptă + cele decise (aprobate sau respinse) în ultimele `days` zile.
// 22.11 (pasul 4): și cele aprobate, ca să nu fie propuse din nou până ajung în bază.
export async function knownProposals(days = 30, now = new Date()): Promise<KnownProposal[]> {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  if (!sql) {
    return memProposals
      .filter((p) => p.status === "pending" || (p.decidedAt ?? p.createdAt) >= since)
      .map((p) => ({ kind: p.kind, kbId: p.kbId, question: p.question, status: p.status }));
  }
  const rows = await sql`
    SELECT kind, kb_id, question, status FROM kb_proposals
    WHERE status = 'pending' OR decided_at >= ${since.toISOString()}
    ORDER BY id`;
  return rows.map((r) => ({
    kind: r.kind as ProposalKind,
    kbId: (r.kb_id as string | null) ?? undefined,
    question: r.question as string,
    status: r.status as ProposalStatus,
  }));
}
 
// ───────── Pasul 4: Telegram ─────────
 
const fromRow = (r: Record<string, unknown>): Proposal => ({
  id: Number(r.id),
  kind: r.kind as ProposalKind,
  kbId: (r.kb_id as string | null) ?? undefined,
  topic: (r.topic as string | null) ?? undefined,
  question: r.question as string,
  answer: r.answer as string,
  reason: (r.reason as string | null) ?? "",
  evidence: (r.evidence as Record<string, unknown> | null) ?? {},
  status: r.status as ProposalStatus,
  telegramMessageId: r.telegram_message_id ? Number(r.telegram_message_id) : undefined,
  kbEntryId: (r.kb_entry_id as string | null) ?? undefined,
});
 
const clientsOf = (p: NewProposal) => Number(p.evidence.clients ?? 0);
 
// Propunerile care așteaptă și încă n-au fost trimise în Telegram: întâi cele întrebate de mai mulți clienți
export async function unsentProposals(): Promise<Proposal[]> {
  if (!sql) {
    return memProposals
      .filter((p) => p.status === "pending" && !p.telegramMessageId)
      .sort((a, b) => clientsOf(b) - clientsOf(a) || a.id - b.id);
  }
  const rows = await sql`
    SELECT id, kind, kb_id, topic, question, answer, reason, evidence, status, telegram_message_id, kb_entry_id FROM kb_proposals
    WHERE status = 'pending' AND telegram_message_id IS NULL
    ORDER BY coalesce((evidence->>'clients')::int, 0) DESC, id`;
  return rows.map(fromRow);
}
 
export async function setProposalTelegramMessage(id: number, messageId: number): Promise<void> {
  if (!sql) {
    const p = memProposals.find((x) => x.id === id);
    if (p) p.telegramMessageId = messageId;
    return;
  }
  await sql`UPDATE kb_proposals SET telegram_message_id = ${messageId} WHERE id = ${id}`;
}
 
export async function getProposal(id: number): Promise<Proposal | null> {
  if (!sql) return memProposals.find((x) => x.id === id) ?? null;
  const rows = await sql`
    SELECT id, kind, kb_id, topic, question, answer, reason, evidence, status, telegram_message_id, kb_entry_id FROM kb_proposals
    WHERE id = ${id}`;
  return rows.length ? fromRow(rows[0]) : null;
}
 
// ✅ / 🚫: doar dacă propunerea încă așteaptă. Întoarce false la apăsare dublă (a decis deja cineva).
export async function decideProposal(id: number, status: "approved" | "rejected", by: string): Promise<boolean> {
  if (!sql) {
    const p = memProposals.find((x) => x.id === id && x.status === "pending");
    if (!p) return false;
    Object.assign(p, { status, decidedBy: by, decidedAt: new Date() });
    return true;
  }
  const rows = await sql`
    UPDATE kb_proposals SET status = ${status}, decided_by = ${by}, decided_at = now()
    WHERE id = ${id} AND status = 'pending'
    RETURNING id`;
  return rows.length > 0;
}
 
// ───────── Pasul 5 ─────────
 
// Scrierea în bază a eșuat după ✅ → propunerea revine la „așteaptă”, ca să poată fi apăsată din nou
export async function undoProposalDecision(id: number): Promise<void> {
  if (!sql) {
    const p = memProposals.find((x) => x.id === id);
    if (p) Object.assign(p, { status: "pending", decidedBy: undefined, decidedAt: undefined });
    return;
  }
  await sql`UPDATE kb_proposals SET status = 'pending', decided_by = NULL, decided_at = NULL WHERE id = ${id}`;
}
 
// Ce intrare KB a ieșit din propunere (pentru mesaj și pentru anulare)
export async function setProposalKbEntry(id: number, kbEntryId: string): Promise<void> {
  if (!sql) {
    const p = memProposals.find((x) => x.id === id);
    if (p) p.kbEntryId = kbEntryId;
    return;
  }
  await sql`UPDATE kb_proposals SET kb_entry_id = ${kbEntryId} WHERE id = ${id}`;
}
 