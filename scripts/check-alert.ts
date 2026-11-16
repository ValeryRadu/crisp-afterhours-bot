// Trimite o alertă de probă în grupul Telegram REAL (fără Crisp și fără Claude).
// Rulează cu: npm run check:alert
import { sendAlert } from "../src/alerts";
import { config } from "../src/config";

async function main() {
  if (!config.telegram.botToken || !config.telegram.chatId) {
    console.log("❌ Lipsește TELEGRAM_BOT_TOKEN sau TELEGRAM_CHAT_ID în .env");
    process.exit(1);
  }
  // Tip nou la fiecare rulare, ca protecția „nu repeta în 30 min” să nu o oprească
  await sendAlert(`test_${Date.now()}`, "Alertă de probă: dacă o vezi în grup, alertele funcționează.");
  console.log("✅ Trimisă. Verifică grupul „Aprobări” din Telegram.");
}
main();