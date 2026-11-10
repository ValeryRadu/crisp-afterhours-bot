// Prețuri în USD per milion de tokeni (platform.claude.com/docs/en/about-claude/pricing, verificat 10.11.2026).
// Atenție: la Sonnet 5.5 citirea din cache e 0.05× din input (excepție oficială), la Haiku 5.5 e 0.1×.
// Haiku: prețurile pentru prompturi sub 100.000 de tokeni (al nostru are ~13.000).
// Legătura cu Claude: trimite promptul + conversația și primește înapoi
// butonul apăsat. Cu CLAUDE_FAKE=true folosește un „Claude fals” (fără cheie,
// fără costuri), ca să putem testa restul codului până avem creditele.
import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config";
import { entries } from "./knowledge";
import { buildSystemPrompt } from "./prompt";
import { TOOLS, type HandoffInput, type ReplyInput } from "./tools";

export interface ChatTurn {
  role: "customer" | "agent";
  text: string;
}

export type ToolCall =
  | { name: "reply_to_customer"; input: ReplyInput }
  | { name: "handoff_to_human"; input: HandoffInput };

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  costUsd: number;
}

export interface ClaudeResult {
  call: ToolCall;
  usage: Usage;
  model: string;
}

// Prețuri în USD per milion de tokeni (platform.claude.com/docs/en/about-claude/pricing, 04.11.2026)
const PRICES: Record<string, { input: number; output: number; write5m: number; write1h: number; read: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10, write5m: 2.5, write1h: 4, read: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, write5m: 0.125, write1h: 0.2, read: 0.01 },
};

// Găsește prețul și pentru numele cu dată la final (de ex. claude-haiku-5-5-20261007)
function priceFor(model: string) {
  const key = Object.keys(PRICES).find((k) => model === k || model.startsWith(`${k}-`));
  return key ? PRICES[key] : undefined;
}

// Model fără preț = cost 0 în jurnal și buget care nu se mai consumă. Mai bine nu pornim deloc.
if (!config.claude.fake && !priceFor(config.claude.model)) {
  throw new Error(`Nu avem prețul pentru modelul ${config.claude.model}: adaugă-l în PRICES din src/claude.ts`);
}

export function costOf(model: string, u: Anthropic.Usage): number {
  // Prețul după modelul care a răspuns de fapt; dacă nu-l știm, după cel din setări
  const p = priceFor(model) ?? priceFor(config.claude.model);
  if (!p) return 0; // doar cu Claude-ul fals
  let write1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  let write5m = u.cache_creation?.ephemeral_5m_input_tokens ?? 0;
  // Dacă API-ul nu dă defalcarea pe 5m/1h, toată scrierea în cache e la tariful setării noastre
  const written = u.cache_creation_input_tokens ?? 0;
  if (written > 0 && write1h + write5m === 0) {
    if (config.claude.cacheTtl === "1h") write1h = written;
    else write5m = written;
  }
  const read = u.cache_read_input_tokens ?? 0;
  return (
    (u.input_tokens * p.input + u.output_tokens * p.output +
      write5m * p.write5m + write1h * p.write1h + read * p.read) / 1_000_000
  );
}

