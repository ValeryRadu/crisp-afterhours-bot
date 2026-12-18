import { decide } from "../agent";
import type { Usage } from "../claude";
import { config } from "../config";
import { logEvent } from "../log";
import { HANDOFF_TEXT } from "../prompt";
import { claimMessage } from "./claims";
import { lastCustomerSentOnlyFiles, type Payload, toTurns } from "./payload";
import { signBody } from "./signature";

export type DecisionBody = {
  threadId: number;
  replyToMessageId: number;
  action: "reply" | "handoff";
  text: string;
  reason: string | null;
  summary: string | null;
  urgent: boolean;
  kbIds: string[];
  confidence: number | null;
  model: string;
  usage: Usage;
};

const KB_ID = /^KB-\d{2,6}$/;
const MAX_KB_IDS = 20;
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000];
const POST_TIMEOUT_MS = 8_000;
const NO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, costUsd: 0 };

export async function processLoadhunter(payload: Payload): Promise<void> {
  const sessionId = `lh:${payload.threadId}`;
  try {
    if (!config.bot.enabled) {
      await logEvent({ sessionId, type: "skipped", message: "BOT_ENABLED=false" });
      return;
    }
    if (!(await safeClaim(payload, sessionId))) {
      await logEvent({ sessionId, type: "skipped", message: `duplicate forward of message ${payload.messageId}` });
      return;
    }
    if (payload.history.at(-1)?.role !== "customer") {
      await logEvent({ sessionId, type: "skipped", message: "history does not end with a customer message" });
      return;
    }
    await postWithRetry(await safeDecisionFor(payload, sessionId), sessionId);
  } catch (err) {
    await logEvent({ sessionId, type: "error", message: `processLoadhunter: ${describe(err)}` });
  }
}

export async function decisionFor(payload: Payload, sessionId: string): Promise<DecisionBody> {
  if (lastCustomerSentOnlyFiles(payload.history)) {
    await logEvent({ sessionId, type: "handoff", message: "[file]", payload: { reason: "attachment" } });
    return handoffFor(payload, "attachment", "The customer sent a file without text");
  }

  const decision = await decide(toTurns(payload.history), sessionId, payload.confidenceThreshold);
  const isHandoff = decision.action === "handoff";
  return {
    threadId: payload.threadId,
    replyToMessageId: payload.messageId,
    action: decision.action,
    text: decision.text,
    reason: isHandoff ? decision.reason : null,
    summary: isHandoff ? decision.summary : null,
    urgent: isHandoff ? decision.urgent : false,
    kbIds: decision.kbIds.filter((id) => KB_ID.test(id)).slice(0, MAX_KB_IDS),
    confidence: isValidConfidence(decision.confidence) ? decision.confidence : null,
    model: decision.model || "none",
    usage: decision.usage ?? NO_USAGE,
  };
}

async function safeClaim(payload: Payload, sessionId: string): Promise<boolean> {
  try {
    return await claimMessage(payload.threadId, payload.messageId);
  } catch (err) {
    await logEvent({ sessionId, type: "error", message: `claimMessage: ${describe(err)}` });
    return true;
  }
}

async function safeDecisionFor(payload: Payload, sessionId: string): Promise<DecisionBody> {
  try {
    return await decisionFor(payload, sessionId);
  } catch (err) {
    await logEvent({ sessionId, type: "error", message: `decisionFor: ${describe(err)}` });
    return handoffFor(payload, "technical_error", "The AI assistant could not answer");
  }
}

function handoffFor(payload: Payload, reason: string, summary: string): DecisionBody {
  return {
    threadId: payload.threadId,
    replyToMessageId: payload.messageId,
    action: "handoff",
    text: HANDOFF_TEXT,
    reason,
    summary,
    urgent: false,
    kbIds: [],
    confidence: null,
    model: "none",
    usage: NO_USAGE,
  };
}

async function postWithRetry(decision: DecisionBody, sessionId: string): Promise<void> {
  for (const delayMs of RETRY_DELAYS_MS) {
    try {
      await postDecision(decision);
      return;
    } catch (err) {
      await logEvent({ sessionId, type: "error", message: `postDecision, retrying in ${delayMs}ms: ${describe(err)}` });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  await postDecision(decision);
}

async function postDecision(decision: DecisionBody): Promise<void> {
  const { apiUrl, secret } = config.loadhunter;
  if (!apiUrl || !secret) throw new Error("LH_API_URL or SUPPORT_BOT_SECRET is not set");
  const body = JSON.stringify(decision);
  const response = await fetch(`${apiUrl}/support_bot.php`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-LH-Signature": signBody(secret, Math.floor(Date.now() / 1000), body) },
    body,
    signal: AbortSignal.timeout(POST_TIMEOUT_MS),
  });
  if (response.status === 409) return;
  if (!response.ok) {
    throw new Error(`LoadHunter answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isValidConfidence(confidence: number | null): confidence is number {
  return typeof confidence === "number" && Number.isFinite(confidence) && confidence >= 0 && confidence <= 1;
}
