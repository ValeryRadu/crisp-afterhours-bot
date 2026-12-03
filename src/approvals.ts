 
// Butoanele din Telegram: omul de gardă hotărăște ce se întâmplă cu draftul.
// „Trimite” → mesajul ajunge la client în Crisp (+ marcaj „așteaptă om” la transfer).
// „Corectează” → omul scrie textul corect (Reply), îl vede și apasă „Trimite corectura” sau „Anulează”.
// „Nu răspunde” → clientul nu primește nimic de la bot.
import { config } from "./config";
import { markNeedsHuman, sendMessageToCustomer } from "./crisp/api";
import { lastHumanReplyAt, rememberOwnMessage } from "./crisp/chats";
import { clearCorrection, decideDraft, getDraft, saveCorrection } from "./crisp/drafts";
import { addKbEntry, updateKbAnswer } from "./knowledge";
import { decideProposal, getProposal, setProposalKbEntry, undoProposalDecision } from "./kb/proposals";
import { logEvent } from "./log";
import {
  CORRECTION_PROMPT,
  answerButton,
  askForCorrection,
  botId,
  closeCorrection,
  editGroupMessage,
  formatDraftForTelegram,
  sendCorrectionPreview,
  sendInfoToGroup,
  withLine,
  type TgEntity,
  type TgMessage,
} from "./telegram";
 
// Corectura trebuie să încapă într-un mesaj obișnuit de chat
const MAX_CORRECTION_CHARS = 2000;
 
type TelegramUser = { id?: number; is_bot?: boolean; first_name?: string; username?: string };
 
// Doar câmpurile din „update”-ul Telegram de care avem nevoie
export interface TelegramUpdate {
  callback_query?: {
    id: string;
    data?: string;
    from?: TelegramUser;
    // entities = formatarea mesajului (citatele); le trimitem înapoi la editare, ca să nu dispară
    message?: { message_id: number; text?: string; entities?: TgEntity[]; chat?: { id: number } };
  };
  // Un mesaj scris în grup (îl folosim doar pentru Reply-ul cu corectura)
  message?: {
    message_id: number;
    text?: string;
    chat?: { id: number };
    from?: TelegramUser;
    reply_to_message?: { message_id: number; text?: string; from?: TelegramUser };
  };
}
 
const whoIs = (u?: TelegramUser) => (u?.username ? `@${u.username}` : (u?.first_name ?? "cineva"));
 
