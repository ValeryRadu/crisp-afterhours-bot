// Ce facem cu o notificare de la Crisp, după ce i-am răspuns „am primit”.
import { attachmentHandoff, decide, type Decision } from "../agent";
import type { ChatTurn } from "../claude";
import { config } from "../config";
import { logEvent } from "../log";
import { maskText } from "../mask";
import { getMessages, sendNote } from "./api";
import { isLastMessageAfterWait, isOwnMessage, lastHumanReplyAt, markHumanReplied, noteCustomerMessage } from "./chats";
import { expireOlderDrafts, findUnansweredRejected, formatDraftNote, latestRejectedAt, saveDraft, setDraftTelegramMessage } from "./drafts";
import { editGroupMessage, sendDraftToTelegram, crispLink, closeCorrection } from "../telegram";
import { checkBudgetWarning, sendAlert } from "../alerts";
import { checkCanReply } from "./gate";
import { toTurns } from "./history";
import { classifyWebhook, type CrispWebhook, type WebhookKind } from "./webhook";

export async function processWebhook(body: CrispWebhook): Promise<void> {
  try {
    const ev = classifyWebhook(body, config.crisp.websiteId);

    if (ev.kind === "customer_text" || ev.kind === "customer_other") {
      await handleCustomerMessage(ev);
    } else if (ev.kind === "operator_message") {
      if (await isOwnMessage(ev.sessionId, ev.fingerprint, ev.nickname)) {
        // Crisp ne trimite înapoi propriul mesaj: NU înseamnă că a intrat un om
        await logEvent({ sessionId: ev.sessionId, type: "ignored", message: "mesajul agentului", payload: { fingerprint: ev.fingerprint } });
      } else {
        await markHumanReplied(ev.sessionId);
        await logEvent({ sessionId: ev.sessionId, type: "operator_message", payload: { fingerprint: ev.fingerprint, nickname: ev.nickname } });
      }
    } else {
      await logEvent({ sessionId: ev.sessionId, type: "ignored", message: ev.why, payload: { fingerprint: ev.fingerprint } });
    }
  } catch (err) {
    // O eroare aici nu are voie să treacă neobservată: jurnal + alertă
    const msg = err instanceof Error ? err.message : String(err);
    await logEvent({ type: "error", message: `processWebhook: ${msg}` });
    await sendAlert("process_error", `Eroare la procesarea unui mesaj din Crisp: ${msg}`);
  }
}

type CustomerEvent = Extract<WebhookKind, { kind: "customer_text" | "customer_other" }>;

async function handleCustomerMessage(ev: CustomerEvent): Promise<void> {
  const { sessionId, fingerprint } = ev;
  const text = ev.kind === "customer_text" ? ev.text : `[${ev.type}]`;

  // 1. Notăm mesajul
  await logEvent({ sessionId, type: "customer_message", message: text, payload: { fingerprint } });
  noteCustomerMessage(sessionId, fingerprint);

  // 2. Are voie botul să răspundă acum? (pasul 2)
  const gate = await checkCanReply(sessionId);
  if (!gate.ok) {
    await logEvent({ sessionId, type: "skipped", message: gate.reason, payload: { fingerprint } });
    if (gate.reason === "monthly_budget") {
      await sendAlert("monthly_budget", "Bugetul lunar s-a terminat: botul nu mai răspunde până luna viitoare (sau până se mărește MONTHLY_BUDGET_USD).", 6 * 60);
    }
    return;
  }

  // 3. Clientul mai scrie? Atunci se ocupă mesajul mai nou
  if (!(await isLastMessageAfterWait(sessionId, fingerprint, config.bot.waitForMoreMs))) {
    await logEvent({ sessionId, type: "ignored", message: "a mai scris, se ocupă mesajul mai nou", payload: { fingerprint } });
    return;
  }

  // 4. Decizia: fișier → la om, fără Claude; text → istoricul din Crisp → Claude (decide scrie singur în jurnal)
  if (ev.kind === "customer_other") {
    const decision = attachmentHandoff(ev.type);
    await logEvent({ sessionId, type: "handoff", message: text, payload: { fingerprint, reason: decision.reason, sent: decision.text } });
    await createDraft(sessionId, fingerprint, text, decision);
    return;
  }

  // Există o întrebare respinsă la care încă n-a răspuns nimeni? (varianta 2, 18.11.2026)
  const rejected = await findUnansweredRejected(sessionId, await lastHumanReplyAt(sessionId));
  const messages = await getMessages(sessionId);

  // Draftul A: doar întrebarea nouă (după mesajele din ultimul draft respins, marcajul „le-a preluat echipa”)
  const turns = toTurns(messages, (await latestRejectedAt(sessionId))?.getTime());
  if (turns.at(-1)?.role !== "customer") {
    // Între timp a răspuns cineva (de ex. un om): nu mai e rândul botului
    await logEvent({ sessionId, type: "ignored", message: "ultimul mesaj nu mai e al clientului", payload: { fingerprint } });
    return;
  }
    // Draftul B ÎNAINTE de A (21.11): în Telegram apare primul, ca omul să-l trimită primul
  //    și clientul să primească răspunsurile în ordinea în care a întrebat.
  //    B: întrebarea respinsă, separat, cu eticheta ei (o singură reîncercare)
  let reofferId: number | undefined;
  if (rejected) {
    // Bug 5: și aici marcajul după întrebările respinse mai vechi → Claude răspunde doar la cea reamintită
    const olderRejectedAt = await latestRejectedAt(sessionId, rejected.id);
    const oldTurns = toTurns(messages.filter((m) => m.timestamp <= rejected.createdAt.getTime()), olderRejectedAt?.getTime());
    const oldQuestion = oldTurns.at(-1);
    if (oldQuestion?.role === "customer") {
      reofferId = await createDraft(sessionId, fingerprint, oldQuestion.text, await askClaude(oldTurns, sessionId), rejected.id);
    }
  }

  // Draftul A: întrebarea nouă. Expiră drafturile vechi din chat, dar nu pe B de mai sus.
  await createDraft(sessionId, fingerprint, text, await askClaude(turns, sessionId), undefined, reofferId);
}

