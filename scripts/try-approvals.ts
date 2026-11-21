
// Verifică butoanele din Telegram (fără rețea): Trimite, Nu răspunde, apăsare dublă, om care a răspuns între timp.
// Rulează cu: npm run try:approvals
import "./test-env"; // PRIMUL import: setările de test
import { attachmentHandoff, type Decision } from "../src/agent";
import { handleTelegramUpdate } from "../src/approvals";
import { getFakeSentToCustomerForTests, isMarkedNeedsHumanForTests } from "../src/crisp/api";
import { markHumanReplied } from "../src/crisp/chats";
import { getDraft, saveDraft, setDraftTelegramMessage } from "../src/crisp/drafts";
import { getFakeTelegramEditsForTests, getFakeTelegramForTests } from "../src/telegram";
 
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
 
// Omul face Reply în grup la un mesaj (implicit: la mesajul botului nostru, ID 777)
const replyTo = (askedText: string, text: string, opts: { chatId?: number; fromId?: number; isBot?: boolean } = {}) =>
  handleTelegramUpdate({
    message: {
      message_id: 500,
      text,
      chat: { id: opts.chatId ?? GROUP },
      from: { username: "ion" },
      reply_to_message: { message_id: 400, text: askedText, from: { id: opts.fromId ?? 777, is_bot: opts.isBot ?? true } },
    },
  });
