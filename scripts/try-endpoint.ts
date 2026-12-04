// Verifică adresa api/crisp-webhook cu cereri false: parolă, date stricate, jurnal.
// Fără server, fără Crisp și FĂRĂ baza reală (jurnalul merge doar pe ecran).
// Rulează cu: npm run try:endpoint

import { TEST_SECRET as SECRET } from "./test-env"; // PRIMUL import: setările de test
import { POST } from "../api/crisp-webhook";
import { lastHumanReplyAt, rememberOwnMessage } from "../src/crisp/chats";
import { AGENT_NAME } from "../src/prompt";

let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) failed++;
  console.log(ok ? "✅" : "❌", name);
}

// Prindem ce scrie jurnalul pe ecran, ca să verificăm că notificarea a ajuns acolo
const logged: string[] = [];
const realLog = console.log;
console.log = (...args: unknown[]) => {
  logged.push(args.map(String).join(" "));
  realLog(...args);
};

async function main() {
  const send = (key: string, body: string) =>
    POST(new Request(`https://test/api/crisp-webhook?key=${key}`, { method: "POST", body }));
  const customer = JSON.stringify({
    website_id: "site-test",
    event: "message:send",
    data: { session_id: "s1", fingerprint: 1, from: "user", origin: "chat", type: "text", content: "How do I sign out?" },
  });

  check("parolă corectă → 200", (await send(SECRET, customer)).status === 200);
  check("parolă greșită → 401", (await send("gresit", customer)).status === 401);
  check("fără parolă → 401", (await send("", customer)).status === 401);
  check("date stricate → 400", (await send(SECRET, "nu e json")).status === 400);
  check("JSON care nu e obiect → 400", (await send(SECRET, "123")).status === 400);

  await new Promise((r) => setTimeout(r, 100)); // lăsăm lucrul din fundal să termine
  check("mesajul clientului a ajuns în jurnal", logged.some((l) => l.includes("[jurnal: customer_message]") && l.includes("How do I sign out?")));
  check("parola greșită NU a ajuns în jurnal", logged.filter((l) => l.includes("[jurnal: customer_message")).length === 1);

    // 1c: cine a scris ca operator — un om sau chiar agentul?
  const operator = (session: string, fingerprint: number, nickname: string) =>
    JSON.stringify({
      website_id: "site-test",
      event: "message:received",
      data: { session_id: session, fingerprint, from: "operator", origin: "chat", type: "text", content: "Hi!", user: { nickname } },
    });
  await send(SECRET, operator("s-om", 10, "Ana"));
  await send(SECRET, operator("s-agent-nume", 11, AGENT_NAME));
  await rememberOwnMessage("s-agent-fp", 12);
  await send(SECRET, operator("s-agent-fp", 12, "alt nume"));
  await new Promise((r) => setTimeout(r, 100));
  check("om din suport → chatul e marcat", (await lastHumanReplyAt("s-om")) !== null);
  check("mesajul agentului (după nume) → NU e marcat", (await lastHumanReplyAt("s-agent-nume")) === null);
  check("mesajul agentului (după fingerprint) → NU e marcat", (await lastHumanReplyAt("s-agent-fp")) === null);
  console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
  process.exit(failed ? 1 : 0);
}
main();