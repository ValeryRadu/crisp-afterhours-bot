// Verifică drafturile: salvarea, textul notei private, nota în Crisp (simulat).
// Rulează cu: npm run try:draft
import "./test-env"; // PRIMUL import: setările de test
import { attachmentHandoff, type Decision } from "../src/agent";
import { getFakeNotesForTests, sendNote } from "../src/crisp/api";
import { formatDraftNote, getDraftsForTests, saveDraft } from "../src/crisp/drafts";

let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) failed++;
  console.log(ok ? "✅" : "❌", name);
}

async function main() {
  const reply: Decision = { action: "reply", text: "To sign out, click your name → Log out.", kbIds: ["KB-12"], confidence: 0.92 };
  const id1 = await saveDraft("s1", "How do I sign out?", reply);
  const id2 = await saveDraft("s2", "[file]", attachmentHandoff("file"));
  check("drafturile primesc numere diferite", id1 !== id2);
  check("draftul păstrează decizia întreagă", getDraftsForTests()[0].decision.action === "reply");

  const noteReply = formatDraftNote(id1, reply);
  check("nota spune clar că NU s-a trimis clientului", noteReply.includes("NOT sent to the customer"));
  check("nota de răspuns: încredere și sursa", noteReply.includes("0.92") && noteReply.includes("KB-12"));
  check("nota conține textul exact pentru client", noteReply.endsWith(reply.text));
  const noteHandoff = formatDraftNote(id2, attachmentHandoff("file"));
  check("nota de transfer: motivul", noteHandoff.includes("reason: attachment"));

  await sendNote("s1", noteReply);
  check("nota ajunge în chatul potrivit (simulat)", getFakeNotesForTests("s1")[0] === noteReply);
  check("în alt chat nu apare nimic", getFakeNotesForTests("s9").length === 0);

  console.log("\nCum arată nota:\n" + noteReply);
  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
main();