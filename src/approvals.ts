// Butoanele din Telegram: omul de gardă hotărăște ce se întâmplă cu draftul.
// „Trimite” → mesajul ajunge la client în Crisp (+ marcaj „așteaptă om” la transfer).
// „Nu răspunde” → clientul nu primește nimic de la bot.
import { config } from "./config";
import { markNeedsHuman, sendMessageToCustomer } from "./crisp/api";
import { lastHumanReplyAt, rememberOwnMessage } from "./crisp/chats";
import { decideDraft, getDraft } from "./crisp/drafts";
import { logEvent } from "./log";
import { answerButton, editGroupMessage } from "./telegram";

// Doar câmpurile din „update”-ul Telegram de care avem nevoie
export interface TelegramUpdate {
  callback_query?: {
    id: string;
    data?: string;
    from?: { first_name?: string; username?: string };
    message?: { message_id: number; text?: string; chat?: { id: number } };
  };
}

export async function handleTelegramUpdate(update: TelegramUpdate): Promise<void> {
  const q = update.callback_query;
  if (!q?.message) return; // nu e o apăsare de buton

  // Doar din grupul nostru „Aprobări”
  if (String(q.message.chat?.id) !== config.telegram.chatId) return;

  const m = q.data?.match(/^(send|skip):(\d+)$/);
  if (!m) return;
  const [, action, idText] = m;
  const draftId = Number(idText);
  const who = q.from?.username ? `@${q.from.username}` : (q.from?.first_name ?? "cineva");
  const original = q.message.text ?? "";
  const finish = (line: string) => editGroupMessage(q.message!.message_id, `${original}\n\n${line}`);

  const draft = await getDraft(draftId);
  if (!draft) {
    await answerButton(q.id, "Draftul nu există");
    return;
  }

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
    await answerButton(q.id, "Respins");
    await logEvent({ sessionId: draft.sessionId, type: "draft_decision", message: "rejected", payload: { draftId, by: who } });
    return;
  }

  // „Trimite”: a răspuns între timp un om în chat? Atunci draftul nu mai e de actualitate.
  const humanAt = await lastHumanReplyAt(draft.sessionId);
  if (humanAt && humanAt > draft.createdAt) {
    if (await decideDraft(draftId, "expired", who)) {
      await finish("⌛ Expirat: între timp a răspuns un om în chat. Nu s-a trimis nimic.");
      await logEvent({ sessionId: draft.sessionId, type: "draft_decision", message: "expired", payload: { draftId, by: who } });
    }
    await answerButton(q.id, "Expirat: a răspuns deja un om");
    return;
  }

  if (!(await decideDraft(draftId, "sent", who))) {
    await answerButton(q.id, "Draftul a fost deja decis");
    return;
  }
  try {
    const fingerprint = await sendMessageToCustomer(draft.sessionId, draft.decision.text);
    if (fingerprint !== null) await rememberOwnMessage(draft.sessionId, fingerprint);
    if (draft.decision.action === "handoff") await markNeedsHuman(draft.sessionId);
    await finish(`✅ Trimis de ${who}.`);
    await answerButton(q.id, "Trimis");
    await logEvent({ sessionId: draft.sessionId, type: "draft_decision", message: "sent", payload: { draftId, by: who, action: draft.decision.action } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await finish(`❌ Eroare la trimitere: ${msg}. Răspundeți manual în Crisp.`);
    await answerButton(q.id, "Eroare la trimitere");
    await logEvent({ sessionId: draft.sessionId, type: "error", message: `approvals: ${msg}`, payload: { draftId } });
  }
}