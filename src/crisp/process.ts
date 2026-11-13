// Ce facem cu o notificare de la Crisp, după ce i-am răspuns „am primit”.
// Acum (1b): doar sortăm și scriem în jurnal. Pașii următori se adaugă aici.
import { config } from "../config";
import { logEvent } from "../log";
import { isOwnMessage, markHumanReplied } from "./chats";
import { checkCanReply } from "./gate";
import { attachmentHandoff } from "../agent";
import { classifyWebhook, type CrispWebhook } from "./webhook";

export async function processWebhook(body: CrispWebhook): Promise<void> {
  try {
    const ev = classifyWebhook(body, config.crisp.websiteId);

    if (ev.kind === "customer_text") {
      await logEvent({ sessionId: ev.sessionId, type: "customer_message", message: ev.text, payload: { fingerprint: ev.fingerprint } });
      const gate = await checkCanReply(ev.sessionId);
      if (!gate.ok) {
        await logEvent({ sessionId: ev.sessionId, type: "skipped", message: gate.reason, payload: { fingerprint: ev.fingerprint } });
        return;
      }
      // Următorii pași (draft cu Claude) vin aici
    } else if (ev.kind === "customer_other") {
      await logEvent({ sessionId: ev.sessionId, type: "customer_message", message: `[${ev.type}]`, payload: { fingerprint: ev.fingerprint, type: ev.type } });
      const gate = await checkCanReply(ev.sessionId);
      if (!gate.ok) {
        await logEvent({ sessionId: ev.sessionId, type: "skipped", message: gate.reason, payload: { fingerprint: ev.fingerprint } });
        return;
      }
            // Botul nu vede fișierul → transfer la om, fără Claude
      const decision = attachmentHandoff(ev.type);
      await logEvent({ sessionId: ev.sessionId, type: "handoff", message: `[${ev.type}]`, payload: { fingerprint: ev.fingerprint, reason: decision.reason, sent: decision.text } });
      // Pasul 3: decizia devine draft (notă în Crisp + Telegram)
      
    } else if (ev.kind === "operator_message") {
      if (await isOwnMessage(ev.sessionId, ev.fingerprint, ev.nickname)) {
        // Crisp ne trimite înapoi propriul mesaj: NU înseamnă că a intrat un om
        await logEvent({ sessionId: ev.sessionId, type: "ignored", message: "mesajul agentului", payload: { fingerprint: ev.fingerprint } });
      } else {
        await markHumanReplied(ev.sessionId);
        await logEvent({ sessionId: ev.sessionId, type: "operator_message", payload: { fingerprint: ev.fingerprint, nickname: ev.nickname } });
      }
    }
  } catch (err) {
    // O eroare aici nu are voie să treacă neobservată: o scriem în jurnal
    await logEvent({ type: "error", message: `processWebhook: ${err instanceof Error ? err.message : String(err)}` });
  }
}