// Verificările „are voie botul să răspundă acum?”, făcute ÎNAINTE de Claude.
// Dacă una spune „nu”, botul tace și notează în jurnal motivul.
// Acum: 1. stopul de urgență, 2. programul suportului, 4. a scris un om în noaptea asta.
import { config } from "../config";
import { spentUsdSince } from "../log";
import { getAvailability } from "./api";
import { isSupportWorking, offHoursStart } from "../schedule";
import { countCustomerMessages, lastHumanReplyAt } from "./chats";
 
 
export type GateResult =
  | { ok: true }
  | { ok: false; reason: "bot_disabled" | "support_hours" | "operator_online"| "human_replied" | "too_many_messages" | "monthly_budget" };
 
export async function checkCanReply(
  sessionId: string,
  now: Date = new Date(),
  enabled: boolean = config.bot.enabled,
  respectOnline: boolean = config.bot.respectOperatorOnline,
): Promise<GateResult> {
  if (!enabled) return { ok: false, reason: "bot_disabled" }; // 1. BOT_ENABLED=false
  if (isSupportWorking(now)) return { ok: false, reason: "support_hours" }; // 2. lucrează oamenii
 
  // 3. (Doar cu RESPECT_OPERATOR_ONLINE=true) cineva din suport e online în Crisp → botul tace.
  //    26.11.2026: implicit OPRIT — contul comun al suportului apare mereu „online”, iar botul n-ar lucra niciodată.
  //    Dublurile le opresc verificarea 4 (un om a scris deja în chat) și „Trimite” (verifică din nou înainte de trimitere).
  if (respectOnline && (await getAvailability()) === "online") return { ok: false, reason: "operator_online" };
 
  // 4. Un om a scris în acest chat după ce s-a terminat programul → el se ocupă, botul tace.
  //    Dacă omul a scris ziua, în program, botul poate răspunde noaptea.
  const humanAt = await lastHumanReplyAt(sessionId);
  const nightStart = offHoursStart(now);
  if (humanAt && nightStart && humanAt >= nightStart) return { ok: false, reason: "human_replied" };
 
  // 5. Anti-spam: peste limită într-o oră, botul nu mai cheamă Claude în acest chat (mesajele rămân pentru om)
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const count = await countCustomerMessages(sessionId, hourAgo); // include și mesajul de acum
  if (count > config.bot.maxMessagesPerHourPerChat) return { ok: false, reason: "too_many_messages" };
 
  // 6. Bugetul lunar (MONTHLY_BUDGET_USD): luna se socotește de la data de 1, ora 00:00 UTC
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  if ((await spentUsdSince(monthStart)) >= config.budget.monthlyUsd) return { ok: false, reason: "monthly_budget" };
 
  return { ok: true };
}