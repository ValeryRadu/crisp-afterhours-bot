// Verifică alertele în Telegram (fără rețea): trimitere, fără repetare prea deasă, avertismentul de buget.
// Rulează cu: npm run try:alerts
import "./test-env"; // PRIMUL import: setările de test
import { checkBudgetWarning, sendAlert } from "../src/alerts";
import { logEvent } from "../src/log";
import { getFakeTelegramForTests } from "../src/telegram";

let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) failed++;
  console.log(ok ? "✅" : "❌", name);
}
const alerts = () => getFakeTelegramForTests().filter((m) => m.text.startsWith("🚨"));

async function main() {
  await sendAlert("error_auth", "Cheia Claude e greșită");
  check("alerta ajunge în grup", alerts().length === 1 && alerts()[0].text.includes("error_auth"));
  check("alerta nu are butoane", alerts()[0].buttons.length === 0);

  await sendAlert("error_auth", "Cheia Claude e greșită");
  check("aceeași alertă de două ori în 30 min → o singură dată", alerts().length === 1);

  await sendAlert("process_error", "Altă problemă");
  check("alt tip de alertă → se trimite", alerts().length === 2);

  // Buget în teste: $1, avertisment la 70%
  await logEvent({ type: "reply", costUsd: 0.5 });
  await checkBudgetWarning();
  check("cheltuit 50% → fără avertisment", alerts().length === 2);
  await logEvent({ type: "reply", costUsd: 0.25 });
  await checkBudgetWarning();
  check("cheltuit 75% → avertisment de buget", alerts().some((a) => a.text.includes("budget_warning") && a.text.includes("75%")));
  await checkBudgetWarning();
  check("avertismentul de buget nu se repetă în aceeași zi", alerts().filter((a) => a.text.includes("budget_warning")).length === 1);

  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
main();