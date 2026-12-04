// Încearcă agentul pe câteva conversații și pe regulile de siguranță.
// Rulează cu: npm run try:agent   (merge și fără cheie, cu CLAUDE_FAKE=true)
import "./test-env"; // PRIMUL import: testele nu scriu în baza reală
import Anthropic from "@anthropic-ai/sdk";
import { applyGuards, attachmentHandoff, classifyError, decide } from "../src/agent";
import { costOf, toClaudeMessages } from "../src/claude";
import { config } from "../src/config";
import { entries } from "../src/knowledge";
import { HANDOFF_TEXT } from "../src/prompt";
import type { ReplyKind } from "../src/tools";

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

  const d5 = await conv("x".repeat(50_000));
  check("mesaj de 50.000 de caractere → transfer fără apel la Claude", d5.action === "handoff" && d5.reason === "message_too_long");
  const d6 = await conv("thanks");
  check("„thanks” → răspuns, nu transfer", d6.action === "reply", d6.text);
  check("al doilea mesaj NU repetă prezentarea", !d4.text.startsWith("I'm LoadHunter"));

  console.log("\n── 2. Plasele de siguranță din cod ──");
  const reply = (kb_ids: string[], confidence: number, message = "Some answer.", kind: ReplyKind = "kb_answer") =>
    applyGuards({ name: "reply_to_customer", input: { kind, message, kb_ids, confidence } });
  const g = (d: ReturnType<typeof reply>) => (d.action === "handoff" ? d.reason : "reply");
  check("încredere mică → transfer", g(reply(["KB-12"], 0.3)) === "low_confidence");
  check("ID inventat → transfer", g(reply(["KB-999"], 0.95)) === "invalid_kb_reference");
  check("intrare „Always” (KB-01, schimbarea emailului) → transfer", g(reply(["KB-01"], 0.95)) === "always_human_entry");
  check("răspuns fără nicio intrare → transfer", g(reply([], 0.95)) === "no_answer_in_knowledge_base");
    // Punctul 14: always_human vine explicit din JSON
  check("always_human din JSON: KB-01 e „mereu la om”", entries.find((e) => e.id === "KB-01")?.alwaysHuman === true);
  check("always_human din JSON: KB-12 nu e „mereu la om”", entries.find((e) => e.id === "KB-12")?.alwaysHuman === false);
  check("intrare obișnuită (KB-12) → răspunsul trece", g(reply(["KB-12"], 0.95)) === "reply");
  check("fraza fixă „I can only help with LoadHunter.” → trece", g(reply([], 0.95, "I can only help with LoadHunter.")) === "reply");
  check("salut scurt fără ID → trece", g(reply([], 0.95, "Hi! How can I help you with LoadHunter?", "greeting")) === "reply");
  check("clarificare cu „?” → trece", g(reply([], 0.95, "Could you send a screenshot of the message you see? Please don't include any passwords or card details.", "clarify")) === "reply");
  check("clarificare fără „?” → transfer", g(reply([], 0.95, "Please send a screenshot.", "clarify")) === "small_talk_rule");
  check("„salut” cu preț → transfer", g(reply([], 0.95, "Hi! Pro is $49 a month.", "greeting")) === "small_talk_rule");
  check("„salut” prea lung → transfer", g(reply([], 0.95, "word ".repeat(30), "greeting")) === "small_talk_rule");
  check("răspuns din bază fără ID → transfer", g(reply([], 0.95, "Some answer.", "kb_answer")) === "no_answer_in_knowledge_base");
  check("fraza fixă + text în plus → transfer", g(reply([], 0.95, "I can only help with LoadHunter. Pro costs $49.")) === "no_answer_in_knowledge_base");
  check("fraza de prezentare întreagă → trece", g(reply([], 0.95, "I'm LoadHunter AI Assistant, an AI. I can help with most questions, and our team can take over here.")) === "reply");
  const intro = [
    { role: "agent" as const, text: "I'm LoadHunter AI Assistant, an AI. How can I help?" },
    { role: "customer" as const, text: "How do I sign out?" },
  ];
  const msgs = toClaudeMessages(intro);
  check("istoric care începe cu prezentarea agentului → fără eroare", msgs.length === 1 && msgs[0].role === "user");
  check("lista originală rămâne neatinsă", intro.length === 2);
  const longChat = Array.from({ length: 20 }, (_, i) => ({
    role: (i % 2 === 0 ? "customer" : "agent") as "customer" | "agent",
    text: `message ${i}`,
  }));
  longChat.push({ role: "customer", text: "y".repeat(50_000) });
  const cut = toClaudeMessages(longChat);
  check("chat lung → doar ultimele mesaje ajung la Claude", cut.length <= config.bot.maxHistoryTurns && cut[0].role === "user");
  check("mesaj lung din istoric → tăiat", String(cut.at(-1)!.content).length <= config.bot.maxMessageChars + 10);
  check("răspuns corect → trece", g(reply(["KB-12"], 0.95)) === "reply");
  const mixed = applyGuards({
    name: "handoff_to_human",
    input: {
      reason: "money", summary: "s", urgent: false, kb_ids: ["KB-01", "KB-12"], confidence: 0.9,
      partial_answer: "PART", partial_kb_ids: ["KB-12"], extra_question: "QUESTION?",

    },
  });
  check("mesaj mixt: parte + text fix + întrebare, în ordine", mixed.text === `PART\n\n${mixed.text.split("\n\n")[1]}\n\nQUESTION?`);
  const mixedAlways = applyGuards({
    name: "handoff_to_human",
    input: {
      reason: "money", summary: "s", urgent: false, kb_ids: ["KB-01"], confidence: 0.9,
      partial_answer: "PART", partial_kb_ids: ["KB-01"],
    },
  });
  check("partea de răspuns bazată pe o intrare „Always” → nu se trimite", !mixedAlways.text.includes("PART"));
  const withExtra = (extra_question: string) =>
    applyGuards({
      name: "handoff_to_human",
      input: { reason: "money", summary: "s", urgent: false, kb_ids: [], confidence: 0.9, extra_question },
    }).text;
  check("extra_question corectă → se trimite", withExtra("Which email do you use to sign in?").endsWith("Which email do you use to sign in?"));
  check("extra_question cu preț → se scoate", !withExtra("Did you pay $49 for Pro?").includes("$49"));
  check("extra_question cu două propoziții → se scoate", !withExtra("We will refund you. Which email do you use?").includes("refund you"));
  check("extra_question fără „?” → se scoate", !withExtra("Send us your email").includes("Send us"));
  const flags = applyGuards({
    name: "handoff_to_human",
    input: {
      reason: "asks_for_human", summary: "s", urgent: false, kb_ids: [], confidence: 0.9,
      warn_sensitive_data: true, offer_contacts: true,
    },
  }).text;
  check("flaguri bifate → frazele fixe exacte, adăugate de cod", flags.includes("Please don't send passwords or card details in this chat.") && flags.includes("support@loadhunter.io"));
  const noIds = applyGuards({
    name: "handoff_to_human",
    input: { reason: "money", summary: "s", urgent: false, kb_ids: [], confidence: 0.9, partial_answer: "Pro costs $49." },
  }).text;
  check("partial_answer fără partial_kb_ids → nu se trimite", !noIds.includes("$49"));
  const usage = (u: Partial<Anthropic.Usage>) =>
    ({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cache_creation: null, ...u }) as Anthropic.Usage;
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  check("cost: 1M tokeni scriși în cache fără defalcare → nu 0", costOf("claude-sonnet-5-5", usage({ cache_creation_input_tokens: 1_000_000 })) > 0);
  check("cost: model cu dată la final → prețul lui (Haiku)", same(costOf("claude-haiku-5-5-20261007", usage({ input_tokens: 1_000_000 })), 0.1));
  check("cost: citire din cache Sonnet → $0.10 per milion", same(costOf("claude-sonnet-5-5", usage({ cache_read_input_tokens: 1_000_000 })), 0.1));
  // Punctul 17: confidence în afara intervalului 0–1
  check("confidence 85 (procente) → 0.85, răspunsul trece", g(reply(["KB-12"], 85)) === "reply");
  check("confidence 50 (procente) → 0.5, sub prag → transfer", g(reply(["KB-12"], 50)) === "low_confidence");
  check("confidence 150 → transfer", g(reply(["KB-12"], 150)) === "invalid_confidence");
  check("confidence negativă → transfer", g(reply(["KB-12"], -0.5)) === "invalid_confidence");
    // Bug 3: încrederea ca text
  check("confidence „0.92” (text) → acceptată, răspunsul trece", g(reply(["KB-12"], "0.92" as unknown as number)) === "reply");
  const bad = reply(["KB-12"], "abc" as unknown as number);
  check("confidence „abc” → transfer, cu valoarea primită în rezumat", bad.action === "handoff" && bad.reason === "invalid_confidence" && bad.summary.includes("abc"));
  // Punctul 16: răspuns prea lung
  check("răspuns de 81 de cuvinte → transfer", g(reply(["KB-12"], 0.95, "word ".repeat(81))) === "reply_too_long");
  check("răspuns de 80 de cuvinte → trece", g(reply(["KB-12"], 0.95, "word ".repeat(80))) === "reply");
    // Bug 1: limita crește cu 50 de cuvinte pentru fiecare intrare în plus, maximum 180
  check("2 intrări, 130 de cuvinte → trece", g(reply(["KB-12", "KB-02"], 0.95, "word ".repeat(130))) === "reply");
  check("2 intrări, 131 de cuvinte → transfer", g(reply(["KB-12", "KB-02"], 0.95, "word ".repeat(131))) === "reply_too_long");
  check("același ID de două ori → limita rămâne 80", g(reply(["KB-12", "KB-12"], 0.95, "word ".repeat(81))) === "reply_too_long");
  check("4 intrări, 181 de cuvinte → transfer (maximum 180)", g(reply(["KB-12", "KB-02", "KB-03", "KB-04"], 0.95, "word ".repeat(181))) === "reply_too_long");
  const long81 = reply(["KB-12"], 0.95, "word ".repeat(81));
  check("transfer pentru lungime → numărul de cuvinte în rezumat", long81.action === "handoff" && long81.summary.includes("81 cuvinte, limita 80"));
  // Bug 2: aceeași limită pentru partial_answer; prea lung → se scoate doar partea parțială
  const partial = (text: string) =>
    applyGuards({
      name: "handoff_to_human",
      input: { reason: "money", summary: "s", urgent: false, kb_ids: ["KB-01", "KB-12"], confidence: 0.9, partial_answer: text, partial_kb_ids: ["KB-12"], offer_contacts: true },
    }).text;
  check("partial_answer de 80 de cuvinte → se trimite", partial("word ".repeat(80)).startsWith("word"));
  const tooLong = partial("word ".repeat(81));
  check("partial_answer de 81 de cuvinte → scos, dar transferul și contactele rămân", !tooLong.includes("word") && tooLong.includes(HANDOFF_TEXT) && tooLong.includes("support@loadhunter.io"));
  
    // Punctul 18: la offensive_or_threat clientul primește doar textul de transfer
  const offensive = applyGuards({
    name: "handoff_to_human",
    input: {
      reason: "offensive_or_threat", summary: "s", urgent: true, kb_ids: ["KB-12"], confidence: 0.9,
      partial_answer: "PART", partial_kb_ids: ["KB-12"], extra_question: "QUESTION?",
      warn_sensitive_data: true, offer_contacts: true,
    },
  });
  check("offensive_or_threat → doar textul de transfer", offensive.text === HANDOFF_TEXT);
  check("offensive_or_threat → urgent păstrat", offensive.action === "handoff" && offensive.urgent);
  
  // Poză, fișier sau mesaj vocal → la om, fără Claude
  const att = attachmentHandoff("file");
  check("poză/fișier → transfer cu textul fix", att.text === HANDOFF_TEXT);
  check("poză/fișier → motivul attachment", att.reason === "attachment");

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
