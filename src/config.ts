// Citește setările din variabilele de mediu, o singură dată, și le verifică.
// Restul codului folosește doar `config`, niciodată direct process.env.
import "dotenv/config";
 
function str(name: string, fallback?: string): string {
  const v = process.env[name]?.trim();
  if (v) return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Lipsește variabila de mediu ${name}`);
}
 
function num(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  const v = raw ? Number(raw) : fallback;
  if (!Number.isFinite(v) || v < min || v > max) {
    throw new Error(`${name} trebuie să fie un număr între ${min} și ${max}, acum e "${raw}"`);
  }
  return v;
}
 
function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new Error(`${name} trebuie să fie true sau false, acum e "${raw}"`);
}
 
const claudeFake = bool("CLAUDE_FAKE", false);
if(claudeFake && process.env.VERCEL_ENV === "production"){
  throw new Error("CLAUDE_FAKE=true e interzis în producție");
}
const mode = str("BOT_MODE", "draft");
if (mode !== "draft" && mode !== "auto") {
  throw new Error(`BOT_MODE trebuie să fie draft sau auto, acum e "${mode}"`);
}
 
const cacheTtl = str("PROMPT_CACHE_TTL", "1h");
if (cacheTtl !== "5m" && cacheTtl !== "1h") {
  throw new Error(`PROMPT_CACHE_TTL trebuie să fie 5m sau 1h, acum e "${cacheTtl}"`);
}
 
// Crisp: încă nu avem cheile, deci aceste setări pot lipsi; endpoint-ul refuză tot până sunt puse
const crispWebhookSecret = process.env.CRISP_WEBHOOK_SECRET?.trim() ?? "";
if (crispWebhookSecret && crispWebhookSecret.length < 32) {
  throw new Error("CRISP_WEBHOOK_SECRET trebuie să aibă cel puțin 32 de caractere");
}
 
 
// 22.11: cheia rulării zilnice (Vercel o trimite singur: Authorization: Bearer CRON_SECRET)
const cronSecret = process.env.CRON_SECRET?.trim() ?? "";
if (cronSecret && cronSecret.length < 32) {
  throw new Error("CRON_SECRET trebuie să aibă cel puțin 32 de caractere");
}
 
export const config = {
  claude: {
    fake: claudeFake,
    // Cheia e obligatorie doar când folosim Claude-ul adevărat
    apiKey: claudeFake ? "" : str("ANTHROPIC_API_KEY"),
    model: str("ANTHROPIC_MODEL", "claude-sonnet-5-5"),
    // Cât ține cache-ul promptului: "1h" (decizia noastră) sau "5m"
    cacheTtl: cacheTtl as "5m" | "1h",
  },
  budget: {
    monthlyUsd: num("MONTHLY_BUDGET_USD", 100, 1, 10_000),
    alertPercent: num("BUDGET_ALERT_PERCENT", 70, 1, 100),
  },
  bot: {
    // Implicit oprit: e mai sigur să uităm să-l pornim decât să uităm să-l oprim
    enabled: bool("BOT_ENABLED", false),
    // 26.11.2026: false = botul lucrează în afara programului ORICUM, chiar dacă cineva e „online” în Crisp
    // (contul comun al suportului rămâne online de pe telefon/browser). true = regula veche: om online → botul tace.
    respectOperatorOnline: bool("RESPECT_OPERATOR_ONLINE", false),
    mode: mode as "draft" | "auto",
    confidenceThreshold: num("CONFIDENCE_THRESHOLD", 0.7, 0, 1),
    maxMessagesPerHourPerChat: num("MAX_MESSAGES_PER_HOUR_PER_CHAT", 10, 1, 1000),
        // Limitele de cost pe apel: lungimea unui mesaj și câte mesaje din istoric trimitem lui Claude
    maxMessageChars: num("MAX_MESSAGE_CHARS", 2000, 200, 20_000),
    maxHistoryTurns: num("MAX_HISTORY_TURNS", 12, 2, 50),
        // Cât așteptăm după un mesaj, în caz că clientul mai scrie (mesaje pe bucăți → un singur draft)
    waitForMoreMs: num("WAIT_FOR_MORE_MS", 10_000, 0, 60_000),
  },
  support: {
    hours: str("SUPPORT_HOURS", "Mon-Fri=14:00-22:00"),
    timezone: str("SUPPORT_TIMEZONE", "Europe/Chisinau"),
  },
  crisp: {
    // ID-ul site-ului din Crisp: acceptăm webhook-uri doar de la el
    websiteId: process.env.CRISP_WEBSITE_ID?.trim() ?? "",
    // Parola din adresa webhook-ului (?key=...): așa știm că notificarea vine de la Crisp
    webhookSecret: crispWebhookSecret,
    // Cheia API a site-ului (Settings → Workspace Settings → Advanced configuration → API Token)
    tokenId: process.env.CRISP_TOKEN_ID?.trim() ?? "",
    tokenKey: process.env.CRISP_TOKEN_KEY?.trim() ?? "",
    // true = nu trimitem nimic la Crisp, răspunsurile sunt simulate (teste)
    fake: bool("CRISP_FAKE", false),
  },
 
    telegram: {
    // Botul „Aprobări” (de la @BotFather) și grupul în care pune drafturile
    botToken: process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "",
    chatId: process.env.TELEGRAM_CHAT_ID?.trim() ?? "",
    // Parola pe care Telegram o trimite la fiecare apăsare de buton (antetul X-Telegram-Bot-Api-Secret-Token)
    webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? "",
    // true = nu trimitem nimic în Telegram (teste)
    fake: bool("TELEGRAM_FAKE", false),
  },
 
  // Gol = adresa /api/kb-review refuză orice cerere
  cronSecret,
 
  databaseUrl: process.env.DATABASE_URL?.trim() || null,
} as const;
 