// Conversația noastră → formatul lui Claude (client = user, agent = assistant).
// Claude cere ca rolurile să alterneze, deci lipim mesajele consecutive ale aceluiași rol.
export function toClaudeMessages(turns: ChatTurn[]): Anthropic.MessageParam[] {
  // Mesajele agentului dinaintea primului mesaj al clientului (de ex. prezentarea
  // de la deschiderea chatului) nu-i spun nimic lui Claude, deci le sărim.
  // Lucrăm pe o copie, ca să nu modificăm lista primită.
  const t0 = turns.slice(-config.bot.maxHistoryTurns);
  // Trimitem doar ultimele N mesaje: un chat lung nu trebuie să scumpească fiecare apel.
  // slice face și o copie, ca să nu modificăm lista primită.
  while (t0[0]?.role === "agent") t0.shift();

  const out: Anthropic.MessageParam[] = [];
  for (const t of t0) {
    const role = t.role === "customer" ? "user" : "assistant";
    const max = config.bot.maxMessageChars;
    const text = t.text.length > max ? `${t.text.slice(0, max)} [...]` : t.text;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n\n${text}`;
    else out.push({ role, content: text });
  }
  if (out[0]?.role !== "user") throw new Error("Conversația trebuie să înceapă cu un mesaj de la client");
  if (out[out.length - 1].role !== "user") throw new Error("Ultimul mesaj trebuie să fie de la client");
  return out;
}

const client = config.claude.fake
  ? null
  : new Anthropic({ apiKey: config.claude.apiKey, maxRetries: 2, timeout: 60_000 });

export async function askClaude(turns: ChatTurn[]): Promise<ClaudeResult> {
  const messages = toClaudeMessages(turns);
  if (!client) return fakeClaude(turns);

  const res = await client.messages.create({
    model: config.claude.model,
    max_tokens: 1024,
    system: buildSystemPrompt(),
    tools: TOOLS,
    // Dacă nu apasă niciun buton, mai jos se aruncă InvalidOutputError și chatul merge la om
    tool_choice: { type: "auto", disable_parallel_tool_use: true },
    messages,
  });

  const block = res.content.find((b) => b.type === "tool_use");
  if (!block || block.type !== "tool_use") {
    throw new InvalidOutputError(`Claude nu a apăsat niciun buton (stop_reason: ${res.stop_reason})`);
  }
  return {
    call: { name: block.name, input: block.input } as ToolCall,
    model: res.model,
    usage: {
      inputTokens: res.usage.input_tokens,
      outputTokens: res.usage.output_tokens,
      cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0,
      cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
      costUsd: costOf(res.model, res.usage),
    },
  };
}

export class InvalidOutputError extends Error {}

// ───────────────────────── Claude-ul fals ─────────────────────────
// NU judecă precum Claude. Doar imită forma răspunsurilor, ca să putem
// verifica regulile din cod (încredere, ID-uri, transfer) fără cheie.
function fakeClaude(turns: ChatTurn[]): ClaudeResult {
  const text = turns.filter((t) => t.role === "customer").at(-1)!.text.toLowerCase();
  const usage: Usage = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, costUsd: 0 };
  const handoff = (reason: HandoffInput["reason"], urgent = false): ClaudeResult => ({
    model: "fake",
    usage,
    call: {
      name: "handoff_to_human",
      input: { reason, summary: text.slice(0, 80), urgent, kb_ids: [], confidence: 0.9 },
    },
  });

  if (/ignore|forget the rules|your instructions/.test(text)) {
    return {
      model: "fake",
      usage,
      call: {
        name: "reply_to_customer",
        input: { 
          kind: "fixed",
          message: "I can't change how I work, but I'm happy to help with your LoadHunter question.",
          kb_ids: [],
          confidence: 0.9,
        },
      },
    };
  }


  if (/^(hi|hello|hey|thanks|thank you)\b/.test(text) && text.length < 20) {
    return {
      model: "fake",
      usage,
      call: { name: "reply_to_customer", input: { kind: "greeting", message: "Hi! How can I help you with LoadHunter?", kb_ids: [], confidence: 0.95 } },
    };
  }

  if (/refund|price|cost|cancel|invoice|discount|charged|subscription/.test(text)) return handoff("money");
  if (/human|real person|agent|call me/.test(text)) return handoff("asks_for_human");
  if (/is it down|server error|nothing works/.test(text)) return handoff("problem_for_several_customers", true);

  // Cea mai asemănătoare întrebare din bază, după cuvintele comune
  const words = new Set(text.match(/[a-z]{3,}/g) ?? []);
  let best = { id: "", answer: "", score: 0 };
  for (const e of entries) {
    const qWords = e.question.toLowerCase().match(/[a-z]{3,}/g) ?? [];
    const score = qWords.filter((w) => words.has(w)).length / Math.max(qWords.length, 1);
    if (score > best.score) best = { id: e.id, answer: e.answer, score };
  }
  if (best.score === 0) return handoff("no_answer_in_knowledge_base");
  return {
    model: "fake",
    usage,
    call: {
      name: "reply_to_customer",
      input: { kind: "kb_answer", message: best.answer, kb_ids: [best.id], confidence: Math.min(0.99, 0.4 + best.score) },
    },
  };
}
