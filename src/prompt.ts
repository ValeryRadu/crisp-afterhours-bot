// Promptul de sistem: instrucțiunile agentului + baza de cunoștințe.
//
// Textul instrucțiunilor stă în src/prompt/instructions.md, ca să poată fi
// citit și modificat fără să atingi codul. Aici doar completăm locurile
// {{AGENT_NAME}} și {{HANDOFF_TEXT}} și adăugăm baza de cunoștințe.
//
// Totul e marcat pentru cache: instrucțiunile și baza sunt identice la
// fiecare mesaj, deci Claude le citește din cache, mult mai ieftin.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";
import { knowledgeAsText } from "./knowledge";

export const AGENT_NAME = "LoadHunter AI Assistant";

// Textul fix de transfer, aprobat de șef (04.11.2026). Îl trimite codul, nu modelul.
export const HANDOFF_TEXT =
  "Thanks for reaching out. I've passed your message to our team, and a person will reply here as soon as they're back.";

// Fraza pe care codul o pune la începutul primului mesaj din conversație
export const AI_INTRO = `I'm ${AGENT_NAME}, an AI.`;

const instructionsTemplate = readFileSync(join(__dirname, "prompt", "instructions.md"), "utf-8");

export function instructionsText(): string {
  return instructionsTemplate
    .replaceAll("{{AGENT_NAME}}", AGENT_NAME)
    .replaceAll("{{HANDOFF_TEXT}}", HANDOFF_TEXT);
}

export function buildSystemPrompt() {
  return [
    { type: "text" as const, text: instructionsText() },
    {
      type: "text" as const,
      text: `<knowledge_base>\n${knowledgeAsText()}\n</knowledge_base>`,
      // Sfârșitul părții care nu se schimbă: tot ce e până aici intră în cache.
      // Durata (5m sau 1h) vine din setarea PROMPT_CACHE_TTL. Decizia: 1h (vezi decizii-a2.md).
      cache_control: { type: "ephemeral" as const, ttl: config.claude.cacheTtl },
    },
  ];
}
