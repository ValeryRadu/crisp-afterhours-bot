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

interface MemProposal extends NewProposal {
  id: number;
  status: ProposalStatus;
  createdAt: Date;
  decidedAt?: Date;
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
      INSERT INTO kb_proposals (kind, kb_id, question, answer, reason, evidence)
      VALUES (${p.kind}, ${p.kbId ?? null}, ${p.question}, ${p.answer}, ${p.reason}, ${JSON.stringify(p.evidence)})
      RETURNING id`;
    ids.push(Number(rows[0].id));
  }
  return ids;
}

// Propunerile care așteaptă + cele respinse în ultimele `rejectedDays` zile
export async function knownProposals(rejectedDays = 30, now = new Date()): Promise<KnownProposal[]> {
  const since = new Date(now.getTime() - rejectedDays * 24 * 60 * 60 * 1000);
  if (!sql) {
    return memProposals
      .filter((p) => p.status === "pending" || (p.status === "rejected" && (p.decidedAt ?? p.createdAt) >= since))
      .map((p) => ({ kind: p.kind, kbId: p.kbId, question: p.question, status: p.status }));
  }
  const rows = await sql`
    SELECT kind, kb_id, question, status FROM kb_proposals
    WHERE status = 'pending' OR (status = 'rejected' AND decided_at >= ${since.toISOString()})
    ORDER BY id`;
  return rows.map((r) => ({
    kind: r.kind as ProposalKind,
    kbId: (r.kb_id as string | null) ?? undefined,
    question: r.question as string,
    status: r.status as ProposalStatus,
  }));
}
