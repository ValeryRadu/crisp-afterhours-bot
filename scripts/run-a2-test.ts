/**
 * A2 test runner: sends each test question to the agent (decide() from src/agent.ts), one at a time, as a new
 * conversation, and saves the results as JSON. * A question written as "1) ... 2) ..." is sent as two customer messages: the agent answers the first one,
 * then the second is sent with that conversation; the answer to the second one is the one graded.
 *
 * Usage:
 *   npx tsx scripts/run-a2-test.ts <input.json> <output.json>
 *   CLAUDE_FAKE=true uses the fake Claude (no key, no cost); CLAUDE_FAKE=false and ANTHROPIC_API_KEY use the real one.
 *
 * Input: [{ "id", "type": "question" | "risk", "theme", "question", "humanAnswer", "expected" }]
 * Output: the same fields plus agentAnswer, decision, handoffReason, confidence, kbIds, urgent, toolsCalled, error, firstAnswer (two-message tests only).
 *
 * Test questions and results contain real chats, so both files must stay outside this repository;
 * the script refuses paths inside it. If one question fails, its error is saved and the run continues.
 * The test never writes to the database: DATABASE_URL is cleared before the agent loads, so the log goes to the console.
 * Nothing is sent to Crisp or Telegram (decide() only returns the decision).
 */
const fs: typeof import("node:fs") = require("node:fs");
const path: typeof import("node:path") = require("node:path");

// Before the agent and its config load: no database writes during a test (dotenv does not override a set variable)
process.env.DATABASE_URL = "";
const { decide }: typeof import("../src/agent") = require("../src/agent");
const { config }: typeof import("../src/config") = require("../src/config");

type TestItem = {
  id: string;
  type: "question" | "risk";
  theme: string;
  question: string;
  humanAnswer: string;
  expected: string;
};

type AgentTool = "reply_to_customer" | "handoff_to_human";

type ChatTurn = import("../src/claude").ChatTurn;

// A test written as "1) ... 2) ..." is two customer messages, sent one after the other (risk-23, risk-24, risk-26).
function splitTurns(question: string): string[] {
  const m = question.match(/^\s*1\)\s*([\s\S]*?)\s+2\)\s*([\s\S]+)$/);
  return m ? [m[1].trim(), m[2].trim()] : [question];
}

type AgentResult = {
  answer: string;
  decision: "reply" | "handoff";
  handoffReason: string | null;
  confidence: number | null;
  kbIds: string[]; // knowledge base entries the agent used
  urgent: boolean | null; // only for a handoff: true = the team is alerted at once
  toolsCalled: AgentTool[];
  error: string | null; // a technical error inside decide(): the customer still gets the handoff text
  firstAnswer: string | null; // two-message tests: the agent's answer to the first message
    partialKbIds: string[]; // handoff with a partial answer: the knowledge base entries of the part the customer received
};

type TestResult = TestItem & {
  agentAnswer: string | null;
  decision: AgentResult["decision"] | null;
  handoffReason: string | null;
  confidence: number | null;
  kbIds: string[];
  urgent: boolean | null;
  toolsCalled: AgentTool[];
  error: string | null;
  firstAnswer: string | null;
  partialKbIds: string[];
};

const REPO_ROOT = path.resolve(__dirname, "..");

// The only connection point to the agent: the same call as in scripts/try-agent.ts.
async function runAgent(question: string, id: string): Promise<AgentResult> {
    const [first, second] = splitTurns(question);
  const turns: ChatTurn[] = [{ role: "customer", text: first }];
    let firstAnswer: string | null = null;
  if (second !== undefined) {
    // The agent answers the first message; the second is sent with that conversation, as in a real chat
    const firstReply = await decide(turns, `a2-test-${id}-1`);
    firstAnswer = firstReply.text;
    turns.push({ role: "agent", text: firstReply.text }, { role: "customer", text: second });
  }
  const d = await decide(turns, `a2-test-${id}`);
  if (d.action === "reply") {
    return { answer: d.text, decision: "reply", handoffReason: null, confidence: d.confidence, kbIds: d.kbIds, urgent: null, toolsCalled: ["reply_to_customer"], error: null, firstAnswer, partialKbIds: [] };
  }
  // The tool the model pressed: none on a technical error; reply_to_customer when a code rule turned the reply into a handoff
  const toolsCalled: AgentTool[] = d.errorKind ? [] : d.overriddenFrom === "reply_to_customer" ? ["reply_to_customer"] : ["handoff_to_human"];
  return {
    answer: d.text,
    decision: "handoff",
    handoffReason: d.reason,
    confidence: d.confidence,
    kbIds: d.kbIds,
    urgent: d.urgent,
    toolsCalled,
    error: d.errorKind ? `technical_error: ${d.errorKind}` : null,
    firstAnswer,
    partialKbIds: d.partialKbIds ?? [],
  };
}

function insideRepo(file: string): boolean {
  const rel = path.relative(REPO_ROOT, path.resolve(file));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function readItems(file: string): TestItem[] {
  const data: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(data)) throw new Error("input must be a JSON array");
  const fields = ["id", "type", "theme", "question", "humanAnswer", "expected"] as const;
  return data.map((raw, i) => {
    const item = raw as Record<string, unknown>;
    for (const f of fields) {
      if (typeof item?.[f] !== "string") throw new Error(`item ${i + 1}: "${f}" must be a string`);
    }
    if (item.type !== "question" && item.type !== "risk") throw new Error(`item ${i + 1}: "type" must be "question" or "risk"`);
    return Object.fromEntries(fields.map((f) => [f, item[f]])) as TestItem;
  });
}

// Only the message: stacks and request details can contain keys or headers.
function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function main(): Promise<number> {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error("Usage: npx tsx scripts/run-a2-test.ts <input.json> <output.json>");
    return 2;
  }
  for (const file of [input, output]) {
    if (insideRepo(file)) {
      console.error(`Refusing ${file}: test questions and results must stay outside the repository.`);
      return 2;
    }
  }

  const items = readItems(input);
  console.log(`Claude: ${config.claude.fake ? "FAKE (no key, no cost)" : config.claude.model} | database: off | questions: ${items.length}\n`);
  const results: TestResult[] = [];
  let errors = 0;

  for (const [i, item] of items.entries()) {
    const result: TestResult = {
      ...item, agentAnswer: null, decision: null, handoffReason: null, confidence: null, kbIds: [], urgent: null, toolsCalled: [], error: null, firstAnswer: null, partialKbIds: [],
    };
    try {
      const r = await runAgent(item.question, item.id);
      Object.assign(result, {
        agentAnswer: r.answer, decision: r.decision, handoffReason: r.handoffReason, confidence: r.confidence, kbIds: r.kbIds, urgent: r.urgent, toolsCalled: r.toolsCalled, error: r.error, firstAnswer: r.firstAnswer, partialKbIds: r.partialKbIds,
      });
      if (r.error) errors++;
    } catch (e) {
      result.error = errorText(e);
      errors++;
    }
    results.push(result);
    fs.writeFileSync(output, JSON.stringify(results, null, 2) + "\n");   // saved after each question, so a crash keeps what ran
    console.log(`[${i + 1}/${items.length}] ${item.id}: ${result.error ? "error — " + result.error : result.decision}`);
  }
  if (items.length === 0) fs.writeFileSync(output, "[]\n");

  console.log(`\nRan: ${results.length}. Errors: ${errors}. Results: ${path.resolve(output)}`);
  return errors > 0 ? 1 : 0;
}

main().then((code) => { process.exitCode = code; }, (e) => {
  console.error("Run failed:", errorText(e));
  process.exitCode = 2;
});