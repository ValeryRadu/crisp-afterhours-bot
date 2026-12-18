process.env.CLAUDE_FAKE = "true";
process.env.DATABASE_URL = "";
process.env.BOT_ENABLED = "true";

const SECRET = "0123456789abcdef0123456789abcdef";
const NOW = 1_765_000_000;

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failed++;
  console.log(ok ? "✅" : "❌", name, detail ? `→ ${detail}` : "");
}

async function main() {
  const { signBody, verifySignature } = await import("../src/loadhunter/signature.js");
  const { parsePayload, toTurns, lastCustomerSentOnlyFiles } = await import("../src/loadhunter/payload.js");
  const { decisionFor } = await import("../src/loadhunter/process.js");
  const { claimMessage } = await import("../src/loadhunter/claims.js");
  const { HANDOFF_TEXT } = await import("../src/prompt.js");

  const body = '{"threadId":12}';
  const header = signBody(SECRET, NOW, body);
  check("signature round trip", verifySignature(SECRET, header, body, NOW));
  check("tampered body", !verifySignature(SECRET, header, '{"threadId":13}', NOW));
  check("wrong secret", !verifySignature("x".repeat(32), header, body, NOW));
  check("old timestamp", !verifySignature(SECRET, header, body, NOW + 301));
  check("malformed header", !verifySignature(SECRET, "v1=abc", body, NOW));
  check("missing header", !verifySignature(SECRET, null, body, NOW));

  const payload = {
    threadId: 12,
    messageId: 52,
    principal: "user",
    mode: "draft",
    confidenceThreshold: 0.7,
    history: [
      { role: "agent", text: "Welcome back", hasAttachments: false, sentAt: 1 },
      { role: "customer", text: "How do I pin the extension after installing it?", hasAttachments: false, sentAt: 2 },
    ],
  };
  const parsed = parsePayload(payload);
  check("payload parses", parsed !== null && parsed.threadId === 12 && parsed.history.length === 2);
  check("payload without history", parsePayload({ ...payload, history: [] }) === null);
  check("payload with a bad role", parsePayload({ ...payload, history: [{ role: "admin", text: "x", hasAttachments: false, sentAt: 1 }] }) === null);
  check("payload with a text thread id", parsePayload({ ...payload, threadId: "12" }) === null);
  check("payload with a threshold above 1", parsePayload({ ...payload, confidenceThreshold: 70 }) === null);
  check("payload from a guest", parsePayload({ ...payload, principal: "guest" })?.principal === "guest");
  check("payload with a fractional message id", parsePayload({ ...payload, messageId: 1.5 }) === null);
  check("payload with an unknown mode", parsePayload({ ...payload, mode: "silent" }) === null);
  check("payload drops unknown fields", parsed !== null && !("extra" in (parsePayload({ ...payload, extra: 1 }) ?? {})));

  const turns = toTurns(parsed!.history);
  check("leading agent turns dropped", turns.length === 1 && turns[0].role === "customer");
  const withFile = toTurns([
    { role: "customer", text: "", hasAttachments: true, sentAt: 1 },
    { role: "agent", text: "Thanks", hasAttachments: false, sentAt: 2 },
    { role: "customer", text: "Here it is", hasAttachments: false, sentAt: 3 },
  ]);
  check("file without text named for Claude", withFile[0].text.includes("file"), withFile[0].text);
  const agentFile = toTurns([
    { role: "customer", text: "Can you send the invoice?", hasAttachments: false, sentAt: 1 },
    { role: "agent", text: "", hasAttachments: true, sentAt: 2 },
    { role: "customer", text: "Thanks, what now?", hasAttachments: false, sentAt: 3 },
  ]);
  check("agent file is not described as the customer's", agentFile[1].text === "[The support agent sent a file without text]", agentFile[1].text);
  check("first forward of a message is claimed", await claimMessage(12, 900));
  check("repeated forward of a message is refused", !(await claimMessage(12, 900)));
  check("another message is claimed", await claimMessage(12, 901));
  check("files only is detected", lastCustomerSentOnlyFiles([{ role: "customer", text: " ", hasAttachments: true, sentAt: 1 }]));
  check("file with text is not files only", !lastCustomerSentOnlyFiles([{ role: "customer", text: "see", hasAttachments: true, sentAt: 1 }]));

  const fileDecision = await decisionFor(
    { ...parsed!, history: [{ role: "customer", text: "", hasAttachments: true, sentAt: 1 }] },
    "lh:test",
  );
  check(
    "files only hands off without Claude",
    fileDecision.action === "handoff" && fileDecision.reason === "attachment" && fileDecision.text === HANDOFF_TEXT && fileDecision.model === "none",
  );

  const answer = await decisionFor(parsed!, "lh:test");
  const keys = ["threadId", "replyToMessageId", "action", "text", "reason", "summary", "urgent", "kbIds", "confidence", "model", "usage"];
  check("decision has the LoadHunter shape", JSON.stringify(Object.keys(answer)) === JSON.stringify(keys), Object.keys(answer).join(","));
  check("decision answers the forwarded message", answer.threadId === 12 && answer.replyToMessageId === 52);
  check("decision kb ids look like KB-00", answer.kbIds.every((id) => /^KB-\d{2,6}$/.test(id)), answer.kbIds.join(","));
  check("decision usage is numbers", Object.values(answer.usage).every((n) => typeof n === "number"));

  const money = await decisionFor(
    { ...parsed!, history: [{ role: "customer", text: "I want a refund for my subscription", hasAttachments: false, sentAt: 1 }] },
    "lh:test",
  );
  check("money hands off with a reason", money.action === "handoff" && money.reason === "money" && money.summary !== null, `${money.action} ${money.reason}`);

  const strict = await decisionFor({ ...parsed!, confidenceThreshold: 1 }, "lh:test");
  check("threshold from LoadHunter is applied", strict.action === "handoff", `${strict.action} ${strict.reason}`);

  process.exit(failed ? 1 : 0);
}

main();
