// Cine din suport e online în Crisp chiar acum? (doar citire, cu cheia din .env)
// Rulează cu: npm run check:operators
// Folositor când botul tace cu motivul „operator_online”, deși toți spun că au închis Crisp-ul.
import { config } from "../src/config";
 
type Availability = { user_id: string; type: string; time?: { for?: number; since?: number } };
type Operator = { type: string; details?: { user_id?: string; first_name?: string; last_name?: string; availability?: string } };
 
async function crisp<T>(path: string): Promise<T | null> {
  const { tokenId, tokenKey } = config.crisp;
  const auth = Buffer.from(`${tokenId}:${tokenKey}`).toString("base64");
  const res = await fetch(`https://api.crisp.chat/v1/website/${config.crisp.websiteId}${path}`, {
    headers: { Authorization: `Basic ${auth}`, "X-Crisp-Tier": "website" },
  });
  const body = (await res.json().catch(() => null)) as { reason?: string; data?: T } | null;
  if (!res.ok) {
    console.log(`⚠️ ${path} → ${res.status}: ${body?.reason ?? "fără detalii"}`);
    return null;
  }
  return body?.data ?? null;
}
 
const when = (ms?: number) =>
  ms ? new Date(ms).toLocaleString("ro-RO", { timeZone: config.support.timezone }) : "?";
 
async function main() {
  const { websiteId, tokenId, tokenKey } = config.crisp;
  if (!websiteId || !tokenId || !tokenKey) {
    console.log("❌ Lipsește CRISP_WEBSITE_ID, CRISP_TOKEN_ID sau CRISP_TOKEN_KEY în .env");
    process.exit(1);
  }
  const status = await crisp<{ status?: string }>("/availability/status");
  console.log(`Statusul general al site-ului: ${status?.status ?? "?"}\n`);
 
  const avail = (await crisp<Availability[]>("/availability/operators")) ?? [];
  const ops = (await crisp<Operator[]>("/operators/list")) ?? [];
  // Doar prenumele + inițiala (fără emailuri în terminal)
  const names = new Map(
    ops
      .filter((o) => o.details?.user_id)
      .map((o) => [o.details!.user_id!, `${o.details?.first_name ?? ""} ${(o.details?.last_name ?? "").slice(0, 1)}.`.trim()]),
  );
 
  if (!avail.length) {
    console.log("Crisp nu a dat lista operatorilor (vezi avertismentul de mai sus).");
    return;
  }
  for (const a of avail) {
    const icon = a.type === "online" ? "🟢" : a.type === "away" ? "🟡" : "⚪";
    console.log(`${icon} ${names.get(a.user_id) ?? a.user_id}: ${a.type} (din ${when(a.time?.since)})`);
  }
  console.log("\n🟢 online = botul tace. Verificați la acel om: Settings → Account → Availability");
  console.log("   („Enable availability schedule” și „Set me available when using the app”).");
}
 
main();
 