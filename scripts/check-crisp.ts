// Verifică dacă cheia Crisp din .env funcționează: o singură cerere, doar citire.
// Rulează cu: npm run check:crisp
import { config } from "../src/config";
import { getAvailability } from "../src/crisp/api";

async function main() {
  const { websiteId, tokenId, tokenKey } = config.crisp;
  if (!websiteId || !tokenId || !tokenKey) {
    console.log("❌ Lipsește CRISP_WEBSITE_ID, CRISP_TOKEN_ID sau CRISP_TOKEN_KEY în .env");
    process.exit(1);
  }
  const auth = Buffer.from(`${tokenId}:${tokenKey}`).toString("base64");
  const res = await fetch(`https://api.crisp.chat/v1/website/${websiteId}`, {
    headers: { Authorization: `Basic ${auth}`, "X-Crisp-Tier": "website" },
  });
  const body = (await res.json().catch(() => null)) as { reason?: string; data?: { name?: string; domain?: string } } | null;
  if (!res.ok) {
    console.log(`❌ Crisp a răspuns ${res.status}: ${body?.reason ?? "fără detalii"}`);
    process.exit(1);
  }
  console.log(`✅ Cheia merge. Site: ${body?.data?.name} (${body?.data?.domain})`);
  console.log(`✅ Statusul suportului în Crisp: ${await getAvailability()}`);
}
main();