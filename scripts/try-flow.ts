// Testul de la cap la coadă (fără rețea): mesaj de la client → verificări → istoric → Claude → draft.
// Rulează cu: npm run try:flow
import "./test-env"; // PRIMUL import: setările de test
import "./test-env-bot-on"; // botul pornit, „mereu noapte”
import { getFakeNotesForTests, setFakeMessagesForTests, type CrispMessage } from "../src/crisp/api";
import { decideDraft, getDraftsForTests, latestRejectedAt, saveCorrection } from "../src/crisp/drafts";
import { markHumanReplied } from "../src/crisp/chats";
import { processWebhook } from "../src/crisp/process";
import { getFakeTelegramEditsForTests, getFakeTelegramForTests } from "../src/telegram";

let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) failed++;
  console.log(ok ? "✅" : "❌", name);
}

const hook = (session: string, fingerprint: number, type: string, content: unknown) => ({
  website_id: "site-test",
  event: "message:send",
  data: { session_id: session, fingerprint, from: "user", origin: "chat", type, content },
});
const crispMsg = (fingerprint: number, type: string, content: unknown): CrispMessage => ({
  from: "user", type, content, fingerprint, timestamp: fingerprint,
});

async function main() {
  // 1. Întrebare simplă → draft de răspuns
  setFakeMessagesForTests("s-text", [crispMsg(1, "text", "How do I sign out or switch to another account?")]);
  await processWebhook(hook("s-text", 1, "text", "How do I sign out or switch to another account?"));
  const notes1 = getFakeNotesForTests("s-text");
  check("întrebare → o notă privată în Crisp", notes1.length === 1);
  check("nota e un draft de răspuns", notes1[0]?.includes("AI DRAFT") && notes1[0]?.includes("Reply"));
  check("draftul e salvat", getDraftsForTests().some((d) => d.sessionId === "s-text" && d.decision.action === "reply"));
  const tg = getFakeTelegramForTests()[0];
  check("draftul a ajuns în Telegram", tg?.text.includes("DRAFT #1") && tg.text.includes("How do I sign out"));
  check("cu butoanele „Trimite” „Corectează” și „Nu răspunde”", tg?.buttons.join(",") === "send:1,edit:1,skip:1");
  check("numărul mesajului din Telegram e ținut minte", getDraftsForTests()[0].telegramMessageId === 1);

  // 2. Bani → draft de transfer
  setFakeMessagesForTests("s-bani", [crispMsg(2, "text", "I want a refund")]);
  await processWebhook(hook("s-bani", 2, "text", "I want a refund"));
  check("bani → draft de transfer (reason: money)", getFakeNotesForTests("s-bani")[0]?.includes("reason: money"));

  // 3. Captură → transfer fără Claude
  setFakeMessagesForTests("s-poza", [crispMsg(3, "file", { url: "x" })]);
  await processWebhook(hook("s-poza", 3, "file", { url: "x" }));
  check("captură → draft de transfer (reason: attachment)", getFakeNotesForTests("s-poza")[0]?.includes("reason: attachment"));

  // 4. Între timp a răspuns un om → fără draft
  setFakeMessagesForTests("s-om", [
    crispMsg(4, "text", "hi"),
    { from: "operator", type: "text", content: "Hi, how can I help?", fingerprint: 5, timestamp: 5 },
  ]);
  await processWebhook(hook("s-om", 4, "text", "hi"));
  check("ultimul mesaj e al omului → fără draft", getFakeNotesForTests("s-om").length === 0);
  check("…și nimic în Telegram (3 drafturi în total)", getFakeTelegramForTests().length === 3);

    // 5. Riscul D: emailul clientului NU ajunge nemascat în Neon (drafts) și în Telegram
  const q = "My email is john.doe@example.com, I want a refund";
  setFakeMessagesForTests("s-pii", [crispMsg(6, "text", q)]);
  await processWebhook(hook("s-pii", 6, "text", q));
  const draftPii = getDraftsForTests().find((d) => d.sessionId === "s-pii");
  check("draftul din Neon NU conține emailul clientului", !!draftPii && !draftPii.customerMessage.includes("john.doe@example.com"));
  check("mesajul din Telegram NU conține emailul clientului", !getFakeTelegramForTests().at(-1)?.text.includes("john.doe@example.com"));
  check("textul pentru client rămâne neatins", draftPii?.decision.text.startsWith("Thanks for reaching out") === true);
  
    // 6. Riscul A: clientul mai scrie după primul draft → draftul vechi expiră
  setFakeMessagesForTests("s-doi", [crispMsg(7, "text", "How do I sign out?")]);
  await processWebhook(hook("s-doi", 7, "text", "How do I sign out?"));
  setFakeMessagesForTests("s-doi", [crispMsg(7, "text", "How do I sign out?"), crispMsg(8, "text", "And how do I install the extension?")]);
  await processWebhook(hook("s-doi", 8, "text", "And how do I install the extension?"));
  const doi = getDraftsForTests().filter((d) => d.sessionId === "s-doi");
  check("două drafturi în același chat → primul devine „expired”", doi.length === 2 && doi[0].status === "expired" && doi[1].status === "pending");
  check("în Telegram, primul draft arată „Înlocuit de draftul…”", getFakeTelegramEditsForTests().some((e) => e.text.includes(`DRAFT #${doi[0]?.id}`) && e.text.includes("Înlocuit")));

  // 21.11: corectura în așteptare a unui draft care expiră → „⌛ expirat”, fără butoane
  setFakeMessagesForTests("s-cor", [crispMsg(40, "text", "How do I sign out?")]);
  await processWebhook(hook("s-cor", 40, "text", "How do I sign out?"));
  const corDraft = getDraftsForTests().filter((d) => d.sessionId === "s-cor")[0];
  await saveCorrection(corDraft.id, "My corrected text.", "@ana", 4242);
  setFakeMessagesForTests("s-cor", [crispMsg(40, "text", "How do I sign out?"), crispMsg(41, "text", "And on Edge?")]);
  await processWebhook(hook("s-cor", 41, "text", "And on Edge?"));
  const corEdit = getFakeTelegramEditsForTests().find((e) => e.messageId === 4242);
  check("draft expirat → corectura lui arată „⌛ Draftul a expirat… Corectura nu s-a trimis”", !!corEdit && corEdit.text.includes("Draftul a expirat") && corEdit.text.includes("My corrected text."));


    // 7. Varianta 2: întrebarea respinsă și încă fără răspuns → un draft separat, cu etichetă
  const tick = () => new Promise((r) => setTimeout(r, 5));
  setFakeMessagesForTests("s-resp", [crispMsg(10, "text", "How do I sign out?")]);
  await processWebhook(hook("s-resp", 10, "text", "How do I sign out?"));
  const rejectedId = getDraftsForTests().filter((d) => d.sessionId === "s-resp")[0].id;
  await decideDraft(rejectedId, "rejected", "@ana");
  await tick();
  setFakeMessagesForTests("s-resp", [crispMsg(10, "text", "How do I sign out?"), { ...crispMsg(11, "text", "How do I install?"), timestamp: Date.now() }]);
  await processWebhook(hook("s-resp", 11, "text", "How do I install?"));
  const resp = getDraftsForTests().filter((d) => d.sessionId === "s-resp");
  check("respins + mesaj nou → 2 drafturi noi (întrebarea nouă + cea respinsă)", resp.length === 3);
   // 21.11: întâi B (reamintirea), apoi A (întrebarea nouă) → omul le trimite în ordinea întrebărilor
  check("primul draft nou e reamintirea B, apoi A", resp[1]?.reofferedFrom === rejectedId && resp[2]?.reofferedFrom === undefined);
  check("în Telegram reamintirea B e deasupra lui A, cu eticheta", getFakeTelegramForTests().at(-2)?.text.includes(`Întrebare respinsă în draftul #${rejectedId}`) === true && getFakeTelegramForTests().at(-1)?.text.includes("How do I install?") === true);
  check("draftul A NU expiră reamintirea B făcută chiar înainte", resp[1]?.status === "pending" && resp[2]?.status === "pending");


    // Bug 5: pentru istoricul reamintirii contează doar respingerile DE DINAINTEA draftului reamintit
  check("înainte de draftul respins nu e alt respins → fără marcaj în reamintire", (await latestRejectedAt("s-resp", rejectedId)) === null);

  // Regula 2: reoferirea respinsă și ea → a treia oară nu mai apare
  await decideDraft(resp[1].id, "rejected", "@ana");
  await decideDraft(resp[2].id, "sent", "@ana");
  await tick();
  setFakeMessagesForTests("s-resp", [crispMsg(10, "text", "How do I sign out?"), crispMsg(11, "text", "How do I install?"), { ...crispMsg(12, "text", "thanks"), timestamp: Date.now() }]);
  await processWebhook(hook("s-resp", 12, "text", "thanks"));
  check("respinsă de două ori → nu mai e reoferită (un singur draft nou)", getDraftsForTests().filter((d) => d.sessionId === "s-resp").length === 4);
  check("bug 5: reamintirea ulterioară pune marcajul după respingerile mai vechi", (await latestRejectedAt("s-resp", resp[1].id + 1))?.getTime() === resp[1].createdAt.getTime());

    // Bug 4: reamintirea a expirat nevăzută (clientul a mai scris) → se reoferă din nou
  setFakeMessagesForTests("s-exp", [crispMsg(30, "text", "How do I sign out?")]);
  await processWebhook(hook("s-exp", 30, "text", "How do I sign out?"));
  await decideDraft(getDraftsForTests().filter((d) => d.sessionId === "s-exp")[0].id, "rejected", "@ana");
  await tick();
  setFakeMessagesForTests("s-exp", [crispMsg(30, "text", "How do I sign out?"), { ...crispMsg(31, "text", "How do I install?"), timestamp: Date.now() }]);
  await processWebhook(hook("s-exp", 31, "text", "How do I install?")); // → A + B (reamintire), nimeni nu apasă
  await tick();
  setFakeMessagesForTests("s-exp", [crispMsg(30, "text", "How do I sign out?"), crispMsg(31, "text", "How do I install?"), { ...crispMsg(32, "text", "hello?"), timestamp: Date.now() }]);
  await processWebhook(hook("s-exp", 32, "text", "hello?")); // B expiră → trebuie o reamintire nouă
  const exp = getDraftsForTests().filter((d) => d.sessionId === "s-exp");
  const reminders = exp.filter((d) => d.reofferedFrom === exp[0].id);
  check("bug 4: reamintirea expirată nevăzută → se face una nouă", reminders.length === 2 && reminders[0].status === "expired" && reminders[1].status === "pending");

  // Regula 1: un om a răspuns după respingere → fără reoferire
  setFakeMessagesForTests("s-om2", [crispMsg(20, "text", "How do I sign out?")]);
  await processWebhook(hook("s-om2", 20, "text", "How do I sign out?"));
  await decideDraft(getDraftsForTests().filter((d) => d.sessionId === "s-om2")[0].id, "rejected", "@ana");
  await tick();
  await markHumanReplied("s-om2");
  await tick();
  setFakeMessagesForTests("s-om2", [crispMsg(20, "text", "How do I sign out?"), { ...crispMsg(21, "text", "And install?"), timestamp: Date.now() }]);
  await processWebhook(hook("s-om2", 21, "text", "And install?"));
  check("un om a răspuns după respingere → fără reoferire", !getDraftsForTests().some((d) => d.sessionId === "s-om2" && d.reofferedFrom));
  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
main();