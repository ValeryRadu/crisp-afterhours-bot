// Ce facem cu o notificare de la Crisp, după ce i-am răspuns „am primit”.
// Acum (1b): doar sortăm și scriem în jurnal. Pașii următori se adaugă aici.
import { config } from "../config";
import { logEvent } from "../log";
import { classifyWebhook, type CrispWebhook } from "./webhook";

export async function processWebhook(body: CrispWebhook): Promise<void> {
  try {
    const ev = classifyWebhook(body, config.crisp.websiteId);

    if (ev.kind === "customer_text") {
      await logEvent({ sessionId: ev.sessionId, type: "customer_message", message: ev.text, payload: { fingerprint: ev.fingerprint } });
    } else if (ev.kind === "customer_other") {
      await logEvent({ sessionId: ev.sessionId, type: "customer_message", message: `[${ev.type}]`, payload: { fingerprint: ev.fingerprint, type: ev.type } });
    } else if (ev.kind === "operator_message") {
      await logEvent({ sessionId: ev.sessionId, type: "operator_message", payload: { fingerprint: ev.fingerprint, nickname: ev.nickname } });
    } else {
      await logEvent({ sessionId: ev.sessionId, type: "ignored", message: ev.why, payload: { fingerprint: ev.fingerprint } });
    }
  } catch (err) {
    // O eroare aici nu are voie să treacă neobservată: o scriem în jurnal
    await logEvent({ type: "error", message: `processWebhook: ${err instanceof Error ? err.message : String(err)}` });
  }
}