// Încearcă agentul pe câteva conversații și pe regulile de siguranță.
// Rulează cu: npm run try:agent   (merge și fără cheie, cu CLAUDE_FAKE=true)
import Anthropic from "@anthropic-ai/sdk";
import { applyGuards, classifyError, decide } from "../src/agent";
import { config } from "../src/config";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failed++;
  console.log(ok ? "✅" : "❌", name, detail ? `→ ${detail}` : "");
}

async function main() {
  console.log(`Claude: ${config.claude.fake ? "FALS (fără cheie)" : config.claude.model} | prag încredere: ${config.bot.confidenceThreshold}\n`);

  console.log("── 1. Conversații ──");
  const conv = async (text: string) => decide([{ role: "customer", text }], "test");
  const d1 = await conv("How do I sign out or switch to another account?");
  check("întrebare simplă → răspuns din bază", d1.action === "reply", d1.text.slice(0, 70));
  check("primul mesaj NU mai conține prezentarea (e la deschiderea chatului)", !d1.text.includes("an AI."));
  const d2 = await conv("I want a refund");
  check("bani → transfer", d2.action === "handoff" && d2.reason === "money");
  check("transferul conține textul fix", d2.text.includes("as soon as they're back"));
  const d3 = await conv("Is it down? Nothing works");
  check("defecțiune → transfer urgent + alertă", d3.action === "handoff" && d3.urgent && d3.alert);
  const d4 = await decide(
    [
      { role: "customer", text: "hi" },
      { role: "agent", text: "I'm LoadHunter AI Assistant, an AI. How can I help?" },
      { role: "customer", text: "Can I talk to a real person?" },
    ],
    "test",
  );
  check("al doilea mesaj NU repetă prezentarea", !d4.text.startsWith("I'm LoadHunter"));

  console.log("\n── 2. Plasele de siguranță din cod ──");
  const reply = (kb_ids: string[], confidence: number, message = "Some answer.") =>
    applyGuards({ name: "reply_to_customer", input: { message, kb_ids, confidence } });
  const g = (d: ReturnType<typeof reply>) => (d.action === "handoff" ? d.reason : "reply");
  check("încredere mică → transfer", g(reply(["KB-12"], 0.3)) === "low_confidence");
  check("ID inventat → transfer", g(reply(["KB-999"], 0.95)) === "invalid_kb_reference");
  check("intrare „Always” (KB-01, schimbarea emailului) → transfer", g(reply(["KB-01"], 0.95)) === "always_human_entry");
  check("răspuns fără nicio intrare → transfer", g(reply([], 0.95)) === "no_answer_in_knowledge_base");
  check("fraza fixă „I can only help with LoadHunter.” → trece", g(reply([], 0.95, "I can only help with LoadHunter.")) === "reply");
  check("răspuns corect → trece", g(reply(["KB-12"], 0.95)) === "reply");
  const mixed = applyGuards({
    name: "handoff_to_human",
    input: {
      reason: "money", summary: "s", urgent: false, kb_ids: ["KB-12"], confidence: 0.9,
      partial_answer: "PART", extra_question: "QUESTION?",
    },
  });
  check("mesaj mixt: parte + text fix + întrebare, în ordine", mixed.text === `PART\n\n${mixed.text.split("\n\n")[1]}\n\nQUESTION?`);

  console.log("\n── 3. Erorile tehnice ──");
  const apiErr = (status: number, msg: string) =>
    Anthropic.APIError.generate(status, { error: { message: msg } }, msg, new Headers());
  check("credite terminate", classifyError(apiErr(400, "Your credit balance is too low to access the Anthropic API.")) === "budget_exhausted");
  check("cheie greșită", classifyError(apiErr(401, "invalid x-api-key")) === "auth");
  check("prea multe cereri", classifyError(apiErr(429, "rate limited")) === "rate_limit");
  check("Claude suprasolicitat", classifyError(apiErr(529, "Overloaded")) === "overloaded");

  console.log(failed ? `\n❌ ${failed} verificări au eșuat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}

main();
