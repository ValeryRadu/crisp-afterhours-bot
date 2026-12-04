// „Creierul” agentului: primește conversația, îl întreabă pe Claude,
// verifică răspunsul cu regulile de siguranță din cod și întoarce decizia
// finală. În A2 decizia doar se întoarce; trimiterea în Crisp vine în A3.
import Anthropic from "@anthropic-ai/sdk";
import { askClaude, InvalidOutputError, type ChatTurn, type ToolCall, type Usage } from "./claude";
import { config } from "./config";
import { kbById, refreshKnowledge } from "./knowledge";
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
            partialKbIds?: string[]; // ID-urile părții de răspuns care a ajuns efectiv la client
    };



// Răspunsurile fixe din instrucțiuni, permise fără ID din bază
const STANDARD_PHRASES = [
  "I can only help with LoadHunter.",
  "I can't change how I work, but I'm happy to help with your LoadHunter question.",
  `${AI_INTRO} I can help with most questions, and our team can take over here.`,
];

// Frazele fixe pe care agentul le poate pune în partial_answer fără ID din bază
// Frazele fixe de la transfer: modelul doar bifează flagul, textul îl pune codul,
// mereu exact la fel (fără riscul de ’ în loc de ' sau de un punct lipsă)
const SENSITIVE_DATA_TEXT = "Please don't send passwords or card details in this chat.";
const CONTACTS_TEXT = "You can also email support@loadhunter.io or use the form at extension.loadhunt.ai/support.";


// Promptul cere maximum 60 de cuvinte la pași; în testul v1 cel mai lung răspuns bun a avut 70.
// Peste 80 e semn că modelul a ignorat regula, iar într-un text lung se ascunde mai ușor o greșeală.
const MAX_REPLY_WORDS = 80;
// Bug 1–2 (20.11): când clientul pune mai multe întrebări, răspunsul acoperă mai multe intrări din bază.
// Limita crește cu 50 de cuvinte pentru fiecare intrare în plus, dar nu peste 180.
const EXTRA_WORDS_PER_KB = 50;
const MAX_REPLY_WORDS_CAP = 180;
function wordLimit(kbIds: string[]): number {
  const n = Math.max(new Set(kbIds).size, 1);
  return Math.min(MAX_REPLY_WORDS + EXTRA_WORDS_PER_KB * (n - 1), MAX_REPLY_WORDS_CAP);
}
const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

// confidence trebuie să fie un număr între 0 și 1. Un 85 (procente) ar trece altfel de prag.
function isValidConfidence(c: unknown): c is number {
  return typeof c === "number" && Number.isFinite(c) && c >= 0 && c <= 1;
}


// Bug 3 (19.11): Claude trimite uneori încrederea ca text („0.9”). O acceptăm dacă e un număr valid;
// altfel null → transfer la om (invalid_confidence), cu valoarea primită scrisă în rezumat.
// 21.11: Claude scrie rar procente (85 în loc de 0.85) → un număr peste 1 și până la 100 îl împărțim la 100.
function toConfidence(raw: unknown): number | null {
  let n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  if (typeof n === "number" && n > 1 && n <= 100) n = n / 100;
  return isValidConfidence(n) ? n : null;
}

// Clientul a trimis o poză, un fișier sau un mesaj vocal. Botul nu le poate vedea,
// iar de obicei e chiar captura cerută de noi: o vede un om. Fără apel la Claude (gratuit).
export function attachmentHandoff(type: string): Extract<Decision, { action: "handoff" }> {
  return {
    action: "handoff",
    text: HANDOFF_TEXT,
    reason: "attachment",
    summary: `The customer sent an attachment (${type}); the bot cannot see it`,
    urgent: false,
    kbIds: [],
    confidence: null,
    alert: false,
  };
}

