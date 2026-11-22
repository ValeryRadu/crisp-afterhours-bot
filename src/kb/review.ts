// Pasul 3b din „întrebările noi pentru bază”: Claude citește perechile zilei și propune
// 🆕 întrebări noi și ⚠️ actualizări. Codul verifică fiecare propunere înainte s-o salveze.
// Nimic de aici nu ajunge în bază: propunerile așteaptă ✅ de la un om (pașii 4–5).
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { costOf, InvalidOutputError, type Usage } from "../claude";
import { config } from "../config";
import { entries, kbById, knowledgeAsText, knownTopics } from "../knowledge";
import type { QaPair } from "./pairs";
import type { KnownProposal, NewProposal, ProposalKind } from "./proposals";
 
export const MAX_PAIRS = 100; // mai multe perechi într-o zi → le luăm pe primele (corecturile întâi)
export const MAX_PAIR_CHARS = 1000; // un mesaj foarte lung se taie
export const MAX_PROPOSALS = 30; // limita de siguranță: un răspuns stricat nu umple tabelul
export const MAX_ANSWER_WORDS = 80; // ca la bot: un răspuns mai lung nu l-ar putea folosi
export const MAX_QUESTION_CHARS = 300;
 
// ───────── Ce vede Claude ─────────
 
// Corecturile ✏️ întâi (sunt cele mai valoroase), apoi perechile de zi. Fiecare primește un ID: P1, P2...
export function numberPairs(pairs: QaPair[]): Map<string, QaPair> {
  const ordered = [...pairs.filter((p) => p.source === "correction"), ...pairs.filter((p) => p.source === "day")];
  return new Map(ordered.slice(0, MAX_PAIRS).map((p, i) => [`P${i + 1}`, p]));
}
 
const cut = (t: string) => (t.length > MAX_PAIR_CHARS ? `${t.slice(0, MAX_PAIR_CHARS)} [...]` : t);
 
export function pairsAsText(numbered: Map<string, QaPair>): string {
  return [...numbered]
    .map(([id, p]) => {
      const kb = p.kbIds?.length ? ` kb_ids="${p.kbIds.join(",")}"` : "";
      const bot = p.botAnswer ? `<bot_answer>${cut(p.botAnswer)}</bot_answer>\n` : "";
      return `<pair id="${id}" source="${p.source}"${kb}>\n<question>${cut(p.question)}</question>\n${bot}<answer>${cut(p.answer)}</answer>\n</pair>`;
    })
    .join("\n\n");
}
 
export function knownAsText(known: KnownProposal[]): string {
  if (!known.length) return "(none)";
  return known.map((k) => `- [${k.status}] ${k.kind}${k.kbId ? ` ${k.kbId}` : ""}: ${k.question}`).join("\n");
}
 
const instructions = readFileSync(join(__dirname, "..", "prompt", "kb-review.md"), "utf-8");
 
// ───────── Instrumentul ─────────
 
// Instrumentul se construiește la fiecare apel: lista de teme vine din baza de acum (fișier + Neon)
export function reviewTool(): Anthropic.Tool {
  return {
    name: "submit_proposals",
    description: "Submit today's knowledge base suggestions. An empty list is a valid answer.",
    input_schema: {
      type: "object",
      properties: {
        proposals: {
          type: "array",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["new", "update"] },
              kb_id: { type: "string", description: "Only for update: the entry to change, e.g. KB-43." },
              topic: { type: "string", enum: knownTopics(), description: "Only for new: the closest existing topic." },
              question: { type: "string", description: "One short, general question, as a customer would ask it." },
              answer: { type: "string", description: "The full answer, at most 3 sentences and 80 words." },
              reason: { type: "string", description: "One short sentence for the person who approves." },
              pair_ids: { type: "array", items: { type: "string" }, description: "The pairs this is based on, e.g. [\"P3\", \"P7\"]." },
            },
            required: ["kind", "question", "answer", "reason", "pair_ids"],
          },
        },
      },
      required: ["proposals"],
    },
  };
}
 
