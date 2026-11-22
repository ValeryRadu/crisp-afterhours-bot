// Verifică pasul 4: propunerile pentru bază în Telegram (trimiterea, textul, butoanele ✅ / 🚫).
// Rulează cu: npm run try:kb-telegram
import "./test-env"; // PRIMUL import: setările de test
import { handleTelegramUpdate } from "../src/approvals";
import { entries } from "../src/knowledge";
import { MAX_PER_DAY, sendPendingProposals } from "../src/kb/notify";
import { getProposal, knownProposals, saveProposals, type NewProposal } from "../src/kb/proposals";
import { getFakeTelegramEditsForTests, getFakeTelegramForTests } from "../src/telegram";
 
let failed = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? "✅" : "❌"} ${name}`);
  if (!ok) failed++;
}
 
const kb = entries.find((e) => e.alwaysHuman)!; // o intrare reală „mereu la om”
const pair = (n: number, sessionId = `s${n}`) => ({ id: `P${n}`, source: "day", sessionId, question: `Customer question ${n}`, answer: `Support answer ${n}` });
const proposal = (q: string, clients: number, extra: Partial<NewProposal> = {}): NewProposal => ({
  kind: "new",
  question: q,
  answer: "At the moment LoadHunter is available only in English.",
  reason: "test",
  evidence: { clients, flags: [], pairs: Array.from({ length: clients }, (_, i) => pair(i + 1)) },
  ...extra,
});
const press = (data: string, messageId: number, chatId = -100123, username = "ana") =>
  handleTelegramUpdate({ callback_query: { id: "cb", data, from: { id: 5, username }, message: { message_id: messageId, text: "📚 PROPUNERE", chat: { id: chatId } } } });
 
async function main() {
  // 1. Trimiterea: întâi cele întrebate de mai mulți clienți, cel mult 10
  const [popular, update] = await saveProposals([
    proposal("Is there a Spanish version?", 5, { evidence: { clients: 5, flags: ["numbers_or_money"], pairs: [1, 2, 3, 4, 5].map((n) => pair(n)) } }),
    { kind: "update", kbId: kb.id, question: kb.question, answer: "New text for this entry.", reason: "the human answered differently", evidence: { clients: 2, flags: ["always_human_entry"], pairs: [pair(1), pair(2)] } },
  ]);
  await saveProposals(Array.from({ length: 11 }, (_, i) => proposal(`Other question ${i}?`, 1)));
  const tg = getFakeTelegramForTests();
  let r = await sendPendingProposals();
  check(`13 propuneri → se trimit ${MAX_PER_DAY}, așteaptă 3`, r.sent === MAX_PER_DAY && r.waiting === 3);
  const proposalMsgs = tg.filter((m) => m.text.startsWith("📚 PROPUNERE"));
  check("prima trimisă = cea întrebată de 5 clienți", proposalMsgs[0]?.text.includes(`#${popular}`) && proposalMsgs[0].text.includes("5 clienți"));
  check("a doua = update-ul (2 clienți)", proposalMsgs[1]?.text.includes(`#${update}`) && proposalMsgs[1].text.includes(`actualizare ${kb.id}`));
  check("linia „încă 3 propuneri așteaptă”", tg.some((m) => m.text.startsWith("ℹ️ Încă 3 propuneri așteaptă")));
  check("butoanele kbok / kbno", proposalMsgs[0]?.buttons.join(",") === `kbok:${popular},kbno:${popular}`);
 
  // 2. Textul
  const t0 = proposalMsgs[0].text;
  check("semnalul cifre/sume e afișat", t0.includes("⚠️ Conține cifre sau sume"));
  check("din dovadă: doar 3 perechi + „… și încă 2”", (t0.match(/• Clientul:/g) ?? []).length === 3 && t0.includes("… și încă 2"));
  check("dovada are linkul Crisp", t0.includes("https://app.crisp.chat/website/site-test/inbox/s1/"));
  const t1 = proposalMsgs[1].text;
  check("la update: textul de acum din bază, pentru comparație", t1.includes(`Acum în bază (${kb.id}):`) && t1.includes(kb.answer.slice(0, 40)) && t1.includes("New text for this entry."));
  check("la update „mereu la om”: semnalul e afișat", t1.includes("⚠️ Intrare „mereu la om”"));
 
  // 3. A doua zi: pleacă doar cele rămase, fără dubluri
  const before = tg.length;
  r = await sendPendingProposals();
  check("a doua zi: se trimit cele 3 rămase, fără „încă”", r.sent === 3 && r.waiting === 0 && tg.length - before === 3);
  r = await sendPendingProposals();
  check("nimic nou → nu se trimite nimic (fără mesaje goale)", r.sent === 0 && r.waiting === 0);
 
  // 4. Butoanele
  const msgId = 501;
  await press(`kbok:${popular}`, msgId);
  check("✅ → propunerea e aprobată", (await getProposal(popular))?.status === "approved");
  const edits = getFakeTelegramEditsForTests();
  check("✅ → mesajul primește „Aprobat de @ana” (butoanele dispar)", edits.some((e) => e.messageId === msgId && e.text.includes("✅ Aprobat de @ana")));
  const editsBefore = edits.length;
  await press(`kbno:${popular}`, msgId, -100123, "ion");
  check("apăsare după decizie → rămâne aprobată, mesajul nu se schimbă", (await getProposal(popular))?.status === "approved" && edits.length === editsBefore);
  await press(`kbno:${update}`, 502);
  check("🚫 → propunerea e respinsă", (await getProposal(update))?.status === "rejected");
  await press(`kbok:3`, 503, -999);
  check("apăsare din alt chat → ignorată", (await getProposal(3))?.status === "pending");
  await press(`kbok:999`, 504);
  check("propunere inexistentă → nimic, fără eroare", edits.length === editsBefore + 1);
 
  // 5. Cele aprobate intră în lista „deja propuse” (ca să nu fie propuse din nou până la pasul 5)
  const known = await knownProposals();
  check("aprobată → în lista „deja propuse”", known.some((k) => k.status === "approved" && k.question === "Is there a Spanish version?"));
 
  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
 
main();
 