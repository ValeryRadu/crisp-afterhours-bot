// Verifică butoanele din Telegram (fără rețea): Trimite, Nu răspunde, apăsare dublă, om care a răspuns între timp.
// Rulează cu: npm run try:approvals
import "./test-env"; // PRIMUL import: setările de test
import { attachmentHandoff, type Decision } from "../src/agent";
import { handleTelegramUpdate } from "../src/approvals";
import { getFakeSentToCustomerForTests, isMarkedNeedsHumanForTests } from "../src/crisp/api";
import { markHumanReplied } from "../src/crisp/chats";
import { getDraft, saveDraft } from "../src/crisp/drafts";
import { getFakeTelegramEditsForTests } from "../src/telegram";

let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) failed++;
  console.log(ok ? "✅" : "❌", name);
}

const GROUP = Number(process.env.TELEGRAM_CHAT_ID);
const press = (data: string, chatId = GROUP, messageId = 1) =>
  handleTelegramUpdate({
    callback_query: { id: "q", data, from: { username: "ana" }, message: { message_id: messageId, text: "DRAFT", chat: { id: chatId } } },
  });

async function main() {
  const reply: Decision = { action: "reply", text: "To sign out, click your name → Log out.", kbIds: ["KB-12"], confidence: 0.93 };

  // 1. Trimite → clientul primește răspunsul
  const d1 = await saveDraft("s1", "How do I sign out?", reply);
  await press(`send:${d1}`);
  check("„Trimite” → clientul primește exact textul draftului", getFakeSentToCustomerForTests("s1")[0] === reply.text);
  check("draftul devine „sent”", (await getDraft(d1))?.status === "sent");
  check("în Telegram apare „Trimis de @ana”", getFakeTelegramEditsForTests().at(-1)?.text.includes("Trimis de @ana") === true);
  check("un răspuns NU marchează chatul „așteaptă om”", !isMarkedNeedsHumanForTests("s1"));

  // 2. Apăsare dublă → a doua nu mai trimite nimic
  await press(`send:${d1}`);
  check("apăsare dublă → clientul primește o singură dată", getFakeSentToCustomerForTests("s1").length === 1);

  // 3. Nu răspunde → nimic la client
  const d2 = await saveDraft("s2", "hi", reply);
  await press(`skip:${d2}`);
  check("„Nu răspunde” → clientul nu primește nimic", getFakeSentToCustomerForTests("s2").length === 0);
  check("draftul devine „rejected”", (await getDraft(d2))?.status === "rejected");
  check("„Nu răspunde” → chatul marcat „unresolved” + needs-human", isMarkedNeedsHumanForTests("s2"));

  // 4. Transfer → textul de transfer + marcaj „așteaptă om”
  const d3 = await saveDraft("s3", "[file]", attachmentHandoff("file"));
  await press(`send:${d3}`);
  check("transfer → clientul primește textul de transfer", getFakeSentToCustomerForTests("s3")[0]?.startsWith("Thanks for reaching out") === true);
  check("transfer → chatul marcat „unresolved” + needs-human", isMarkedNeedsHumanForTests("s3"));

  // 5. Între timp a răspuns un om → expirat
  const d4 = await saveDraft("s4", "hi", reply);
  await new Promise((r) => setTimeout(r, 5));
  await markHumanReplied("s4");
  await press(`send:${d4}`);
  check("a răspuns un om după draft → nu se trimite nimic", getFakeSentToCustomerForTests("s4").length === 0);
  check("draftul devine „expired”", (await getDraft(d4))?.status === "expired");

  // 6. Apăsare din alt grup → ignorată
  const d5 = await saveDraft("s5", "hi", reply);
  await press(`send:${d5}`, -999);
  check("buton apăsat în alt chat → ignorat", (await getDraft(d5))?.status === "pending");

  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
main();