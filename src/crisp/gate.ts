// Verificările „are voie botul să răspundă acum?”, făcute ÎNAINTE de Claude.
// Dacă una spune „nu”, botul tace și notează în jurnal motivul.
// Acum: 1. stopul de urgență, 2. programul suportului. Celelalte se adaugă aici.
import { config } from "../config";
import { isSupportWorking } from "../schedule";

export type GateResult = { ok: true } | { ok: false; reason: "bot_disabled" | "support_hours" };

export async function checkCanReply(now: Date = new Date(), enabled: boolean = config.bot.enabled): Promise<GateResult> {
  if (!enabled) return { ok: false, reason: "bot_disabled" }; // 1. BOT_ENABLED=false
  if (isSupportWorking(now)) return { ok: false, reason: "support_hours" }; // 2. lucrează oamenii
  return { ok: true };
}