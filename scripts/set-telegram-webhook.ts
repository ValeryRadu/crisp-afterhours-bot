// Îi spune lui Telegram unde să trimită apăsările de butoane. Se rulează o singură dată (și la schimbarea adresei).
// Rulează cu: npm run set:telegram-webhook -- "https://<adresa>/api/telegram-webhook?x-vercel-protection-bypass=..."
import { config } from "../src/config";

async function main() {
  const url = process.argv[2];
  if (!url?.startsWith("https://")) {
    console.log('❌ Dă adresa completă: npm run set:telegram-webhook -- "https://.../api/telegram-webhook?..."');
    process.exit(1);
  }
  if (!config.telegram.botToken || !config.telegram.webhookSecret) {
    console.log("❌ Lipsește TELEGRAM_BOT_TOKEN sau TELEGRAM_WEBHOOK_SECRET în .env");
    process.exit(1);
  }
  const res = await fetch(`https://api.telegram.org/bot${config.telegram.botToken}/setWebhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url,
      secret_token: config.telegram.webhookSecret, // Telegram o pune în antetul fiecărei cereri
      allowed_updates: ["callback_query", "message"], // butoanele + Reply-ul cu corectura („Corectează”)
    }),
  });
  const json = (await res.json()) as { ok?: boolean; description?: string };
  console.log(json.ok ? "✅ Telegram știe acum unde să trimită apăsările" : `❌ ${json.description}`);
}
main();