const lastTelegram = () => getFakeTelegramForTests().at(-1);
 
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
 
  // 7. „Corectează” → Reply cu textul corect → „Trimite corectura”
  const d6 = await saveDraft("s6", "How do I sign out?", reply);
  await setDraftTelegramMessage(d6, 99);
  await press(`edit:${d6}`);
  const ask = lastTelegram()!;
  check("„Corectează” → botul cere textul corect (Reply)", ask.text.startsWith(`✏️ Corectare pentru draftul #${d6}`));
  check("„Corectează” → draftul rămâne nedecis", (await getDraft(d6))?.status === "pending");
  await replyTo(ask.text, "Click your avatar, then Sign out.");
  const preview = lastTelegram()!;
  check("Reply → corectura apare cu „Trimite corectura” / „Anulează”", preview.text.includes("Click your avatar, then Sign out.") && preview.buttons.join(",") === `esend:${d6},ecancel:${d6}`);
  check("Reply → clientul încă nu a primit nimic", getFakeSentToCustomerForTests("s6").length === 0);
  const previewId = (await getDraft(d6))!.correctionMessageId!;
  await press(`esend:${d6}`, GROUP, previewId);
  check("„Trimite corectura” → clientul primește textul corectat", getFakeSentToCustomerForTests("s6")[0] === "Click your avatar, then Sign out.");
  check("draftul devine „edited”", (await getDraft(d6))?.status === "edited");
  check("draftul original pierde butoanele: „Corectat de @ana”", getFakeTelegramEditsForTests().some((e) => e.messageId === 99 && e.text.includes("Corectat de @ana")));
  check("corectura unui răspuns NU marchează chatul „așteaptă om”", !isMarkedNeedsHumanForTests("s6"));
  await press(`esend:${d6}`, GROUP, previewId);
  check("„Trimite corectura” apăsat de două ori → o singură trimitere", getFakeSentToCustomerForTests("s6").length === 1);
  await press(`send:${d6}`);
  check("după corectură, „Trimite” de la draft nu mai trimite nimic", getFakeSentToCustomerForTests("s6").length === 1);
 
  // 8. Mesajele care NU sunt Reply la cererea botului → ignorate
  const d7 = await saveDraft("s7", "hi", reply);
  const ask7 = `✏️ Corectare pentru draftul #${d7} (@ana)`;
  await replyTo(ask7, "Fake text", { fromId: 5, isBot: false });
  check("Reply la mesajul unui om → ignorat", (await getDraft(d7))?.correctedText === undefined);
  await replyTo(ask7, "Fake text", { fromId: 888 });
  check("Reply la mesajul altui bot → ignorat", (await getDraft(d7))?.correctedText === undefined);
  await replyTo(ask7, "Fake text", { chatId: -999 });
  check("Reply din alt chat → ignorat", (await getDraft(d7))?.correctedText === undefined);
  await replyTo("Some other bot message", "Fake text");
  check("Reply la alt mesaj al botului → ignorat", (await getDraft(d7))?.correctedText === undefined);
 
  // 9. Transfer corectat de două ori: contează doar ultima corectură; chatul e marcat „așteaptă om”
  const d8 = await saveDraft("s8", "refund please", attachmentHandoff("file"));
  const ask8 = `✏️ Corectare pentru draftul #${d8} (@ana)`;
  await replyTo(ask8, "First version.");
  const firstPreview = (await getDraft(d8))!.correctionMessageId!;
  await replyTo(ask8, "Second version.");
  await press(`esend:${d8}`, GROUP, firstPreview);
  check("corectura veche (înlocuită) → nu se trimite", getFakeSentToCustomerForTests("s8").length === 0);
  await press(`esend:${d8}`, GROUP, (await getDraft(d8))!.correctionMessageId!);
  check("ultima corectură → se trimite", getFakeSentToCustomerForTests("s8")[0] === "Second version.");
  check("corectura unui transfer → chatul marcat „unresolved” + needs-human", isMarkedNeedsHumanForTests("s8"));
 
  // 10. „Anulează” → nimic la client, draftul așteaptă în continuare
  const d9 = await saveDraft("s9", "hi", reply);
  await replyTo(`✏️ Corectare pentru draftul #${d9} (@ana)`, "Wrong text.");
  const cancelId = (await getDraft(d9))!.correctionMessageId!;
  await press(`ecancel:${d9}`, GROUP, cancelId);
  check("„Anulează” → corectura ștearsă, draftul nedecis", (await getDraft(d9))?.correctedText === undefined && (await getDraft(d9))?.status === "pending");
  await press(`esend:${d9}`, GROUP, cancelId);
  check("„Trimite corectura” după „Anulează” → nu se trimite", getFakeSentToCustomerForTests("s9").length === 0);
 
  // 11. Corectură la un draft deja decis / prea lungă
  await replyTo(`✏️ Corectare pentru draftul #${d1} (@ana)`, "Late text.");
  check("corectură la un draft deja trimis → nu se salvează", lastTelegram()!.text.includes("a fost deja decis") && (await getDraft(d1))?.correctedText === undefined);
  await replyTo(`✏️ Corectare pentru draftul #${d9} (@ana)`, "x".repeat(2001));
  check("corectură peste 2000 de caractere → refuzată", lastTelegram()!.text.includes("prea lungă") && (await getDraft(d9))?.correctedText === undefined);
 
  // 12. A răspuns un om în Crisp între timp → corectura expiră
  const d10 = await saveDraft("s10", "hi", reply);
  await replyTo(`✏️ Corectare pentru draftul #${d10} (@ana)`, "Corrected.");
  await new Promise((r) => setTimeout(r, 5));
  await markHumanReplied("s10");
  await press(`esend:${d10}`, GROUP, (await getDraft(d10))!.correctionMessageId!);
  check("a răspuns un om → corectura nu se trimite, draftul „expired”", getFakeSentToCustomerForTests("s10").length === 0 && (await getDraft(d10))?.status === "expired");
 
    // 13. 21.11: draftul decis de la butoanele lui → corectura în așteptare pierde butoanele
  const d11 = await saveDraft("s11", "hi", reply);
  await replyTo(`✏️ Corectare pentru draftul #${d11} (@ana)`, "Unused correction.");
  const pending11 = (await getDraft(d11))!.correctionMessageId!;
  await press(`send:${d11}`);
  const closed11 = getFakeTelegramEditsForTests().find((e) => e.messageId === pending11);
  check("„Trimite” la draft → corectura arată „trimis… fără corectură”, clientul primește textul botului", !!closed11 && closed11.text.includes("fără corectură") && getFakeSentToCustomerForTests("s11")[0] === reply.text);
  const d12 = await saveDraft("s12", "hi", reply);
  await replyTo(`✏️ Corectare pentru draftul #${d12} (@ana)`, "Unused correction.");
  const pending12 = (await getDraft(d12))!.correctionMessageId!;
  await press(`skip:${d12}`);
  check("„Nu răspunde” la draft → corectura arată „respins”", getFakeTelegramEditsForTests().some((e) => e.messageId === pending12 && e.text.includes("respins")));
  const d13 = await saveDraft("s13", "hi", reply);
  await press(`send:${d13}`);
  check("draft fără corectură → nicio modificare în plus", getFakeTelegramEditsForTests().filter((e) => e.text.includes("Corectura nu s-a trimis")).length === 2);

  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
main();
 