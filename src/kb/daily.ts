// Pasul 3c din „întrebările noi pentru bază”: rularea zilnică (o pornește Vercel Cron prin api/kb-review.ts).
// Perechile de la ultima rulare reușită → Claude → verificări → kb_proposals. Nimic nu ajunge la clienți.
import { sendAlert } from "../alerts";
import { config } from "../config";
import { refreshKnowledge } from "../knowledge";
import { lastEvent, logEvent, spentUsdSince } from "../log";
import { sendPendingProposals } from "./notify";
import { collectPairs } from "./pairs";
import { knownProposals, saveProposals } from "./proposals";
import { reviewPairs } from "./review";
 
const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_DAYS_BACK = 3; // după o pauză lungă nu citim săptămâni întregi de chaturi
 
export type DailyResult =
  | { status: "skipped"; reason: "monthly_budget" | "already_ran_today" }
  | { status: "done"; since: string; pairs: number; saved: number; dropped: number; costUsd: number; sentToTelegram: number; waiting: number }
  | { status: "error"; error: string };
 
// Data calendaristică în fusul suportului (ex. „2026-11-22”), ca „azi” să fie ziua din Moldova, nu din UTC
const localDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: config.support.timezone });
 
export async function runDailyReview(now: Date = new Date()): Promise<DailyResult> {
  try {
    // 1. Bugetul lunar (aceeași regulă ca la bot)
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    if ((await spentUsdSince(monthStart)) >= config.budget.monthlyUsd) {
      await logEvent({ type: "skipped", message: "kb_review: monthly_budget" });
      return { status: "skipped", reason: "monthly_budget" };
    }
 
    // 2. O singură rulare reușită pe zi (cron dublat, apăsare dublă).
    // `until` = momentul în care a pornit ultima rulare reușită (dacă lipsește, ora scrierii în jurnal)
    const last = await lastEvent("kb_scan");
    const untilRaw = typeof last?.payload?.until === "string" ? new Date(last.payload.until) : null;
    const lastUntil = untilRaw && !Number.isNaN(untilRaw.getTime()) ? untilRaw : (last?.at ?? null);
    if (lastUntil && localDay(lastUntil) === localDay(now)) {
      return { status: "skipped", reason: "already_ran_today" };
    }
 
    // 3. De când: de unde s-a oprit ultima rulare reușită; prima dată — ultimele 24 h; cel mult 3 zile înapoi
    const oldest = new Date(now.getTime() - MAX_DAYS_BACK * DAY_MS);
    let since = lastUntil ?? new Date(now.getTime() - DAY_MS);
    if (since < oldest) since = oldest;
 
    // 4. Baza la zi (inclusiv intrările aprobate ieri în kb_entries), apoi perechi → Claude → verificări
    await refreshKnowledge(true);
    const pairs = await collectPairs(since);
    const known = await knownProposals();
    const review = await reviewPairs(pairs, known);
    const ids = await saveProposals(review.proposals);
 
    // 4b. Pasul 4: în Telegram (cele noi + cele rămase de ieri), cel mult 10. Erorile de aici nu strică rularea.
    const telegram = await sendPendingProposals();
 
    // 5. Jurnalul: rularea reușită (costul intră în buget; `until` = de unde pornește rularea următoare)
    await logEvent({
      type: "kb_scan",
      message: `${review.pairsSent} perechi → ${ids.length} propuneri`,
      costUsd: review.usage.costUsd || undefined,
      payload: {
        since: since.toISOString(),
        until: now.toISOString(),
        pairsFound: pairs.length,
        pairsSent: review.pairsSent,
        proposalIds: ids,
        sentToTelegram: telegram.sent,
        waiting: telegram.waiting,
        dropped: review.dropped.map((d) => ({ why: d.why, question: typeof d.proposal.question === "string" ? d.proposal.question : null })),
        model: review.model,
        usage: review.usage,
      },
    });
    return {
      status: "done",
      since: since.toISOString(),
      pairs: review.pairsSent,
      saved: ids.length,
      dropped: review.dropped.length,
      costUsd: review.usage.costUsd,
      sentToTelegram: telegram.sent,
      waiting: telegram.waiting,
    };
  } catch (err) {
    // Rularea NU se marchează reușită → mâine se iau și perechile de azi
    const error = err instanceof Error ? err.message : String(err);
    await logEvent({ type: "error", message: "kb_review_failed", payload: { error } });
    await sendAlert("kb_review_failed", `Rularea zilnică pentru baza de cunoștințe a eșuat: ${error}\nMâine se reia cu perechile de azi.`, 12 * 60);
    return { status: "error", error };
  }
}
 