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
  id: string;
  topic: string;
  question: string;
  answer: string;
  handoff: string;
  always_human: boolean; // true = subiectul merge mereu la om (bani, securitate etc.)
  source: string;
  owner_verified: boolean;
}

const raw = kb as RawEntry[];
// Verificăm baza la pornire: dacă ceva e greșit, aplicația nu pornește deloc.
// Mai bine o eroare clară acum decât un agent care citează intrarea greșită.
const seen = new Set<string>();
raw.forEach((e, i) => {
  const where = `knowledge_base_en.json, intrarea nr. ${i + 1}`;
  if (!/^KB-\d{2,}$/.test(e.id ?? "")) throw new Error(`${where}: id lipsă sau greșit ("${e.id}"), trebuie ca "KB-85"`);
  if (seen.has(e.id)) throw new Error(`${where}: id-ul ${e.id} se repetă`);
  seen.add(e.id);
  for (const field of ["topic", "question", "answer", "handoff"] as const) {
    if (!e[field]?.trim()) throw new Error(`${where} (${e.id}): câmpul "${field}" e gol`);
  }
  // always_human trebuie scris explicit la fiecare intrare (true sau false), nu ghicit din text
  if (typeof e.always_human !== "boolean") {
    throw new Error(`${where} (${e.id}): câmpul "always_human" lipsește, trebuie true sau false`);
  }
  // Textul spune „Always”, dar flagul e false: modelul ar preda chatul, iar codul ar lăsa răspunsul să treacă.
  // Una dintre ele e greșită, deci oprim pornirea până o corectăm.
  if (e.handoff.trim().startsWith("Always") && !e.always_human) {
    throw new Error(`${where} (${e.id}): "handoff" începe cu „Always”, dar "always_human" e false`);
  }
});

// Intră în prompt doar ce a verificat proprietarul
export const entries: KbEntry[] = raw
  .filter((e) => e.owner_verified)
  .map((e) => ({
    id: e.id, // fix, din JSON: nu se schimbă când adăugăm sau ștergem alte intrări
    topic: e.topic,
    question: e.question,
    answer: e.answer,
    handoff: e.handoff,
    alwaysHuman: e.always_human, // din JSON, explicit (punctul 14 din code review)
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
