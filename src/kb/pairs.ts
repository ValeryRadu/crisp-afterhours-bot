// Pasul 2 din „întrebările noi pentru bază” (22.11):
// adunăm perechile „întrebarea clientului + răspunsul omului” din ultimele ore, gata pentru Claude.
//   - ziua: chaturile în care a scris un om (din jurnal), cu textul citit din Crisp;
//   - noaptea: drafturile corectate cu ✏️ (întrebarea + textul botului + textul omului).
// Nu ajung la Claude: mesajele foarte scurte („salut”, „mersi”) și datele personale (le mascăm).
import { getMessages, type CrispMessage } from "../crisp/api";
import { isOwnMessage } from "../crisp/chats";
import { editedDraftsSince } from "../crisp/drafts";
import { sessionsWithEventSince } from "../log";
import { maskText } from "../mask";
 
// Sub atâtea cuvinte, întrebarea sau răspunsul nu e o pereche utilă pentru bază
export const MIN_WORDS = 4;
 
export interface QaPair {
  source: "day" | "correction";
  sessionId: string;
  question: string; // mascată
  answer: string; // răspunsul omului, mascat
  botAnswer?: string; // doar la corecturi: ce propusese botul
  kbIds?: string[]; // doar la corecturi: intrările pe care se baza botul
  draftId?: number; // doar la corecturi
}
 
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
const isText = (m: CrispMessage) => m.type === "text" && typeof m.content === "string" && m.content.trim() !== "";
 
// Dintr-o conversație: mesajele clientului → răspunsul omului care urmează imediat = o pereche.
// Mesajele botului, notele și mesajele de sistem se sar; botul „rupe” perechea (nu e răspunsul omului).
export async function pairsFromConversation(sessionId: string, messages: CrispMessage[], since: Date): Promise<QaPair[]> {
  const pairs: QaPair[] = [];
  let question: string[] = [];
  let answer: string[] = [];
  const flush = () => {
    if (question.length && answer.length) {
      pairs.push({ source: "day", sessionId, question: maskText(question.join("\n")), answer: maskText(answer.join("\n")) });
    }
    question = [];
    answer = [];
  };
  for (const m of [...messages].sort((a, b) => a.timestamp - b.timestamp)) {
    if (!isText(m)) continue; // fișiere, note, evenimente
    const text = (m.content as string).trim();
    if (m.from === "user") {
      if (answer.length) flush(); // clientul a întrebat din nou după răspuns → pereche nouă
      question.push(text);
    } else if (await isOwnMessage(sessionId, m.fingerprint, m.user?.nickname ?? "")) {
      flush(); // botul: perechea de până acum se încheie, iar ce a răspuns botul nu ne interesează aici
      question = [];
    } else if (question.length && m.timestamp >= since.getTime()) {
      answer.push(text); // un om din suport (doar răspunsurile din perioada cerută)
    }
  }
  flush();
  return pairs.filter((p) => words(p.question) >= MIN_WORDS && words(p.answer) >= MIN_WORDS);
}
 
export async function collectPairs(since: Date): Promise<QaPair[]> {
  const pairs: QaPair[] = [];
  // Ziua: chaturile în care a scris un om din suport
  for (const sessionId of await sessionsWithEventSince("operator_message", since)) {
    try {
      pairs.push(...(await pairsFromConversation(sessionId, await getMessages(sessionId), since)));
    } catch (err) {
      // Un chat care nu se poate citi nu oprește restul
      console.error(`collectPairs: ${sessionId}:`, err instanceof Error ? err.message : err);
    }
  }
  // Noaptea: corecturile ✏️ (întrebarea e deja mascată în drafts)
  for (const d of await editedDraftsSince(since)) {
    if (words(d.question) < MIN_WORDS || words(d.correctedText) < MIN_WORDS) continue;
    pairs.push({
      source: "correction",
      sessionId: d.sessionId,
      question: d.question,
      answer: maskText(d.correctedText),
      botAnswer: d.botText,
      kbIds: d.kbIds,
      draftId: d.id,
    });
  }
  return pairs;
}
    