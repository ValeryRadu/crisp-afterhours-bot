// Setările pentru teste. Se importă PRIMUL în scripturile de test,
// înaintea codului proiectului, ca setările să fie gata când se încarcă config.ts.
export const TEST_SECRET = "x".repeat(40);
process.env.DATABASE_URL = ""; // testele nu scriu în baza reală
process.env.CLAUDE_FAKE = "true";
process.env.CRISP_WEBSITE_ID = "site-test";
process.env.CRISP_WEBHOOK_SECRET = TEST_SECRET;
// Programul de lucru fix pentru teste (nu cel din .env-ul fiecăreia)
process.env.SUPPORT_HOURS = "Mon-Fri=14:00-22:00";
process.env.SUPPORT_TIMEZONE = "Europe/Chisinau";
process.env.BOT_ENABLED = "false"; // testele pornesc mereu cu botul oprit
process.env.MAX_MESSAGES_PER_HOUR_PER_CHAT = "10"; // limita anti-spam fixă pentru teste
process.env.MONTHLY_BUDGET_USD = "1"; // buget mic în teste, ca să-l putem depăși ușor
process.env.CRISP_FAKE = "true"; // testele nu trimit nimic la Crisp
process.env.TELEGRAM_FAKE = "true"; // testele nu trimit nimic în Telegram
process.env.TELEGRAM_CHAT_ID = "-100123"; // grupul „Aprobări” din teste
process.env.TELEGRAM_BOT_TOKEN = "777:test"; // botul din teste are ID-ul 777 (pentru Reply-ul cu corectura)
process.env.TELEGRAM_WEBHOOK_SECRET = "y".repeat(40);
process.env.CRON_SECRET = "z".repeat(40); // cheia rulării zilnice în teste