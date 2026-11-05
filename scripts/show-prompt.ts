// Afișează promptul și o estimare a mărimii lui.
// Rulează cu: npm run show:prompt
import { entries } from "../src/knowledge";
import { buildSystemPrompt } from "../src/prompt";

const blocks = buildSystemPrompt();
const chars = blocks.reduce((n, b) => n + b.text.length, 0);

console.log(blocks[0].text);
console.log("\n--- primele 2 intrări din bază ---\n");
console.log(blocks[1].text.split("\n\n").slice(0, 2).join("\n\n"));
console.log("\n--- rezumat ---");
console.log(`Intrări în bază: ${entries.length} (dintre care „mereu la om”: ${entries.filter((e) => e.alwaysHuman).length})`);
console.log(`Mărimea promptului: ${chars} caractere ≈ ${Math.round(chars / 4)} tokeni (estimare; numărul exact îl aflăm cu cheia)`);
