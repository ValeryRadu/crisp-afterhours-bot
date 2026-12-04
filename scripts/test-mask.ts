// Rulează cu: npx tsx scripts/test-mask.ts
import { maskText } from "../src/mask";

const cases: [string, (out: string) => boolean][] = [
  ["My email is john.doe@gmail.com", (o) => !o.includes("john.doe") && o.includes("@gmail.com")],
  ["Call me at +1 (312) 555-0198", (o) => !o.includes("555-0198") && o.includes("98]")],
  ["phone 312.555.0198 please", (o) => !o.includes("555")],
  ["card 4111 1111 1111 1111", (o) => o.includes("[card ascuns]")],
  ["Load #48213 pays $2,450", (o) => o === "Load #48213 pays $2,450"],
  ["Pickup 10/11/2026 at 9:30", (o) => o === "Pickup 10/11/2026 at 9:30"],
  // 22.11: emailurile companiei rămân, cele care doar seamănă — nu
  ["Write to support@loadhunter.io", (o) => o === "Write to support@loadhunter.io"],
  ["ana@team.loadhunt.ai", (o) => o === "ana@team.loadhunt.ai"],
  ["fake@loadhunter.io.ru", (o) => !o.includes("fake@")],
  ["john@myloadhunter.io", (o) => !o.includes("john@")],

];

let failed = 0;
for (const [input, ok] of cases) {
  const out = maskText(input);
  const pass = ok(out);
  if (!pass) failed++;
  console.log(pass ? "✅" : "❌", JSON.stringify(input), "→", JSON.stringify(out));
}
process.exit(failed ? 1 : 0);
