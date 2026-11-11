// Verifică sortarea webhook-urilor Crisp pe mesaje simulate (fără cheie, fără rețea).
// Rulează cu: npm run try:webhook
import { classifyWebhook, type CrispWebhook } from "../src/crisp/webhook";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failed++;
  console.log(ok ? "✅" : "❌", name, detail ? `→ ${detail}` : "");
}

const SITE = "site-test";
// Un webhook simulat, după exemplul din documentația Crisp; schimbăm doar ce ne interesează
const hook = (event: string, data: Record<string, unknown>, website_id = SITE): CrispWebhook => ({
  website_id,
  event,
  data: { session_id: "session_1", fingerprint: 111, origin: "chat", type: "text", ...data },
});

const k = (h: CrispWebhook) => classifyWebhook(h, SITE).kind;

check("clientul scrie text în chat → customer_text", k(hook("message:send", { from: "user", content: "How do I sign out?" })) === "customer_text");
check("clientul trimite o captură → customer_other", k(hook("message:send", { from: "user", type: "file", content: { url: "x" } })) === "customer_other");
check("clientul scrie pe email → ignore", k(hook("message:send", { from: "user", origin: "email", content: "hi" })) === "ignore");
check("text gol → customer_other (nu-l trimitem lui Claude)", k(hook("message:send", { from: "user", content: "   " })) === "customer_other");
check("operatorul răspunde → operator_message", k(hook("message:received", { from: "operator", content: "Hi!", user: { nickname: "Ana" } })) === "operator_message");
check("notă privată → ignore (nu e răspuns către client)", k(hook("message:received", { from: "operator", type: "note", content: "draft" })) === "ignore");
check("alt site → ignore", k(hook("message:send", { from: "user", content: "hi" }, "alt-site")) === "ignore");
check("alt eveniment → ignore", k(hook("session:set_state", { from: "user" })) === "ignore");
// Corectura 1: doar mesajele unui om din suport contează ca „operator”
check("operator: eveniment de sistem → ignore", k(hook("message:received", { from: "operator", type: "event", content: { namespace: "state:resolved" } })) === "ignore");
check("operator: formular (picker) → ignore", k(hook("message:received", { from: "operator", type: "picker", content: { id: "p1" } })) === "ignore");
check("operator: GIF → operator_message", k(hook("message:received", { from: "operator", type: "animation", content: { url: "x" } })) === "operator_message");
check("clientul trimite un GIF → customer_other, NU operator", k(hook("message:send", { from: "user", type: "animation", content: { url: "x" } })) === "customer_other");
// Corectura 2: „ignorat” păstrează ID-urile pentru jurnal
const ign = classifyWebhook(hook("message:received", { from: "operator", type: "note", content: "draft" }), SITE);
check("ignore păstrează sessionId și fingerprint", ign.kind === "ignore" && ign.sessionId === "session_1" && ign.fingerprint === 111);
check("fără fingerprint → ignore", classifyWebhook({ website_id: SITE, event: "message:send", data: { session_id: "s", from: "user" } }, SITE).kind === "ignore");

console.log(failed ? `\n❌ ${failed} verificări au picat` : "\n✅ Toate verificările au trecut");
process.exit(failed ? 1 : 0);