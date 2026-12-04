// Verifică pasul 3c: rularea zilnică (api/kb-review + src/kb/daily.ts).
// Rulează cu: npm run try:daily
import "./test-env"; // PRIMUL import: setările de test
import { GET } from "../api/kb-review";
import { setFakeMessagesForTests, type CrispMessage } from "../src/crisp/api";
import { runDailyReview } from "../src/kb/daily";
import { getProposalsForTests } from "../src/kb/proposals";
import { lastEvent, logEvent } from "../src/log";
 
let failed = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? "✅" : "❌"} ${name}`);
  if (!ok) failed++;
}
 
const CRON = "z".repeat(40); // la fel ca în test-env.ts
const DAY = 24 * 60 * 60 * 1000;
let fp = 0;
const T = Date.now();
const client = (text: string): CrispMessage => ({ from: "user", type: "text", content: text, fingerprint: ++fp, timestamp: T + fp });
const human = (text: string): CrispMessage => ({ from: "operator", type: "text", content: text, fingerprint: ++fp, timestamp: T + fp, user: { nickname: "Ana" } });
const call = (auth?: string) => GET(new Request("https://test/api/kb-review", { headers: auth ? { authorization: auth } : {} }));
 
async function main() {
  // 1. Cheia
  check("fără cheie → 401", (await call()).status === 401);
  check("cheie greșită → 401", (await call("Bearer gresit")).status === 401);
  check("cheia fără „Bearer ” → 401", (await call(CRON)).status === 401);
 
  // 2. Nicio pereche → rulare reușită, fără Claude, fără propuneri
  // Simulăm zilele: prima rulare „acum 2 zile”, a doua „ieri”; mesajele din Crisp sunt de azi (după `since`)
  const now = new Date(T - 2 * DAY);
  let r = await runDailyReview(now);
  check("fără perechi → done, 0 propuneri, cost 0", r.status === "done" && r.pairs === 0 && r.saved === 0 && r.costUsd === 0);
  check("prima rulare: ultimele 24 h", r.status === "done" && Math.abs(new Date(r.since).getTime() - (now.getTime() - DAY)) < 1000);
  check("rularea reușită e în jurnal (kb_scan) cu `until`", (await lastEvent("kb_scan"))?.payload?.until === now.toISOString());
 
  // 3. Aceeași zi → nu mai rulează
  r = await runDailyReview(new Date(now.getTime() + 60_000));
  check("a doua rulare în aceeași zi → skipped already_ran_today", r.status === "skipped" && r.reason === "already_ran_today");
 
  // 4. Ziua următoare, cu perechi → propuneri salvate; pornește de unde s-a oprit ieri
  setFakeMessagesForTests("day-1", [client("Does the extension work on Microsoft Edge?"), human("Yes, it works on Edge. Install it from the Chrome Web Store.")]);
  await logEvent({ sessionId: "day-1", type: "operator_message" });
  const tomorrow = new Date(now.getTime() + DAY);
  r = await runDailyReview(tomorrow);
  check("ziua următoare: perechea → o propunere salvată", r.status === "done" && r.pairs === 1 && r.saved === 1 && getProposalsForTests().length === 1);
  check("ziua următoare pornește de unde s-a oprit ieri", r.status === "done" && r.since === now.toISOString());
 
  // 5. Pauză lungă → cel mult 3 zile înapoi
  r = await runDailyReview(new Date(tomorrow.getTime() + 10 * DAY));
  check("după 10 zile de pauză → doar ultimele 3 zile", r.status === "done" && Math.abs(new Date(r.since).getTime() - (tomorrow.getTime() + 7 * DAY)) < 1000);
 
  // 6. Prin adresă, cu cheia corectă (aceeași zi ca rularea reală de acum → skipped, dar 200)
  const res = await call(`Bearer ${CRON}`);
  check("cheie corectă → 200 + rezultatul în JSON", res.status === 200 && typeof (await res.json()).status === "string");
 
  // 7. Bugetul lunar depășit (MONTHLY_BUDGET_USD=1 în teste) → nu rulează
  await logEvent({ type: "reply", costUsd: 5 });
  r = await runDailyReview(new Date()); // bugetul se verifică primul, înaintea „a rulat azi”
  check("buget lunar depășit → skipped monthly_budget", r.status === "skipped" && r.reason === "monthly_budget");
 
  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
 
main();
 