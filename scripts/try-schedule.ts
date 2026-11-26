// Verifică programul suportului: ore, weekend, sărbători, ora de vară/iarnă.
// Rulează cu: npm run try:schedule
import "./test-env"; // PRIMUL import: setările de test
import { isSupportWorking, parseHours, usHolidays } from "../src/schedule";
import { checkCanReply } from "../src/crisp/gate";
import { isLastMessageAfterWait, markHumanReplied, rememberCustomerMessageForTests, setLatestCustomerForTests } from "../src/crisp/chats";
import { offHoursStart } from "../src/schedule";
import { logEvent } from "../src/log";
import { setFakeAvailabilityForTests } from "../src/crisp/api";
 
let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) failed++;
  console.log(ok ? "✅" : "❌", name);
}
// Ora Moldovei → moment exact. Iarna Moldova e UTC+2, vara UTC+3.
const md = (iso: string, offset: "+02:00" | "+03:00") => new Date(`${iso}${offset}`);
 
// Program obișnuit (joi, 12 noiembrie 2026, iarnă)
check("joi 13:59 → suportul NU lucrează (botul răspunde)", !isSupportWorking(md("2026-11-12T13:59", "+02:00")));
check("joi 14:00 → suportul lucrează (botul tace)", isSupportWorking(md("2026-11-12T14:00", "+02:00")));
check("joi 21:59 → suportul lucrează", isSupportWorking(md("2026-11-12T21:59", "+02:00")));
check("joi 22:00 → suportul NU lucrează (botul pornește)", !isSupportWorking(md("2026-11-12T22:00", "+02:00")));
check("joi 03:00 noaptea → suportul NU lucrează", !isSupportWorking(md("2026-11-12T03:00", "+02:00")));
// Weekend
check("sâmbătă 15:00 → suportul NU lucrează", !isSupportWorking(md("2026-11-14T15:00", "+02:00")));
check("duminică 15:00 → suportul NU lucrează", !isSupportWorking(md("2026-11-15T15:00", "+02:00")));
// Ora de vară (iulie, UTC+3)
check("vară, miercuri 15:00 → suportul lucrează", isSupportWorking(md("2026-07-15T15:00", "+03:00")));
check("vară, miercuri 22:30 → suportul NU lucrează", !isSupportWorking(md("2026-07-15T22:30", "+03:00")));
// Sărbători (în zi lucrătoare, la 15:00)
check("Thanksgiving, joi 26.11.2026 → suportul NU lucrează", !isSupportWorking(md("2026-11-26T15:00", "+02:00")));
check("Crăciun, vineri 25.12.2026 → suportul NU lucrează", !isSupportWorking(md("2026-12-25T15:00", "+02:00")));
check("ziua de după Crăciun (luni 28.12) → suportul lucrează", isSupportWorking(md("2026-12-28T15:00", "+02:00")));
check("4 iulie 2026 e sâmbătă: vineri 3 iulie NU e liberă", isSupportWorking(md("2026-07-03T15:00", "+03:00")));
// Datele sărbătorilor mobile din 2026
const h = usHolidays(2026);
check("2026: MLK 19.01, Președinți 16.02, Memorial 25.05", h.has("01-19") && h.has("02-16") && h.has("05-25"));
check("2026: Labor 07.09, Columb 12.10, Thanksgiving 26.11", h.has("09-07") && h.has("10-12") && h.has("11-26"));
check("an cu 5 luni în mai (2027): Memorial = 31.05", usHolidays(2027).has("05-31"));
// Setări greșite → eroare clară
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
check("„Mon-Fri=22:00-14:00” → eroare", throws(() => parseHours("Mon-Fri=22:00-14:00")));
check("„Luni=14:00-22:00” → eroare", throws(() => parseHours("Luni=14:00-22:00")));
 
