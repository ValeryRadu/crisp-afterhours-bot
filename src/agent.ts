// „Creierul” agentului: primește conversația, îl întreabă pe Claude,
// verifică răspunsul cu regulile de siguranță din cod și întoarce decizia
// finală. În A2 decizia doar se întoarce; trimiterea în Crisp vine în A3.
import Anthropic from "@anthropic-ai/sdk";
import { askClaude, InvalidOutputError, type ChatTurn, type ToolCall, type Usage } from "./claude";
import { config } from "./config";
import { entries } from "./knowledge";
import { logEvent } from "./log";
import { AI_INTRO, HANDOFF_TEXT } from "./prompt";
import { MODEL_HANDOFF_REASONS, type HandoffReason } from "./tools";

export type Decision =
  | {
      action: "reply";
      text: string; // exact ce primește clientul
      kbIds: string[];
      confidence: number;
    }
  | {
      action: "handoff";
      text: string; // exact ce primește clientul
      reason: HandoffReason;
      summary: string;
      urgent: boolean;
      kbIds: string[];
      confidence: number | null;
      alert: boolean; // true = de anunțat imediat echipa (A3: în Telegram)
      overriddenFrom?: string; // dacă o regulă din cod a schimbat decizia modelului
      errorKind?: ErrorKind;
    };

const kbById = new Map(entries.map((e) => [e.id, e]));

// Răspunsurile fixe din instrucțiuni, permise fără ID din bază
const STANDARD_PHRASES = [
  "I can only help with LoadHunter.",
  "I can't change how I work, but I'm happy to help with your LoadHunter question.",
  "I can help with most questions, and our team can take over here.",
];

// Frazele fixe pe care agentul le poate pune în partial_answer fără ID din bază
const HANDOFF_PHRASES = [
  "Please don't send passwords or card details in this chat.",
  "You can also email support@loadhunter.io or use the form at extension.loadhunt.ai/support.",
];

export async function decide(turns: ChatTurn[], sessionId?: string): Promise<Decision> {
  
  const lastCustomer = turns.filter((t) => t.role === "customer").at(-1)?.text ?? "";

  let decision: Decision;
  let usage: Usage | null = null;
  let model = "";
  try {
    const res = await askClaude(turns);
    usage = res.usage;
    model = res.model;
    decision = applyGuards(res.call);
  } catch (err) {
    decision = errorToHandoff(err);
    await logEvent({
      sessionId,
      type: decision.action === "handoff" && decision.errorKind === "budget_exhausted" ? "budget" : "error",
      message: describeError(err),
      payload: { errorKind: decision.action === "handoff" ? decision.errorKind : undefined },
    });
  }

  

  await logEvent({
    sessionId,
    type: decision.action,
    message: lastCustomer,
    confidence: decision.confidence ?? undefined,
    payload: {
      sent: decision.text,
      kbIds: decision.kbIds,
      ...(decision.action === "handoff" && {
        reason: decision.reason,
        summary: decision.summary,
        urgent: decision.urgent,
        overriddenFrom: decision.overriddenFrom,
      }),
      model,
      usage,
    },
  });
  return decision;
}

// ───────────── Plasele de siguranță: codul verifică ce a ales modelul ─────────────
export function applyGuards(call: ToolCall): Decision {
    if (call.name === "handoff_to_human") {
    const h = call.input;
    const reason: HandoffReason = MODEL_HANDOFF_REASONS.includes(h.reason) ? h.reason : "no_answer_in_knowledge_base";
    // Frazele fixe (parole, email de suport) trec mereu
    const partial = h.partial_answer?.trim() ?? "";
    const fixed = HANDOFF_PHRASES.filter((p) => partial.includes(p));
    let rest = partial;
    for (const p of fixed) rest = rest.replace(p, "");
    rest = rest.trim();
    // Restul (răspunsul la partea fără bani) trece doar dacă se bazează pe intrări reale, care nu sunt „Always”
    const restOk =
      !!rest &&
      h.confidence >= config.bot.confidenceThreshold &&
      h.kb_ids.length > 0 &&
      h.kb_ids.every((id) => kbById.has(id) && !kbById.get(id)!.alwaysHuman);
    const partialText = [restOk ? rest : "", ...fixed].filter(Boolean).join(" ");
    const parts = [partialText, HANDOFF_TEXT, h.extra_question?.trim() ?? ""];
    return {
      action: "handoff",
      text: parts.filter(Boolean).join("\n\n"),
      reason,
      summary: h.summary,
      urgent: h.urgent,
      kbIds: h.kb_ids,
      confidence: h.confidence,
      alert: h.urgent,
    };
  }

  const r = call.input;
  const toHandoff = (reason: HandoffReason): Decision => ({
    action: "handoff",
    text: HANDOFF_TEXT,
    reason,
    summary: `Agentul voia să răspundă, dar regula „${reason}” a oprit răspunsul`,
    urgent: false,
    kbIds: r.kb_ids,
    confidence: r.confidence,
    alert: false,
    overriddenFrom: "reply_to_customer",
  });

  if (!r.message.trim()) return toHandoff("no_answer_in_knowledge_base");
  if (r.confidence < config.bot.confidenceThreshold) return toHandoff("low_confidence");
  if (r.kb_ids.some((id) => !kbById.has(id))) return toHandoff("invalid_kb_reference");
  if (r.kb_ids.some((id) => kbById.get(id)!.alwaysHuman)) return toHandoff("always_human_entry");
  if (r.kb_ids.length === 0 && !STANDARD_PHRASES.some((p) => r.message.includes(p))) {
    return toHandoff("no_answer_in_knowledge_base");
  }
  return { action: "reply", text: r.message.trim(), kbIds: r.kb_ids, confidence: r.confidence };
}

// ───────────── Erorile tehnice: clientul primește totuși textul de transfer ─────────────
export type ErrorKind =
  | "budget_exhausted" // s-au terminat creditele
  | "auth" // cheie greșită sau retrasă
  | "rate_limit" // prea multe cereri
  | "overloaded" // Claude suprasolicitat / eroare la Anthropic
  | "connection" // nu am ajuns la Anthropic
  | "invalid_output" // Claude n-a apăsat un buton valid
  | "bad_request" // cererea noastră e greșită (bug la noi)
  | "unknown";

export function classifyError(err: unknown): ErrorKind {
  if (err instanceof InvalidOutputError) return "invalid_output";
  if (err instanceof Anthropic.APIConnectionError) return "connection";
  if (err instanceof Anthropic.APIError) {
    if (/credit balance is too low/i.test(err.message)) return "budget_exhausted";
    if (err.status === 401 || err.status === 403) return "auth";
    if (err.status === 429) return "rate_limit";
    if ((err.status ?? 0) >= 500) return "overloaded";
    if (err.status === 400) return "bad_request";
  }
  return "unknown";
}

function errorToHandoff(err: unknown): Decision {
  const kind = classifyError(err);
  return {
    action: "handoff",
    text: HANDOFF_TEXT,
    reason: kind === "budget_exhausted" ? "budget_exhausted" : "technical_error",
    summary: `Agentul nu a putut răspunde (eroare: ${kind})`,
    urgent: false,
    kbIds: [],
    confidence: null,
    // Erorile care nu trec singure trebuie aflate imediat
    alert: ["budget_exhausted", "auth", "bad_request", "invalid_output", "unknown"].includes(kind),
    errorKind: kind,
  };
}

function describeError(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}
