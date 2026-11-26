// Verifică adunarea perechilor „întrebarea clientului + răspunsul omului” (pasul 2, întrebările noi pentru bază).
// Rulează cu: npx tsx scripts/try-pairs.ts
import "./test-env"; // PRIMUL import: setările de test
import { setFakeMessagesForTests, type CrispMessage } from "../src/crisp/api";
import { rememberOwnMessage } from "../src/crisp/chats";
import { decideDraft, saveCorrection, saveDraft } from "../src/crisp/drafts";
import { collectPairs, pairsFromConversation } from "../src/kb/pairs";
import { logEvent } from "../src/log";
import { AGENT_NAME } from "../src/prompt";
import type { Decision } from "../src/agent";
 
let failed = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? "✅" : "❌"} ${name}`);
  if (!ok) failed++;
}
 
const T = Date.now();
let fp = 0;
const client = (text: string, type = "text"): CrispMessage => ({ from: "user", type, content: text, fingerprint: ++fp, timestamp: T + fp });
const human = (text: string): CrispMessage => ({ from: "operator", type: "text", content: text, fingerprint: ++fp, timestamp: T + fp, user: { nickname: "Ana" } });
const bot = (text: string): CrispMessage => ({ from: "operator", type: "text", content: text, fingerprint: ++fp, timestamp: T + fp, user: { nickname: AGENT_NAME } });
const note = (text: string): CrispMessage => ({ from: "operator", type: "note", content: text, fingerprint: ++fp, timestamp: T + fp, user: { nickname: "Ana" } });
const since = new Date(T - 1000);
 
async function main() {
  // 1. O pereche simplă
  let p = await pairsFromConversation("s1", [client("Does the extension work on Microsoft Edge?"), human("Yes, it works on Edge, install it from the Chrome Web Store.")], since);
  check("client → om = o pereche", p.length === 1 && p[0].question.includes("Edge") && p[0].answer.startsWith("Yes, it works"));
 
  // 2. Mai multe mesaje ale clientului și ale omului → unite
  p = await pairsFromConversation("s2", [client("Hi, I have a question."), client("How do I add a second mailbox?"), human("Go to Emails & Templates."), human("Then click Add mailbox and connect it.")], since);
  check("mesajele la rând se unesc într-o pereche", p.length === 1 && p[0].question.includes("second mailbox") && p[0].answer.includes("Add mailbox"));
 
  // 3. Două întrebări cu răspunsurile lor → două perechi
  p = await pairsFromConversation("s3", [client("How do I sign out of my account?"), human("Click your avatar, then Sign out."), client("And how do I delete my account?"),human("Please write to support@loadhunter.io from john.doe@gmail.com and we will do it.")], since);
  check("două schimburi → două perechi", p.length === 2);
  check("emailul clientului se maschează și în răspuns", !p[1].answer.includes("john.doe@gmail.com"));
  check("emailul companiei rămâne", p[1].answer.includes("support@loadhunter.io"));
 
  // 4. Ce se sare
  p = await pairsFromConversation("s4", [client("hi"), human("Hello! How can I help you?")], since);
  check("salut (sub 4 cuvinte) → nicio pereche", p.length === 0);
  p = await pairsFromConversation("s5", [client("How do I export my loads to Excel?"), bot("Go to Loads and click Export."), human("ok")], since);
  check("răspunsul botului nu e răspunsul omului", p.length === 0);
  p = await pairsFromConversation("s6", [client("Why is my invoice not paid yet??"), note("check stripe for this customer please"), human("I checked it, the payment is now confirmed on our side.")], since);
  check("notele private nu intră în răspuns", p.length === 1 && !p[0].answer.includes("stripe"));
  p = await pairsFromConversation("s7", [client("Here is my screenshot of the problem", "file"), human("Thanks, I can see the problem now, fixing it.")], since);
  check("fișierul clientului nu e o întrebare", p.length === 0);
  p = await pairsFromConversation("s8", [client("My phone is +37369123456, please call me back today")], since);
  check("întrebare fără răspunsul omului → nicio pereche", p.length === 0);
  p = await pairsFromConversation("s9", [client("Can you call me at +37369123456 about the trial?"), human("Sure, our team will call you at +37369123456 today.")], since);
  check("telefoanele se maschează", p.length === 1 && !p[0].question.includes("69123456") && !p[0].answer.includes("69123456"));
 
  // 5. Mesajul botului recunoscut după fingerprint (fără nume)
  const ownFp = ++fp;
  await rememberOwnMessage("s10", ownFp);
  p = await pairsFromConversation("s10", [client("How do I change my password please?"), { from: "operator", type: "text", content: "Go to Settings and click Change password.", fingerprint: ownFp, timestamp: T + ownFp }], since);
  check("mesajul botului (după fingerprint) nu e răspunsul omului", p.length === 0);
 
  // 6. collectPairs: ziua (din jurnal + Crisp) și corecturile
  setFakeMessagesForTests("day-1", [client("Can I use LoadHunter on two computers?"), human("Yes, just log in with the same account on both computers.")]);
  setFakeMessagesForTests("day-2", [client("hello there"), human("Hi!")]);
  await logEvent({ sessionId: "day-1", type: "operator_message" });
  await logEvent({ sessionId: "day-2", type: "operator_message" });
  await logEvent({ sessionId: "night-1", type: "customer_message" }); // nu a scris un om → nu se citește
 
  const decision: Decision = { action: "reply", text: "Click your avatar, then Sign out.", kbIds: ["KB-12"], confidence: 0.9 };
  const d1 = await saveDraft("night-2", "How do I log out of LoadHunter?", decision);
  await saveCorrection(d1, "Click your avatar in the top right corner, then Sign out.", "@ana", 77);
  await decideDraft(d1, "edited", "@ana");
  const d2 = await saveDraft("night-3", "How do I sign out of my account?", decision);
  await decideDraft(d2, "sent", "@ana"); // trimis fără corectură → nu intră
 
  const all = await collectPairs(since);
  check("ziua: perechea utilă e adunată, salutul nu", all.filter((x) => x.source === "day").length === 1 && all.some((x) => x.sessionId === "day-1"));
  const corr = all.find((x) => x.source === "correction");
  check("noaptea: corectura e adunată, cu textul botului și ID-ul KB", !!corr && corr.draftId === d1 && corr.botAnswer === decision.text && corr.kbIds?.[0] === "KB-12" && corr.answer.includes("top right"));
  check("draftul trimis fără corectură nu intră", !all.some((x) => x.draftId === d2));
 
  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
 
main();
 