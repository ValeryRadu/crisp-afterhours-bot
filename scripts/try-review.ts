// Verifică pasul 3b: propunerile lui Claude pentru bază și verificările din cod.
// Rulează cu: npx tsx scripts/try-review.ts
import "./test-env"; // PRIMUL import: setările de test
import { entries } from "../src/knowledge";
import type { QaPair } from "../src/kb/pairs";
import { getProposalsForTests, knownProposals, saveProposals, setProposalStatusForTests } from "../src/kb/proposals";
import { checkProposals, MAX_PROPOSALS, numberPairs, pairsAsText, reviewPairs } from "../src/kb/review";
 
let failed = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? "✅" : "❌"} ${name}`);
  if (!ok) failed++;
}
 
const day = (sessionId: string, question: string, answer: string): QaPair => ({ source: "day", sessionId, question, answer });
const kb = entries[0]; // o intrare reală din bază
const pairs: QaPair[] = [
  day("s1", "Does the extension work on Microsoft Edge?", "Yes, it works on Edge. Install it from the Chrome Web Store."),
  day("s2", "Can I use LoadHunter in the Edge browser?", "Yes, Edge works too, install it from the Chrome Web Store."),
  { source: "correction", sessionId: "s3", question: "How do I invite a teammate?", answer: "Go to Team, click Invite and ask them to check Spam too.", botAnswer: "Go to Team and click Invite.", kbIds: [kb.id], draftId: 9 },
];
const numbered = numberPairs(pairs);
const good = { kind: "new", question: "Does the extension work on Microsoft Edge?", answer: "Yes, it works on Edge. Install it from the Chrome Web Store.", reason: "2 customers asked", pair_ids: ["P2", "P3"] };
 
async function main() {
  // 1. Numerotarea și textul pentru Claude
  check("corecturile primesc primele numere (P1)", numbered.get("P1")?.source === "correction");
  const text = pairsAsText(numbered);
  check("textul perechilor are ID, sursa, kb_ids și răspunsul botului", text.includes('<pair id="P1" source="correction" kb_ids="' + kb.id + '">') && text.includes("<bot_answer>"));
  const many = Array.from({ length: 130 }, (_, i) => day(`m${i}`, `Question number ${i} about the extension`, `Answer number ${i} from the support team`));
  check("peste 100 de perechi → doar 100 ajung la Claude", numberPairs(many).size === 100);
  const long = numberPairs([day("l", "x ".repeat(900), "y ".repeat(900))]);
  check("mesajele foarte lungi se taie", pairsAsText(long).includes("[...]"));
 
  // 2. Propunerile bune trec
  let r = checkProposals([good, { kind: "update", kb_id: kb.id, question: kb.question, answer: "Go to Team, click Invite. Ask them to check Spam too.", reason: "spam", pair_ids: ["P1"] }], numbered, []);
  check("o propunere new + una update bune → amândouă trec", r.ok.length === 2 && r.dropped.length === 0);
  check("cea întrebată de 2 clienți e prima", r.ok[0].kind === "new" && (r.ok[0].evidence.clients as number) === 2);
  check("dovada conține perechile", Array.isArray(r.ok[0].evidence.pairs) && (r.ok[0].evidence.pairs as unknown[]).length === 2);
  check("lista goală e un rezultat valid", checkProposals([], numbered, []).ok.length === 0);
  check("răspuns stricat (nu e listă) → nimic, fără eroare", checkProposals("abc", numbered, []).ok.length === 0);
 
  // 3. Ce se aruncă
  const dropWhy = (p: object, known = []) => checkProposals([p], numbered, known).dropped[0]?.why ?? "(a trecut)";
  check("fără perechi-dovadă → aruncat", dropWhy({ ...good, pair_ids: [] }) === "no_evidence");
  check("pereche inexistentă (P99) → aruncat", dropWhy({ ...good, pair_ids: ["P99"] }).startsWith("unknown_pair"));
  check("update cu KB inexistent → aruncat", dropWhy({ ...good, kind: "update", kb_id: "KB-999" }).startsWith("unknown_kb_id"));
  check("update fără kb_id → aruncat", dropWhy({ ...good, kind: "update" }).startsWith("unknown_kb_id"));
  check("new cu kb_id → aruncat", dropWhy({ ...good, kb_id: kb.id }) === "new_with_kb_id");
  check("kind greșit → aruncat", dropWhy({ ...good, kind: "delete" }) === "invalid_kind");
  check("răspuns gol → aruncat", dropWhy({ ...good, answer: "  " }) === "empty_text");
  check("răspuns peste 80 de cuvinte → aruncat", dropWhy({ ...good, answer: "word ".repeat(81) }).startsWith("answer_too_long"));
  check("date mascate copiate → aruncat", dropWhy({ ...good, answer: "Write to j***@gmail.com for help with this." }) === "personal_data");
  check("întrebarea există deja în bază → aruncat", dropWhy({ ...good, question: kb.question }) === "already_in_kb");
  check("aceeași întrebare de două ori în listă → a doua aruncată", checkProposals([good, { ...good, question: "does the extension work on microsoft EDGE" }], numbered, []).dropped[0]?.why === "duplicate_in_batch");
 
  // 3b. Tema (pasul 5): doar una dintre cele existente
  r = checkProposals([{ ...good, topic: "team" }], numbered, []);
  check("tema existentă (team) → păstrată", r.ok[0]?.topic === "team");
  r = checkProposals([{ ...good, topic: "pizza" }], numbered, []);
  check("temă inventată → „features”", r.ok[0]?.topic === "features");
  r = checkProposals([{ ...good, kind: "update", kb_id: kb.id, question: kb.question, topic: "team" }], numbered, []);
  check("la update tema nu se ia (rămâne a intrării)", r.ok[0]?.topic === undefined);
 
  // 4. Semnalele pentru omul care aprobă
  r = checkProposals([{ ...good, answer: "Yes, it costs $49 per month on Edge too." }], numbered, []);
  check("sume/cifre → semnal numbers_or_money", (r.ok[0].evidence.flags as string[]).includes("numbers_or_money"));
  const alwaysEntry = entries.find((e) => e.alwaysHuman)!;
  r = checkProposals([{ ...good, kind: "update", kb_id: alwaysEntry.id, question: alwaysEntry.question }], numbered, []);
  check("update la o intrare „mereu la om” → semnal always_human_entry", (r.ok[0].evidence.flags as string[]).includes("always_human_entry"));
 
  // 5. Limita de siguranță
  const lots = Array.from({ length: MAX_PROPOSALS + 5 }, (_, i) => ({ ...good, question: `Generic question ${i} about Edge?` }));
  r = checkProposals(lots, numbered, []);
  check(`peste ${MAX_PROPOSALS} → păstrăm ${MAX_PROPOSALS}, restul aruncate cu motiv`, r.ok.length === MAX_PROPOSALS && r.dropped.every((d) => d.why === "over_safety_limit"));
 
  // 6. Propunerile deja cunoscute (în așteptare / respinse în 30 de zile)
  const [id1, id2, id3] = await saveProposals([
    { kind: "new", question: "Does the extension work on Microsoft Edge?", answer: "a", reason: "r", evidence: {} },
    { kind: "update", kbId: kb.id, question: kb.question, answer: "b", reason: "r", evidence: {} },
    { kind: "new", question: "Is there a dark mode?", answer: "c", reason: "r", evidence: {} },
  ]);
  check("saveProposals întoarce ID-urile", id1 === 1 && id2 === 2 && id3 === 3 && getProposalsForTests().length === 3);
  setProposalStatusForTests(id3, "rejected", new Date(Date.now() - 40 * 24 * 60 * 60 * 1000)); // respinsă acum 40 de zile
  let known = await knownProposals();
  check("în așteptare: intră în „deja propuse”", known.length === 2 && known.every((k) => k.status === "pending"));
  check("respinsă acum 40 de zile: nu mai intră", !known.some((k) => k.question === "Is there a dark mode?"));
  setProposalStatusForTests(id1, "rejected"); // respinsă azi
  known = await knownProposals();
  check("respinsă azi: intră", known.some((k) => k.status === "rejected" && k.question.includes("Edge")));
  check("propusă deja (respinsă) → aruncată", dropWhy(good, known as never) === "already_proposed");
  setProposalStatusForTests(id2, "rejected"); // update-ul respins nu blochează alt update la același KB
  check("update respins → alt update la același KB trece", dropWhy({ kind: "update", kb_id: kb.id, question: kb.question, answer: "x y z", reason: "r", pair_ids: ["P1"] }, (await knownProposals()) as never) === "(a trecut)");
  setProposalStatusForTests(id2, "pending");
  known = await knownProposals();
  check("update la un KB care are deja un update în așteptare → aruncat", dropWhy({ kind: "update", kb_id: kb.id, question: "Other wording of the question?", answer: "x y z", reason: "r", pair_ids: ["P1"] }, known as never).startsWith("duplicate_update"));
 
  // 7. reviewPairs cap-coadă (Claude-ul fals)
  const empty = await reviewPairs([], []);
  check("nicio pereche → Claude nu e chemat (cost 0)", empty.pairsSent === 0 && empty.model === "none" && empty.usage.costUsd === 0);
  const res = await reviewPairs(pairs, []);
  check("cu perechi → propuneri verificate", res.pairsSent === 3 && res.proposals.length === 3 && res.proposals.some((p) => p.kind === "update"));
 
  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
 
main();
 