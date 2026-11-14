// Trimite în grupul „Aprobări” un draft de probă, cu butoane (Telegram real, fără Crisp și fără Claude).
// Rulează cu: npm run check:telegram
import { config } from "../src/config";
import { sendDraftToTelegram } from "../src/telegram";

async function main() {
  if (!config.telegram.botToken || !config.telegram.chatId) {
    console.log("❌ Lipsește TELEGRAM_BOT_TOKEN sau TELEGRAM_CHAT_ID în .env");
    process.exit(1);
  }
  const id = await sendDraftToTelegram(0, "session_test", "How do I sign out? (mesaj de probă)", {
    action: "reply",
    text: "To sign out, click your name in the extension popup → Log out.",
    kbIds: ["KB-12"],
    confidence: 0.93,
  });
  console.log(`✅ Draftul de probă a ajuns în grup (mesajul nr. ${id}). Butoanele încă nu fac nimic: vin la pasul 4c.`);
}
main().catch((err) => {
  console.log(`❌ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});