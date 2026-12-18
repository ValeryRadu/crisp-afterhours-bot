import { z } from "zod";
import type { ChatTurn } from "../claude";

const historyItemSchema = z.object({
  role: z.enum(["customer", "agent"]),
  text: z.string(),
  hasAttachments: z.boolean(),
  sentAt: z.number(),
});

const payloadSchema = z.object({
  threadId: z.number().int().positive(),
  messageId: z.number().int().positive(),
  principal: z.enum(["user", "guest"]),
  mode: z.enum(["draft", "auto"]),
  confidenceThreshold: z.number().min(0).max(1),
  history: z.array(historyItemSchema).min(1),
});

export type HistoryItem = z.infer<typeof historyItemSchema>;
export type Payload = z.infer<typeof payloadSchema>;

const FILES_ONLY_TEXT = {
  customer: "[The customer sent a file without text]",
  agent: "[The support agent sent a file without text]",
} as const;

export function parsePayload(value: unknown): Payload | null {
  const parsed = payloadSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function toTurns(history: HistoryItem[]): ChatTurn[] {
  const turns = history.map((item): ChatTurn => ({
    role: item.role,
    text: item.text.trim() || (item.hasAttachments ? FILES_ONLY_TEXT[item.role] : ""),
  }));
  const firstCustomer = turns.findIndex((turn) => turn.role === "customer");
  return firstCustomer === -1 ? [] : turns.slice(firstCustomer).filter((turn) => turn.text !== "");
}

export function lastCustomerSentOnlyFiles(history: HistoryItem[]): boolean {
  const last = history.at(-1);
  return last?.role === "customer" && last.hasAttachments && last.text.trim() === "";
}
