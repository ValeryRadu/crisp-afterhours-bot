// Verifică citatele din Telegram (bara colorată din stânga), trimise ca „entities”, fără parse_mode.
// Rulează cu: npm run try:telegram-format
import "./test-env"; // PRIMUL import: setările de test
import type { Decision } from "../src/agent";
import { handleTelegramUpdate } from "../src/approvals";
import { saveDraft, setDraftTelegramMessage } from "../src/crisp/drafts";
import type { Proposal } from "../src/kb/proposals";
import {
  formatDraftForTelegram,
  formatProposalForTelegram,
  getFakeTelegramEditsForTests,
  quote,
  rich,
  withLine,
  type TgMessage,
} from "../src/telegram";
 
let failed = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? "✅" : "❌"} ${name}`);
  if (!ok) failed++;
}
 
// Textul fiecărui citat, exact cum îl va tăia Telegram după offset + lungime
const quotes = (m: TgMessage) => m.entities.filter((e) => e.type === "blockquote").map((e) => m.text.slice(e.offset, e.offset + e.length));
const inside = (m: TgMessage) => m.entities.every((e) => e.offset >= 0 && e.length > 0 && e.offset + e.length <= m.text.length);
 
async function main() {
  // 1. Construcția
  let m = rich(["Clientul:", quote("How do I install?"), "Răspuns:", quote("Open the Chrome Web Store.")]);
  check("două citate, cu textul exact", quotes(m).join("|") === "How do I install?|Open the Chrome Web Store.");
  check("textul e simplu, fără etichete HTML", !m.text.includes("<blockquote>"));
 
  m = rich(["👋 Bună, ănîșț:", quote("Salut 😀 <3 & *bold* _x_ </blockquote>")]);
  check("emoji și diacritice înainte de citat → poziția e corectă", quotes(m)[0] === "Salut 😀 <3 & *bold* _x_ </blockquote>");
  check("<3, &, *, _ rămân exact cum le-a scris clientul (fără escapare)", m.text.includes("<3 & *bold* _x_ </blockquote>"));
 
  m = rich(["A", quote(""), "B"]);
  check("citat gol → fără citat (Telegram ar da eroare)", m.entities.length === 0);
 
  // 2. Mesaje foarte lungi
  m = rich(["Început", quote("x".repeat(5000)), "Final"]);
  check("mesaj de 5000+ caractere → tăiat la 4000", m.text.length === 4000);
  check("citatul tăiat nu iese din text", inside(m) && m.entities.length === 1);
  m = rich(["y".repeat(3990), quote("z".repeat(100))]);
  check("citat care începe aproape de limită → scurtat, tot în text", inside(m));
 
  // 3. Adăugarea unui rând (după apăsarea butonului) păstrează citatele
  const base = rich(["📝 DRAFT #1", quote("question"), quote("answer")]);
  const after = withLine(base, "✅ Trimis de @ana.");
  check("withLine: rândul nou e la final", after.text.endsWith("\n\n✅ Trimis de @ana."));
  check("withLine: citatele rămân aceleași", JSON.stringify(after.entities) === JSON.stringify(base.entities) && quotes(after).join("|") === "question|answer");
 
  // 4. Draftul
  const reply: Decision = { action: "reply", text: "Install it from the Chrome Web Store <3 & enjoy.", kbIds: ["KB-03"], confidence: 0.92 } as Decision;
  const draft = formatDraftForTelegram(7, "session_x", "How do I install? <b>pls</b>", reply);
  check("draftul: 2 citate (clientul + răspunsul botului)", quotes(draft).join("|") === "How do I install? <b>pls</b>|Install it from the Chrome Web Store <3 & enjoy.");
  check("draftul: fără liniuțele ———", !draft.text.includes("———"));
  check("draftul: antetul și linkul Crisp sunt în afara citatelor", draft.text.startsWith("📝 DRAFT #7") && draft.text.includes("https://app.crisp.chat/website/") && !quotes(draft).some((q) => q.includes("app.crisp.chat")));
 
  // 5. Propunerea pentru bază
  const p: Proposal = {
    id: 3, kind: "update", kbId: "KB-12", topic: undefined, status: "pending",
    question: "How do I sign out?", answer: "Click your avatar, then Sign out.", reason: "r",
    evidence: { clients: 1, flags: [], pairs: [{ source: "day", sessionId: "s1", question: "how to log out??", answer: "avatar → Sign out" }] },
  };
  const prop = formatProposalForTelegram(p, "Old answer text.");
  check("propunerea: citate pentru textul vechi, cel propus, client și om", quotes(prop).join("|") === "Old answer text.|Click your avatar, then Sign out.|how to log out??|avatar → Sign out");
  check("propunerea: fără liniuțele ———", !prop.text.includes("———"));
 
  // 6. Butonul „Trimite”: editarea păstrează citatele primite de la Telegram
  const decision: Decision = { action: "reply", text: "Hello!", kbIds: [], confidence: 0.9, kind: "greeting" } as Decision;
  const draftId = await saveDraft("s-fmt", "hi there friend", decision);
  await setDraftTelegramMessage(draftId, 777);
  const shown = formatDraftForTelegram(draftId, "s-fmt", "hi there friend", decision);
  await handleTelegramUpdate({
    callback_query: { id: "cb", data: `send:${draftId}`, from: { id: 5, username: "ana" }, message: { message_id: 777, text: shown.text, entities: shown.entities, chat: { id: -100123 } } },
  });
  const edit = getFakeTelegramEditsForTests().find((e) => e.messageId === 777);
  check("după „✅ Trimite”: rândul „Trimis de @ana” + citatele rămân", !!edit && edit.text.includes("Trimis de @ana") && JSON.stringify(edit.entities) === JSON.stringify(shown.entities));
 
  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
 
main();
 