export async function handleTelegramUpdate(update: TelegramUpdate): Promise<void> {
  if (update.message) return handleCorrectionText(update.message);
 
  const q = update.callback_query;
  if (!q?.message) return; // nu e o apăsare de buton
 
  // Doar din grupul nostru „Aprobări”
  if (String(q.message.chat?.id) !== config.telegram.chatId) return;
 
  // 22.11, pasul 4: butoanele propunerilor pentru bază
  const kb = q.data?.match(/^(kbok|kbhum|kbno):(\d+)$/);
  if (kb) return handleProposalButton(q as ButtonPress, kb[1] as ProposalAction, Number(kb[2]));
 
  const m = q.data?.match(/^(send|skip|edit|esend|ecancel):(\d+)$/);
  if (!m) return;
  const [, action, idText] = m;
  const draftId = Number(idText);
  const who = whoIs(q.from);
  const original: TgMessage = { text: q.message.text ?? "", entities: q.message.entities ?? [] };
  const finish = (line: string) => editGroupMessage(q.message!.message_id, withLine(original, line));
 
  const draft = await getDraft(draftId);
  if (!draft) {
    await answerButton(q.id, "Draftul nu există");
    return;
  }
 
    // 21.11: draftul s-a decis din butoanele lui → corectura în așteptare (dacă e) pierde butoanele
  const closePendingCorrection = async (line: string) => {
    if (action !== "esend" && draft.correctionMessageId && draft.correctedText) {
      await closeCorrection(draftId, draft.correctionMessageId, draft.correctedText, `${line} Corectura nu s-a trimis.`);
    }
  };
 
  if (action === "skip") {
    if (!(await decideDraft(draftId, "rejected", who))) {
      await answerButton(q.id, "Draftul a fost deja decis");
      return;
    }
    // Respins = întrebarea o preia suportul → chatul marcat în Crisp ca la transfer, ca să nu fie uitat
    let marked = true;
    try {
      await markNeedsHuman(draft.sessionId);
    } catch (err) {
      marked = false;
      await logEvent({ sessionId: draft.sessionId, type: "error", message: `markNeedsHuman la respingere: ${err instanceof Error ? err.message : String(err)}`, payload: { draftId } });
    }
    await finish(
      marked
        ? `🚫 Respins de ${who}. Clientul nu a primit nimic. Chatul e marcat „needs-human” în Crisp.`
        : `🚫 Respins de ${who}. Clientul nu a primit nimic. ⚠️ Chatul NU a putut fi marcat în Crisp: verificați-l manual.`,
    );
 
    await closePendingCorrection(`ℹ️ Draftul a fost respins de ${who} de la butoanele lui.`);
    await answerButton(q.id, "Respins");
    await logEvent({ sessionId: draft.sessionId, type: "draft_decision", message: "rejected", payload: { draftId, by: who } });
    return;
  }
 
  // „Corectează”, pasul 1: botul cere textul corect (draftul rămâne nedecis până la confirmare)
  if (action === "edit") {
    if (draft.status !== "pending") {
      await answerButton(q.id, "Draftul a fost deja decis");
      return;
    }
    await askForCorrection(draftId, who);
    await answerButton(q.id, "Faceți Reply la mesajul botului cu textul corect");
    return;
  }
 
  // „Anulează” corectura: draftul rămâne nedecis, cu butoanele lui de sus
  if (action === "ecancel") {
    await clearCorrection(draftId, q.message.message_id);
    await finish(`❌ Corectură anulată de ${who}. Draftul #${draftId} așteaptă în continuare (butoanele de la draft).`);
    await answerButton(q.id, "Anulat");
    return;
  }
 
  // „Trimite corectura”: doar ultima corectură scrisă (nu una mai veche, înlocuită între timp)
  if (action === "esend" && (draft.correctionMessageId !== q.message.message_id || !draft.correctedText)) {
    if (draft.status === "pending") await finish("⚠️ Corectura a fost înlocuită de una mai nouă. Nu s-a trimis nimic.");
    await answerButton(q.id, draft.status === "pending" ? "Corectură înlocuită" : "Draftul a fost deja decis");
    return;
  }
 
  // „Trimite” / „Trimite corectura”: a răspuns între timp un om în chat? Atunci draftul nu mai e de actualitate.
  const humanAt = await lastHumanReplyAt(draft.sessionId);
  if (humanAt && humanAt > draft.createdAt) {
    if (await decideDraft(draftId, "expired", who)) {
      await finish("⌛ Expirat: între timp a răspuns un om în chat. Nu s-a trimis nimic.");
      await closePendingCorrection("⌛ Expirat: între timp a răspuns un om în chat.");
      await logEvent({ sessionId: draft.sessionId, type: "draft_decision", message: "expired", payload: { draftId, by: who } });
    }
    await answerButton(q.id, "Expirat: a răspuns deja un om");
    return;
  }
 
  const edited = action === "esend";
  const text = edited ? draft.correctedText! : draft.decision.text;
  if (!(await decideDraft(draftId, edited ? "edited" : "sent", who))) {
    await answerButton(q.id, "Draftul a fost deja decis");
    return;
  }
  try {
    const fingerprint = await sendMessageToCustomer(draft.sessionId, text);
    if (fingerprint !== null) await rememberOwnMessage(draft.sessionId, fingerprint);
    // La transfer chatul se marchează „așteaptă om” și când omul a corectat textul (decizia din 20.11)
    if (draft.decision.action === "handoff") await markNeedsHuman(draft.sessionId);
    if (edited) {
      await finish(`✅ Corectura trimisă de ${who}.`);
      // Mesajul cu draftul original: scoatem butoanele, ca să nu mai fie apăsate
      if (draft.telegramMessageId) {
        const draftText = formatDraftForTelegram(draft.id, draft.sessionId, draft.customerMessage, draft.decision, draft.reofferedFrom);
        await editGroupMessage(draft.telegramMessageId, withLine(draftText, `✏️ Corectat de ${who}: clientul a primit corectura (mai jos).`));
      }
    } else {
      await finish(`✅ Trimis de ${who}.`);
      await closePendingCorrection(`ℹ️ Draftul a fost trimis de ${who} de la butoanele lui, fără corectură.`);
    }
    await answerButton(q.id, edited ? "Corectura trimisă" : "Trimis");
    await logEvent({
      sessionId: draft.sessionId,
      type: "draft_decision",
      message: edited ? "edited" : "sent",
      // La corectură păstrăm ambele texte: din ele se îmbunătățesc baza și promptul (A4)
      payload: { draftId, by: who, action: draft.decision.action, ...(edited && { botText: draft.decision.text, correctedText: text }) },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await finish(`❌ Eroare la trimitere: ${msg}. Răspundeți manual în Crisp.`);
    await answerButton(q.id, "Eroare la trimitere");
    await logEvent({ sessionId: draft.sessionId, type: "error", message: `approvals: ${msg}`, payload: { draftId } });
  }
}
 
// „Corectează”, pasul 2: omul a făcut Reply la cererea botului cu textul corect
async function handleCorrectionText(msg: NonNullable<TelegramUpdate["message"]>): Promise<void> {
  if (String(msg.chat?.id) !== config.telegram.chatId) return; // doar grupul „Aprobări”
  const asked = msg.reply_to_message;
  // Doar Reply la mesajul NOSTRU bot cu cererea de corectură; restul mesajelor din grup le ignorăm
  if (!asked?.from?.is_bot || String(asked.from.id) !== botId()) return;
  const m = asked.text?.match(/^✏️ Corectare pentru draftul #(\d+)/);
  if (!m || !asked.text?.startsWith(CORRECTION_PROMPT)) return;
  const draftId = Number(m[1]);
  const who = whoIs(msg.from);
  const text = msg.text?.trim() ?? "";
 
  if (!text) {
    await sendInfoToGroup(`⚠️ Corectura pentru draftul #${draftId} trebuie să fie text. Faceți din nou Reply la cererea botului.`);
    return;
  }
  if (text.length > MAX_CORRECTION_CHARS) {
    await sendInfoToGroup(`⚠️ Corectura pentru draftul #${draftId} e prea lungă (${text.length} caractere, maximum ${MAX_CORRECTION_CHARS}).`);
    return;
  }
  const draft = await getDraft(draftId);
  if (!draft || draft.status !== "pending") {
    await sendInfoToGroup(`⚠️ Draftul #${draftId} a fost deja decis. Corectura nu s-a salvat.`);
    return;
  }
  const previewId = await sendCorrectionPreview(draftId, text, who);
  if (!(await saveCorrection(draftId, text, who, previewId))) {
    await editGroupMessage(previewId, `⚠️ Draftul #${draftId} a fost decis între timp. Corectura nu s-a salvat.`);
  }
}
 
// ───────── 22.11, pașii 4–5: ✅ Aprobă / ✅ Mereu la om / 🚫 Respinge la propunerile pentru bază ─────────
// ✅ → intrarea se scrie în kb_entries și botul o folosește în cel mult un minut (refreshKnowledge).
type ButtonPress = NonNullable<TelegramUpdate["callback_query"]> & { message: NonNullable<NonNullable<TelegramUpdate["callback_query"]>["message"]> };
type ProposalAction = "kbok" | "kbhum" | "kbno";
 
async function handleProposalButton(q: ButtonPress, action: ProposalAction, proposalId: number): Promise<void> {
  const who = whoIs(q.from);
  const proposal = await getProposal(proposalId);
  if (!proposal) {
    await answerButton(q.id, "Propunerea nu există");
    return;
  }
  // „Mereu la om” are sens doar la o intrare nouă (la update regulile rămân ale intrării de acum)
  if (action === "kbhum" && proposal.kind !== "new") {
    await answerButton(q.id, "„Mereu la om” e doar pentru întrebări noi");
    return;
  }
  const status = action === "kbno" ? "rejected" : "approved";
  // Întâi decizia (o singură dată: apăsarea dublă nu creează două intrări), apoi scrierea în bază
  if (!(await decideProposal(proposalId, status, who))) {
    await answerButton(q.id, "Propunerea a fost deja decisă");
    return;
  }
  const original: TgMessage = { text: q.message.text ?? "", entities: q.message.entities ?? [] };
 
  if (status === "rejected") {
    await editGroupMessage(q.message.message_id, withLine(original, `🚫 Respins de ${who}. Nu se mai propune 30 de zile.`));
    await answerButton(q.id, "Respins");
    await logEvent({ type: "kb_decision", message: "rejected", payload: { proposalId, by: who, kind: proposal.kind, kbId: proposal.kbId ?? null } });
    return;
  }
 
  const source = `propunerea #${proposalId}, aprobată în Telegram`;
  let kbEntryId: string;
  try {
    if (proposal.kind === "update") {
      await updateKbAnswer(proposal.kbId!, proposal.answer, source, who);
      kbEntryId = proposal.kbId!;
    } else {
      kbEntryId = await addKbEntry(
        { topic: proposal.topic ?? "features", question: proposal.question, answer: proposal.answer, alwaysHuman: action === "kbhum" },
        source,
        who,
      );
    }
  } catch (err) {
    // Scrierea a eșuat → propunerea revine la „așteaptă”; butoanele rămân, se poate apăsa din nou
    const msg = err instanceof Error ? err.message : String(err);
    await undoProposalDecision(proposalId);
    await sendInfoToGroup(`❌ Propunerea #${proposalId} NU a intrat în bază: ${msg}. Încercați din nou ✅ mai târziu.`);
    await answerButton(q.id, "Eroare: nu a intrat în bază");
    await logEvent({ type: "error", message: `kb_apply: ${msg}`, payload: { proposalId } });
    return;
  }
  await setProposalKbEntry(proposalId, kbEntryId);
  const what = proposal.kind === "update" ? `${kbEntryId} actualizată` : `${kbEntryId} adăugată${action === "kbhum" ? " (mereu la om)" : ""}`;
  await editGroupMessage(q.message.message_id, withLine(original, `✅ Aprobat de ${who} → ${what}. Botul o folosește în cel mult un minut.`));
  await answerButton(q.id, `Aprobat: ${kbEntryId}`);
  await logEvent({
    type: "kb_decision",
    message: "approved",
    payload: { proposalId, by: who, kind: proposal.kind, kbEntryId, alwaysHuman: action === "kbhum" },
  });
}
 