// Claude + alertele legate de apel
async function askClaude(turns: ChatTurn[], sessionId: string): Promise<Decision> {
  const decision = await decide(turns, sessionId);
  // Erori tehnice care nu trec singure (credite, cheie, bug la noi) → alertă imediată
  if (decision.action === "handoff" && decision.errorKind && decision.alert) {
    await sendAlert(`error_${decision.errorKind}`, `Botul nu a putut răspunde: ${decision.summary}\n${crispLink(sessionId)}`);
  }
  await checkBudgetWarning();
  return decision;
}

// 5. Draftul: salvat în Neon + notă privată în Crisp (clientul NU o vede) + în Telegram cu butoane.
//    Riscul D: în Neon și în Telegram NU ajung emailurile/telefoanele clientului (le mascăm).
//    decision.text NU se mască: e textul exact pentru client (și are support@loadhunter.io).
//    reofferedFrom: draftul B (întrebarea respinsă reoferită) — primește eticheta și NU expiră alte drafturi.
async function createDraft(sessionId: string, fingerprint: number, question: string, decision: Decision, reofferedFrom?: number, keepDraftId?: number): Promise<number> {
  const safeQuestion = maskText(question);
  const safeDecision: Decision = decision.action === "handoff" ? { ...decision, summary: maskText(decision.summary) } : decision;
  const draftId = await saveDraft(sessionId, safeQuestion, safeDecision, reofferedFrom);
  await sendNote(sessionId, formatDraftNote(draftId, decision, reofferedFrom)); // nota rămâne în Crisp, unde e deja chatul
  const telegramMessageId = await sendDraftToTelegram(draftId, sessionId, safeQuestion, safeDecision, reofferedFrom);
  await setDraftTelegramMessage(draftId, telegramMessageId);

  // 6. Riscul A: drafturile vechi din același chat nu mai sunt valabile (cel nou vede tot istoricul)
  if (!reofferedFrom) {
    for (const old of await expireOlderDrafts(sessionId, draftId, keepDraftId)) {
      if (old.telegramMessageId) {
        await editGroupMessage(old.telegramMessageId, `📝 DRAFT #${old.id}\n⌛ Înlocuit de draftul #${draftId}: clientul a mai scris. Nu mai e valabil.`);
      }
            // 21.11: și corectura în așteptare pierde butoanele
      if (old.correctionMessageId && old.correctedText) {
      await closeCorrection(old.id, old.correctionMessageId, old.correctedText, `⌛ Draftul a expirat: clientul a mai scris. Corectura nu s-a trimis. Vedeți draftul #${draftId}.`);
      }
    }
  }
  
  await logEvent({ sessionId, type: "draft", message: `#${draftId}`, payload: { fingerprint, draftId, action: decision.action, reofferedFrom } });
    return draftId;
}