async function gateChecks() {
  const night = md("2026-11-12T23:00", "+02:00");
  const day = md("2026-11-12T15:00", "+02:00");
  const r1 = await checkCanReply("s-gol", night, false);
  check("BOT_ENABLED=false → botul tace (bot_disabled)", !r1.ok && r1.reason === "bot_disabled");
  const r2 = await checkCanReply("s-gol", day, true);
  check("ziua, suportul lucrează → botul tace (support_hours)", !r2.ok && r2.reason === "support_hours");
  check("noaptea, botul pornit → poate răspunde", (await checkCanReply("s-gol", night, true)).ok);
 
  // 3. Cineva din suport e online în Crisp
  setFakeAvailabilityForTests("online");
  check("noaptea, un om e online în Crisp → botul lucrează oricum (implicit, din 26.11)", (await checkCanReply("s-gol", night, true)).ok);
  const rDay = await checkCanReply("s-gol", day, true);
  check("ziua, un om e online → botul tace (support_hours)", !rDay.ok && rDay.reason === "support_hours");
  const r3 = await checkCanReply("s-gol", night, true, true);
  check("cu RESPECT_OPERATOR_ONLINE=true: om online → botul tace (operator_online)", !r3.ok && r3.reason === "operator_online");
  setFakeAvailabilityForTests("away");
  check("cu RESPECT_OPERATOR_ONLINE=true: omul e „away” → botul poate răspunde", (await checkCanReply("s-gol", night, true, true)).ok);
  setFakeAvailabilityForTests("offline");
 
  // Când începe „noaptea asta”
  check("joi 23:00 → noaptea a început joi 22:00", offHoursStart(night)?.getTime() === md("2026-11-12T22:00", "+02:00").getTime());
  const sat = md("2026-11-14T10:00", "+02:00");
  check("sâmbătă 10:00 → noaptea a început vineri 22:00", offHoursStart(sat)?.getTime() === md("2026-11-13T22:00", "+02:00").getTime());
  check("ziua, în program → nu e noapte (null)", offHoursStart(day) === null);
 
  // 4. A scris un om în noaptea asta?
  await markHumanReplied("s-zi", md("2026-11-12T15:00", "+02:00"));
  check("omul a scris ziua (15:00), clientul la 23:00 → botul poate răspunde", (await checkCanReply("s-zi", night, true)).ok);
  await markHumanReplied("s-noapte", md("2026-11-12T22:30", "+02:00"));
  const r4 = await checkCanReply("s-noapte", night, true);
  check("omul a scris la 22:30, clientul la 23:00 → botul tace (human_replied)", !r4.ok && r4.reason === "human_replied");
  await markHumanReplied("s-weekend", md("2026-11-14T09:00", "+02:00"));
  const r5 = await checkCanReply("s-weekend", sat, true);
  check("weekend: omul a scris sâmbătă 09:00, clientul la 10:00 → botul tace", !r5.ok && r5.reason === "human_replied");
  await markHumanReplied("s-vineri", md("2026-11-13T21:00", "+02:00"));
  check("weekend: omul a scris vineri 21:00 (program), clientul sâmbătă → botul poate răspunde", (await checkCanReply("s-vineri", sat, true)).ok);
 
  // 5. Anti-spam (limita din teste: MAX_MESSAGES_PER_HOUR_PER_CHAT=10)
  for (let i = 0; i < 10; i++) rememberCustomerMessageForTests("s-spam", md("2026-11-12T22:50", "+02:00"));
  check("10 mesaje într-o oră → botul încă răspunde", (await checkCanReply("s-spam", night, true)).ok);
  rememberCustomerMessageForTests("s-spam", md("2026-11-12T22:55", "+02:00"));
  const r6 = await checkCanReply("s-spam", night, true);
  check("al 11-lea mesaj în aceeași oră → botul tace (too_many_messages)", !r6.ok && r6.reason === "too_many_messages");
  check("peste două ore, mesajele vechi nu mai contează", (await checkCanReply("s-spam", md("2026-11-13T01:00", "+02:00"), true)).ok);
 
  // 6. Bugetul lunar (în teste: MONTHLY_BUDGET_USD=1).
  // Costurile se scriu cu data de azi, deci verificăm azi la 01:00 UTC (03:00–04:00 în Moldova: mereu în afara programului)
  const t = new Date();
  t.setUTCHours(1, 0, 0, 0);
  await logEvent({ sessionId: "s-cost", type: "reply", costUsd: 0.6 });
  check("cheltuit $0.60 din $1 → botul poate răspunde", (await checkCanReply("s-buget", t, true)).ok);
  await logEvent({ sessionId: "s-cost", type: "reply", costUsd: 0.5 });
  const r7 = await checkCanReply("s-buget", t, true);
  check("cheltuit $1.10 din $1 → botul tace (monthly_budget)", !r7.ok && r7.reason === "monthly_budget");
 
  // Mesaje pe bucăți → un singur draft (în teste așteptăm 50 ms, nu 10 secunde)
  setLatestCustomerForTests("s-bucati", 1); // "hi"
  const first = isLastMessageAfterWait("s-bucati", 1, 50); // primul mesaj începe să aștepte
  setLatestCustomerForTests("s-bucati", 2); // între timp clientul mai scrie
  check("„hi”, apoi încă un mesaj → primul se oprește", (await first) === false);
  check("ultimul mesaj → merge mai departe (un singur draft)", await isLastMessageAfterWait("s-bucati", 2, 50));
}
 
gateChecks().then(() => {
  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
});