// Verifică transformarea istoricului Crisp în conversația pentru decide().
// Rulează cu: npm run try:history
import "./test-env"; // PRIMUL import: setările de test
import type { CrispMessage } from "../src/crisp/api";
import { HANDLED_MARKER, toTurns } from "../src/crisp/history";

let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) failed++;
  console.log(ok ? "✅" : "❌", name);
}

let t = 1_000;
const msg = (from: "user" | "operator", type: string, content: unknown): CrispMessage => ({
  from, type, content, fingerprint: t, timestamp: (t += 1_000),
});

const history: CrispMessage[] = [
  msg("operator", "text", "Hi! I'm LoadHunter AI Assistant, an AI."), // prezentarea de la deschidere
  msg("user", "text", "hi"),
  msg("user", "text", "  loads don't show on DAT  "),
  msg("operator", "note", "DRAFT: ..."), // notă privată
  msg("operator", "event", { namespace: "state:resolved" }), // eveniment de sistem
  msg("user", "file", { url: "https://x/screenshot.png" }),
];
const turns = toTurns(history);

check("notele private NU intră în conversație", !turns.some((x) => x.text.includes("DRAFT")));
check("evenimentele de sistem NU intră", turns.length === 4);
check("textul clientului e curățat de spații", turns[2].text === "loads don't show on DAT");
check("captura → mesaj „nu o poți vedea” pentru Claude", turns[3].role === "customer" && turns[3].text.includes("attachment (file)"));
check("prezentarea botului rămâne ca mesaj al agentului", turns[0].role === "agent");
check("ordinea: de la cel mai vechi", toTurns([...history].reverse()).map((x) => x.text).join("|") === turns.map((x) => x.text).join("|"));


// Marcajul „le-a preluat echipa” după mesajele dintr-un draft respins (varianta 2)
const withRejected: CrispMessage[] = [
  { from: "user", type: "text", content: "How do I cancel?", fingerprint: 1, timestamp: 1_000 },
  { from: "user", type: "text", content: "How do I install?", fingerprint: 2, timestamp: 5_000 },
];
const marked = toTurns(withRejected, 2_000).map((x) => x.text);
check("marcajul stă între întrebarea respinsă și cea nouă", marked.join("|") === `How do I cancel?|${HANDLED_MARKER}|How do I install?`);
check("fără draft respins → fără marcaj", !toTurns(withRejected).some((x) => x.text === HANDLED_MARKER));

console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
process.exit(failed ? 1 : 0);