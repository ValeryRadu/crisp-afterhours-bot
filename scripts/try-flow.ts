// Testul de la cap la coadă (fără rețea): mesaj de la client → verificări → istoric → Claude → draft.
// Rulează cu: npm run try:flow
import "./test-env"; // PRIMUL import: setările de test
import "./test-env-bot-on"; // botul pornit, „mereu noapte”
import { getFakeNotesForTests, setFakeMessagesForTests, type CrispMessage } from "../src/crisp/api";
import { getDraftsForTests } from "../src/crisp/drafts";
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
  check("cu butoanele „Trimite” și „Nu răspunde”", tg?.buttons.join(",") === "send:1,skip:1");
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

  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
main();