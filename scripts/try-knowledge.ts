// Verifică baza de cunoștințe: fișierul JSON + intrările aprobate din Neon (tabelul kb_entries).
// Rulează cu: npx tsx scripts/try-knowledge.ts
import "./test-env"; // PRIMUL import: setările de test
import { applyGuards } from "../src/agent";
import { entries, kbById, knowledgeAsText, refreshKnowledge, setDbEntriesForTests } from "../src/knowledge";
 
let failed = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? "✅" : "❌"} ${name}`);
  if (!ok) failed++;
}
 
const answer = (kbIds: string[]) =>
  applyGuards({ name: "reply_to_customer", input: { message: "Some answer.", kb_ids: kbIds, confidence: 0.95, kind: "kb_answer" } });
 
async function main() {
  const fromFile = entries.length;
  const oldKb12 = kbById.get("KB-12")!.answer;
 
  // 1. Fără nimic în Neon: doar fișierul
  await refreshKnowledge(true);
  check("fără intrări în Neon → doar fișierul", entries.length === fromFile);
  check("o intrare care nu există → transfer", answer(["KB-900"]).action === "handoff");
 
  // 2. O intrare nouă și una actualizată în Neon
  setDbEntriesForTests([
    { id: "KB-900", topic: "extension", question: "Does it work on Edge?", answer: "Yes, install it from the Chrome Web Store in Edge.", handoff: "Only in the general cases", always_human: false },
    { id: "KB-12", topic: "account", question: "How do I sign out?", answer: "NEW ANSWER for KB-12.", handoff: "Only in the general cases", always_human: false },
  ]);
  await refreshKnowledge(true);
  check("intrarea nouă din Neon e folosită de bot", kbById.has("KB-900") && answer(["KB-900"]).action === "reply");
  check("intrarea nouă apare în prompt", knowledgeAsText().includes('<entry id="KB-900"'));
  check("același ID ca în fișier → câștigă Neon", kbById.get("KB-12")!.answer === "NEW ANSWER for KB-12." && oldKb12 !== "NEW ANSWER for KB-12.");
  check("numărul total = fișierul + 1 intrare nouă", entries.length === fromFile + 1);
  const ids = entries.map((e) => Number(e.id.slice(3)));
  check("ordinea e după număr (promptul rămâne la fel → cache)", ids.every((n, i) => i === 0 || ids[i - 1] < n) && entries.at(-1)!.id === "KB-900");
 
  // 3. Intrări greșite în Neon: se sar, restul bazei merge
  setDbEntriesForTests([
    { id: "XX-1", topic: "t", question: "q", answer: "a", handoff: "h", always_human: false },
    { id: "KB-901", topic: "t", question: "q", answer: "a", handoff: "Always — money topic", always_human: false },
    { id: "KB-902", topic: "billing", question: "Refund?", answer: "Our team decides.", handoff: "Always — money topic", always_human: true },
  ]);
  await refreshKnowledge(true);
  check("ID greșit din Neon → sărit", !kbById.has("XX-1"));
  check("„Always” cu always_human false → sărit", !kbById.has("KB-901"));
  check("intrarea corectă din același lot → folosită", kbById.has("KB-902"));
  check("o intrare „always_human” din Neon → răspunsul merge la om", answer(["KB-902"]).action === "handoff");
  check("după ștergerea din Neon, KB-12 revine la textul din fișier", kbById.get("KB-12")!.answer === oldKb12);
 
  // 4. Fără „force”, nu citim Neon la fiecare mesaj (cel mult o dată pe minut)
  setDbEntriesForTests([]);
  await refreshKnowledge();
  check("reîncărcare cel mult o dată pe minut", kbById.has("KB-902"));
 
  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
 
main();
 