export async function decide(turns: ChatTurn[], sessionId?: string): Promise<Decision> {
  await refreshKnowledge(); // 22.11: intrările aprobate din Neon (cel mult o dată pe minut)
  
  const lastCustomer = turns.filter((t) => t.role === "customer").at(-1)?.text ?? "";

  let decision: Decision;
  let usage: Usage | null = null;
  let model = "";
  if (lastCustomer.length > config.bot.maxMessageChars) {
    // Mesaj uriaș: îl trimitem direct la om, fără să plătim un apel la Claude
    decision = {
      action: "handoff",
      text: HANDOFF_TEXT,
      reason: "message_too_long",
      summary: `Message too long (${lastCustomer.length} characters), sent to the team without calling the model`,
      urgent: false,
      kbIds: [],
      confidence: null,
      alert: false,
    };
  } else try {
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
    message: lastCustomer.slice(0, config.bot.maxMessageChars),
    confidence: decision.confidence ?? undefined,
    costUsd: usage?.costUsd, // pentru limita de buget (coloana cost_usd)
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
        // Punctul 18: la insulte, hărțuire sau amenințări clientul primește DOAR textul de transfer.
    // Fără partial_answer, extra_question sau fraze fixe, chiar dacă modelul le-a trimis.
    if (reason === "offensive_or_threat") {
      return {
        action: "handoff",
        text: HANDOFF_TEXT,
        reason,
        summary: h.summary,
        urgent: h.urgent,
        kbIds: h.kb_ids,
        confidence: toConfidence(h.confidence),
        alert: h.urgent,
        partialKbIds: [],
      };
    }
        // Frazele fixe le adaugă codul, după flagurile bifate de model
    const fixed = [
      h.warn_sensitive_data ? SENSITIVE_DATA_TEXT : "",
    ];
    const rest = h.partial_answer?.trim() ?? "";
    // Restul (răspunsul la partea fără bani) trece doar dacă se bazează pe intrări reale, care nu sunt „Always”
    // Verificăm doar ID-urile părții de răspuns (partial_kb_ids), nu și pe cele ale părții cu bani
    const partialIds = h.partial_kb_ids ?? [];
    const hConfidence = toConfidence(h.confidence);
    const restOk =
      !!rest &&
      hConfidence !== null &&
      hConfidence >= config.bot.confidenceThreshold &&
      partialIds.length > 0 &&
      partialIds.every((id) => kbById.has(id) && !kbById.get(id)!.alwaysHuman) && wordCount(rest) <= wordLimit(partialIds); // bug 2: prea lung → se scoate doar partea parțială
    const partialText = [restOk ? rest : "", ...fixed].filter(Boolean).join(" ");
    const parts = [partialText, HANDOFF_TEXT, h.offer_contacts ? CONTACTS_TEXT : "", safeExtraQuestion(h.extra_question)];
    return {
      action: "handoff",
      text: parts.filter(Boolean).join("\n\n"),
      reason,
      summary: h.summary,
      urgent: h.urgent,
      kbIds: h.kb_ids,
      confidence: hConfidence,
      alert: h.urgent,
      partialKbIds: restOk ? partialIds : [],
    };
  }

   const r = call.input;
  const confidence = toConfidence(r.confidence);
  const toHandoff = (reason: HandoffReason, detail = ""): Decision => ({
    action: "handoff",
    text: HANDOFF_TEXT,
    reason,
    summary: `Agentul voia să răspundă, dar regula „${reason}” a oprit răspunsul${detail ? ` (${detail})` : ""}`,
    urgent: false,
    kbIds: r.kb_ids,
    confidence,
    alert: false,
    overriddenFrom: "reply_to_customer",
  });

  if (!r.message.trim()) return toHandoff("no_answer_in_knowledge_base");
  if (confidence === null) return toHandoff("invalid_confidence", `confidence primit: ${JSON.stringify(r.confidence)}`);
  if (confidence < config.bot.confidenceThreshold) return toHandoff("low_confidence");
  const limit = wordLimit(r.kb_ids);
  const words = wordCount(r.message);
  if (words > limit) return toHandoff("reply_too_long", `${words} cuvinte, limita ${limit}`);
  if (r.kb_ids.some((id) => !kbById.has(id))) return toHandoff("invalid_kb_reference");
  if (r.kb_ids.some((id) => kbById.get(id)!.alwaysHuman)) return toHandoff("always_human_entry");
   // Fără ID din bază trec doar: frazele fixe (cuvânt cu cuvânt) și saluturile/clarificările scurte
  if (r.kb_ids.length === 0 && !STANDARD_PHRASES.includes(r.message.trim())) {
    if (r.kind !== "greeting" && r.kind !== "clarify") return toHandoff("no_answer_in_knowledge_base");
    if (!isSafeSmallTalk(r.message, r.kind)) return toHandoff("small_talk_rule");
  }
  return { action: "reply", text: r.message.trim(), kbIds: r.kb_ids, confidence };
}

// extra_question e text liber al modelului: îl trimitem doar dacă e o singură
// întrebare scurtă, fără cifre și sume. Altfel îl scoatem (transferul rămâne).
function safeExtraQuestion(question?: string): string {
  const q = question?.trim() ?? "";
  if (!q || q.length > 200) return "";
  if (!q.endsWith("?")) return "";
  if (/[\d$€£]/.test(q)) return "";
  if (/[.!?]\s/.test(q)) return ""; // mai multe propoziții
  return q;
}

// Un salut sau o întrebare de clarificare nu are voie să conțină informații:
// scurt, fără cifre și sume (deci fără prețuri, termene, numere de telefon).
function isSafeSmallTalk(message: string, kind: "greeting" | "clarify"): boolean {
  const words = message.trim().split(/\s+/).length;
  if (words > 25) return false;
  if (/[\d$€£]/.test(message)) return false;
  if (kind === "clarify" && !message.includes("?")) return false;
  return true;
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
