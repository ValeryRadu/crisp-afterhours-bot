// Încarcă baza de cunoștințe și o transformă în text pentru prompt.
// Câmpul `source` NU intră în prompt: e pentru noi (de unde vine răspunsul),
// modelului nu-i folosește și ar dubla costul fiecărui apel.
// Folosim varianta în engleză. Originalul în română (baza_cunostinte.json) rămâne pentru noi.
import kb from "./knowledge/knowledge_base_en.json";

export interface KbEntry {
  id: string; // KB-01, KB-02... ca să știm pe ce intrare s-a bazat agentul
  topic: string;
  question: string;
  answer: string;
  handoff: string; // regula „când chemăm omul”
  alwaysHuman: boolean; // true = subiectul merge mereu la om
}

interface RawEntry {
  topic: string;
  question: string;
  answer: string;
  handoff: string;
  source: string;
  owner_verified: boolean;
}

const raw = kb as RawEntry[];

// Intră în prompt doar ce a verificat proprietarul
export const entries: KbEntry[] = raw
  .filter((e) => e.owner_verified)
  .map((e, i) => ({
    id: `KB-${String(i + 1).padStart(2, "0")}`,
    topic: e.topic,
    question: e.question,
    answer: e.answer,
    handoff: e.handoff,
    alwaysHuman: e.handoff.trim().startsWith("Always"),
  }));

export function knowledgeAsText(): string {
  return entries
    .map(
      (e) =>
        `<entry id="${e.id}" topic="${e.topic}"${e.alwaysHuman ? ' always_human="true"' : ""}>\n` +
        `Q: ${e.question}\n` +
        `A: ${e.answer}\n` +
        `Hand off when: ${e.handoff}\n` +
        `</entry>`,
    )
    .join("\n\n");
}
