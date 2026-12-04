// Alertele: probleme pe care echipa trebuie să le afle imediat, nu dimineața.
// Ajung în grupul Telegram „Aprobări”. Aceeași alertă nu se repetă prea des (ca să nu facem spam).
import { neon } from "@neondatabase/serverless";
import { config } from "./config";
import { logEvent, spentUsdSince } from "./log";
import { sendAlertToGroup } from "./telegram";

const sql = config.databaseUrl ? neon(config.databaseUrl) : null;
const memLastAlert = new Map<string, Date>(); // fără bază (teste)

// S-a trimis deja alerta de acest tip în ultimele `minutes` minute?
async function alertedRecently(kind: string, minutes: number): Promise<boolean> {
  const since = new Date(Date.now() - minutes * 60_000);
  if (!sql) return (memLastAlert.get(kind) ?? new Date(0)) >= since;
  const rows = await sql`
    SELECT 1 FROM events_log
    WHERE event_type = 'alert' AND message = ${kind} AND created_at >= ${since.toISOString()}
    LIMIT 1`;
  return rows.length > 0;
}

// Trimite alerta, dacă n-a fost trimisă de curând. O eroare aici NU oprește botul.
export async function sendAlert(kind: string, text: string, repeatAfterMinutes = 30): Promise<void> {
  try {
    if (await alertedRecently(kind, repeatAfterMinutes)) return;
    if (!sql) memLastAlert.set(kind, new Date());
    await logEvent({ type: "alert", message: kind, payload: { text } });
    await sendAlertToGroup(`🚨 ALERTĂ (${kind})\n${text}`);
  } catch (err) {
    console.error("Alerta nu a putut fi trimisă:", err);
  }
}

// Avertisment când am cheltuit BUDGET_ALERT_PERCENT din bugetul lunii (cel mult o dată pe zi)
export async function checkBudgetWarning(now: Date = new Date()): Promise<void> {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const spent = await spentUsdSince(monthStart);
  const limit = config.budget.monthlyUsd;
  if (spent >= (limit * config.budget.alertPercent) / 100) {
    await sendAlert("budget_warning", `Luna aceasta s-au cheltuit $${spent.toFixed(2)} din $${limit} (${Math.round((spent / limit) * 100)}%).`, 24 * 60);
  }
}