export interface RawProposal {
  kind?: unknown;
  kb_id?: unknown;
  topic?: unknown;
  question?: unknown;
  answer?: unknown;
  reason?: unknown;
  pair_ids?: unknown;
}
 
// ───────── Verificările din cod ─────────
 
export interface Dropped {
  proposal: RawProposal;
  why: string;
}
 
const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
// Urmele mascării: dacă apar în propunere, Claude a copiat date personale
const MASK_TRACES = /\*\*\*|\[telefon|\[card ascuns\]/;
// Semnale pentru omul care aprobă: sume, cifre, intrări „mereu la om” → de verificat cu atenție
const MONEY_OR_NUMBERS = /[$€£%]|\d/;
 
export function checkProposals(
  raw: unknown,
  numbered: Map<string, QaPair>,
  known: KnownProposal[],
): { ok: NewProposal[]; dropped: Dropped[] } {
  const list: RawProposal[] = Array.isArray(raw) ? raw : [];
  const ok: (NewProposal & { clients: number })[] = [];
  const dropped: Dropped[] = [];
  const kbQuestions = new Set(entries.map((e) => norm(e.question)));
  // La „new”: aceeași întrebare deja propusă (în așteptare sau respinsă) se aruncă.
  // La „update”: blocăm doar dacă există deja un update în așteptare pentru același KB;
  // un update respins nu blochează alt update (cu alt text) la aceeași intrare — Claude îl vede oricum în listă.
  const knownQuestions = new Set(known.filter((k) => k.kind === "new").map((k) => norm(k.question)));
  const knownUpdates = new Set(known.filter((k) => k.kind === "update" && k.status === "pending").map((k) => k.kbId));
 
  for (const p of list) {
    const drop = (why: string) => dropped.push({ proposal: p, why });
    if (!p || typeof p !== "object") { drop("not_an_object"); continue; }
    const kind = p.kind as ProposalKind;
    const kbId = str(p.kb_id) || undefined;
    // Tema (doar la new): doar una dintre cele existente; altfel cea mai apropiată nu o ghicim — „features”, omul vede tema în mesaj
    const topics = knownTopics();
    const topic = kind === "new" ? (topics.includes(str(p.topic)) ? str(p.topic) : topics.includes("features") ? "features" : topics[0]) : undefined;
    const question = str(p.question);
    const answer = str(p.answer);
    const reason = str(p.reason);
    const pairIds = Array.isArray(p.pair_ids) ? [...new Set(p.pair_ids.filter((x): x is string => typeof x === "string"))] : [];
 
    if (kind !== "new" && kind !== "update") { drop("invalid_kind"); continue; }
    if (!question || !answer) { drop("empty_text"); continue; }
    if (question.length > MAX_QUESTION_CHARS) { drop("question_too_long"); continue; }
    if (words(answer) > MAX_ANSWER_WORDS) { drop(`answer_too_long (${words(answer)} words)`); continue; }
    if (!pairIds.length) { drop("no_evidence"); continue; }
    const unknownPair = pairIds.find((id) => !numbered.has(id));
    if (unknownPair) { drop(`unknown_pair ${unknownPair}`); continue; }
    if (MASK_TRACES.test(question) || MASK_TRACES.test(answer)) { drop("personal_data"); continue; }
    if (kind === "update" && (!kbId || !kbById.has(kbId))) { drop(`unknown_kb_id ${kbId ?? "(none)"}`); continue; }
    if (kind === "new" && kbId) { drop("new_with_kb_id"); continue; }
    if (kind === "new" && kbQuestions.has(norm(question))) { drop("already_in_kb"); continue; }
    if (kind === "new" && knownQuestions.has(norm(question))) { drop("already_proposed"); continue; }
    if (kind === "update" && (knownUpdates.has(kbId) || ok.some((x) => x.kbId === kbId))) { drop(`duplicate_update ${kbId}`); continue; }
    if (ok.some((x) => norm(x.question) === norm(question))) { drop("duplicate_in_batch"); continue; }
 
    const pairs = pairIds.map((id) => ({ id, ...numbered.get(id)! }));
    const clients = new Set(pairs.map((x) => x.sessionId)).size;
    const flags: string[] = [];
    if (MONEY_OR_NUMBERS.test(answer)) flags.push("numbers_or_money");
    if (kind === "update" && kbById.get(kbId!)?.alwaysHuman) flags.push("always_human_entry");
    ok.push({ kind, kbId, topic, question, answer, reason, clients, evidence: { clients, flags, pairs } });
  }
 
  // Întâi cele întrebate de mai mulți clienți. Peste limita de siguranță, restul se aruncă (cu motiv).
  ok.sort((a, b) => b.clients - a.clients);
  for (const extra of ok.splice(MAX_PROPOSALS)) dropped.push({ proposal: { kind: extra.kind, question: extra.question }, why: "over_safety_limit" });
  return { ok: ok.map(({ clients: _c, ...rest }) => rest), dropped };
}
 
// ───────── Apelul la Claude ─────────
 
const client = config.claude.fake ? null : new Anthropic({ apiKey: config.claude.apiKey, maxRetries: 2, timeout: 120_000 });
 
export interface ReviewResult {
  proposals: NewProposal[];
  dropped: Dropped[];
  pairsSent: number;
  usage: Usage;
  model: string;
}
 
const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, costUsd: 0 };
 
