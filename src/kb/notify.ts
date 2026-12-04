// Pasul 4 din „întrebările noi pentru bază”: propunerile ajung în grupul „Aprobări” cu ✅ / 🚫.
// Se cheamă la finalul rulării zilnice. Cel mult MAX_PER_DAY pe zi; restul așteaptă ziua următoare.
import { kbById } from "../knowledge";
import { logEvent } from "../log";
import { sendInfoToGroup, sendProposalToTelegram } from "../telegram";
import { setProposalTelegramMessage, unsentProposals } from "./proposals";

export const MAX_PER_DAY = 10; // mai multe nu le citește nimeni cu atenție într-o dimineață

// Întoarce câte s-au trimis și câte au rămas. O eroare de Telegram NU strică rularea:
// propunerea rămâne „netrimisă” și pleacă a doua zi.
export async function sendPendingProposals(): Promise<{ sent: number; waiting: number }> {
  const unsent = await unsentProposals();
  let sent = 0;
  for (const p of unsent.slice(0, MAX_PER_DAY)) {
    try {
      const oldAnswer = p.kind === "update" && p.kbId ? kbById.get(p.kbId)?.answer : undefined;
      const messageId = await sendProposalToTelegram(p, oldAnswer);
      await setProposalTelegramMessage(p.id, messageId);
      sent++;
    } catch (err) {
      await logEvent({ type: "error", message: `kb_proposal_telegram: ${err instanceof Error ? err.message : String(err)}`, payload: { proposalId: p.id } });
    }
  }
  const waiting = unsent.length - sent;
  if (sent > 0 && waiting > 0) {
    try {
      await sendInfoToGroup(`ℹ️ Încă ${waiting} ${waiting === 1 ? "propunere așteaptă" : "propuneri așteaptă"} și ${waiting === 1 ? "apare" : "apar"} mâine.`);
    } catch {
      // doar o informare: dacă nu ajunge, nu e grav
    }
  }
  return { sent, waiting };
}