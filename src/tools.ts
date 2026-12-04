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
  "message_too_long", // mesajul clientului e prea lung: merge la om fără apel la Claude
  "small_talk_rule", // salut sau întrebare de clarificare care nu respectă limitele (lungime, cifre, „?”)
  "invalid_confidence", // confidence nu e un număr între 0 și 1 (de ex. 85 în loc de 0.85)
  "reply_too_long", // răspunsul are peste MAX_REPLY_WORDS cuvinte
  "attachment", // clientul a trimis o poză, un fișier sau un mesaj vocal: botul nu le vede
] as const;

export type HandoffReason =
  | (typeof MODEL_HANDOFF_REASONS)[number]
  | (typeof CODE_HANDOFF_REASONS)[number];

// Ce fel de răspuns trimite agentul. Codul aplică reguli diferite pentru fiecare.
export const REPLY_KINDS = ["kb_answer", "greeting", "clarify", "fixed"] as const;
export type ReplyKind = (typeof REPLY_KINDS)[number];

export interface ReplyInput {
  kind: ReplyKind;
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
  partial_kb_ids?: string[]; // doar ID-urile pe care se bazează partial_answer
  warn_sensitive_data?: boolean; // clientul a trimis parolă/card → codul adaugă fraza fixă
  offer_contacts?: boolean; // clientul cere un om sau un telefon → codul adaugă emailul și formularul
  extra_question?: string;
}

const kbIds = {
  type: "array",
  items: { type: "string" },
  description: 'Ids of the knowledge base entries you used, e.g. ["KB-12"]. Empty list if none fits.',
} as const;

const confidence = {
  type: "number",
  description: "A number from 0 to 1 (for example 0.85, not 85): how sure you are that this is correct and complete. Be honest.",
} as const;

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "reply_to_customer",
    description:
      "Send a message to the customer: an answer from the knowledge base when no handoff rule applies, a short reply to a greeting or thanks, one clarifying question, or a fixed sentence from the instructions.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: [...REPLY_KINDS],
          description:
            "kb_answer: an answer from the knowledge base (kb_ids required). greeting: a short reply to hi or thanks. clarify: one short clarifying question (section 4). fixed: one of the fixed sentences from sections 1, 5 and 7, word for word. Any steps, facts or advice make it a kb_answer with kb_ids. A clarify asks exactly one question.",
        },
        message: { type: "string", description: "The answer for the customer, in English." },
        kb_ids: kbIds,
        confidence,
      },
      required: ["kind", "message", "kb_ids", "confidence"],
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
          description: "Optional, only when the message mixes money with another question: your answer to the non-money part, from the knowledge base. Put the ids you used in partial_kb_ids.",
        },
        warn_sensitive_data: {
          type: "boolean",
          description: "True if the customer sent a password, card number, factoring login or sign-in code. The system adds the fixed warning.",
        },
        offer_contacts: {
          type: "boolean",
          description: "True if the customer asks for a human or a phone number. The system adds the support email and form.",
        },
        partial_kb_ids: {
          type: "array",
          items: { type: "string" },
          description: "Ids of the knowledge base entries used only for your answer in partial_answer. Do not include the money or always-human entries here.",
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
