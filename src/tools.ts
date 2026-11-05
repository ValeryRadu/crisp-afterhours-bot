// Cele două „butoane” ale agentului: descrierea pe care o vede Claude
// și tipurile datelor pe care le primim înapoi când apasă un buton.
import type Anthropic from "@anthropic-ai/sdk";

// Motivele de transfer pe care le poate alege modelul (secțiunea 8 din instrucțiuni)
export const MODEL_HANDOFF_REASONS = [
  "money",
  "cancellation",
  "angry_customer",
  "asks_for_human",
  "problem_for_several_customers",
  "account_security",
  "no_answer_in_knowledge_base",
  "knowledge_base_rule",
  "offensive_or_threat",
] as const;

// Motive pe care le pune doar codul, nu modelul (plasele de siguranță)
export const CODE_HANDOFF_REASONS = [
  "low_confidence", // încrederea sub prag
  "always_human_entry", // a răspuns direct dintr-o intrare marcată „Always”
  "invalid_kb_reference", // a citat un ID care nu există în bază
  "technical_error", // Claude nu a răspuns (eroare de rețea, suprasolicitare...)
  "budget_exhausted", // s-au terminat creditele
] as const;

export type HandoffReason =
  | (typeof MODEL_HANDOFF_REASONS)[number]
  | (typeof CODE_HANDOFF_REASONS)[number];

export interface ReplyInput {
  message: string;
  kb_ids: string[];
  confidence: number;
}

export interface HandoffInput {
  reason: (typeof MODEL_HANDOFF_REASONS)[number];
  summary: string;
  urgent: boolean;
  kb_ids: string[];
  confidence: number;
  partial_answer?: string;
  extra_question?: string;
}

const kbIds = {
  type: "array",
  items: { type: "string" },
  description: 'Ids of the knowledge base entries you used, e.g. ["KB-12"]. Empty list if none fits.',
} as const;

const confidence = {
  type: "number",
  description: "From 0 to 1: how sure you are that this is correct and complete. Be honest.",
} as const;

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "reply_to_customer",
    description:
      "Send an answer to the customer. Use only when the knowledge base answers the question and no handoff rule applies.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        message: { type: "string", description: "The answer for the customer, in English." },
        kb_ids: kbIds,
        confidence,
      },
      required: ["message", "kb_ids", "confidence"],
      additionalProperties: false,
    },
  },
  {
    name: "handoff_to_human",
    description:
      "Pass the conversation to the support team. The system sends the fixed handoff text to the customer and marks the chat. Use in every case from section 6.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        reason: {  type: "string",
          enum: [...MODEL_HANDOFF_REASONS],
          description: "If several reasons apply, use the first one in this list.", },
        summary: { type: "string", description: "One line for the support team: what the customer needs." },
        urgent: {
          type: "boolean",
          description: "True only for a possible problem for several customers, or a threat or danger.",
        },
        kb_ids: kbIds,
        confidence,
        partial_answer: {
          type: "string",
          description: "Optional, only in the cases from section 6 (include all that apply): your answer to the non-money part of a mixed message; the fixed sentence about passwords or card details; the fixed sentence with the support email and form.",
        },
        extra_question: {
          type: "string",
          description: "Optional short question the team will need answered (sign-in email, screenshot, load board...).",
        },
      },
      required: ["reason", "summary", "urgent", "kb_ids", "confidence"],
      additionalProperties: false,
    },
  },
];