export async function reviewPairs(pairs: QaPair[], known: KnownProposal[]): Promise<ReviewResult> {
  const numbered = numberPairs(pairs);
  // Nicio pereche → nu-l chemăm pe Claude (cost zero)
  if (!numbered.size) return { proposals: [], dropped: [], pairsSent: 0, usage: ZERO_USAGE, model: "none" };
 
  const userText =
    `<knowledge_base>\n${knowledgeAsText()}\n</knowledge_base>\n\n` +
    `<already_proposed>\n${knownAsText(known)}\n</already_proposed>\n\n` +
    `<pairs>\n${pairsAsText(numbered)}\n</pairs>`;
 
  let raw: unknown;
  let usage = ZERO_USAGE;
  let model = "fake";
  if (!client) {
    raw = fakeReview(numbered);
  } else {
    // Un singur apel pe zi → fără cache (ar costa doar scrierea în cache)
    const res = await client.messages.create({
      model: config.claude.model,
      max_tokens: 8000,
      system: instructions,
      tools: [reviewTool()],
      tool_choice: { type: "auto", disable_parallel_tool_use: true },
      messages: [{ role: "user", content: userText }],
    });
    model = res.model;
    usage = {
      inputTokens: res.usage.input_tokens,
      outputTokens: res.usage.output_tokens,
      cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0,
      cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
      costUsd: costOf(res.model, res.usage),
    };
    // Tăiat la jumătate → lista e incompletă: mai bine nimic decât propuneri stricate
    if (res.stop_reason === "max_tokens") throw new InvalidOutputError("Răspunsul lui Claude a fost tăiat (max_tokens)");
    const block = res.content.find((b) => b.type === "tool_use");
    if (!block || block.type !== "tool_use") throw new InvalidOutputError(`Claude nu a chemat submit_proposals (stop_reason: ${res.stop_reason})`);
    raw = (block.input as { proposals?: unknown }).proposals;
  }
 
  const { ok, dropped } = checkProposals(raw, numbered, known);
  return { proposals: ok, dropped, pairsSent: numbered.size, usage, model };
}
 
// ───────── Claude-ul fals ─────────
// NU judecă. Doar imită forma: o propunere pentru fiecare pereche (update la corecturi, new la rest).
function fakeReview(numbered: Map<string, QaPair>): RawProposal[] {
  return [...numbered].map(([id, p]) =>
    p.source === "correction" && p.kbIds?.[0]
      ? { kind: "update", kb_id: p.kbIds[0], question: p.question, answer: p.answer, reason: "fake: correction", pair_ids: [id] }
      : { kind: "new", topic: "features", question: p.question, answer: p.answer, reason: "fake: new question", pair_ids: [id] },
  );
}
 