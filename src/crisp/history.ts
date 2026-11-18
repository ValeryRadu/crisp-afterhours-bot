// Transformă istoricul din Crisp în conversația pe care o înțelege decide() (din A2).
import type { ChatTurn } from "../claude";
import type { CrispMessage } from "./api";

const ATTACHMENT_TYPES = ["file", "audio", "animation"];

// Marcajul pus după mesajele pe care le-a preluat echipa (un draft respins): Claude răspunde doar la ce e nou
export const HANDLED_MARKER = "[Earlier messages were passed to our team. Answer only the new messages below.]";

// handledUntil (ms): mesajele până la acest moment le-a preluat echipa → după ele punem HANDLED_MARKER
export function toTurns(messages: CrispMessage[], handledUntil?: number): ChatTurn[] {
  const turns: ChatTurn[] = [];
  const sorted = [...messages].sort((a, b) => a.timestamp - b.timestamp); // de la cel mai vechi
  let markerPlaced = handledUntil === undefined;
  for (const m of sorted) {
    if (!markerPlaced && m.timestamp > handledUntil! && turns.length > 0) {
      turns.push({ role: "agent", text: HANDLED_MARKER });
      markerPlaced = true;
    }
    if (m.from === "user") {
      if (m.type === "text" && typeof m.content === "string" && m.content.trim()) {
        turns.push({ role: "customer", text: m.content.trim() });
      } else if (ATTACHMENT_TYPES.includes(m.type)) {
        // Claude nu vede fișierul, dar trebuie să știe că există
        turns.push({ role: "customer", text: `[The customer sent an attachment (${m.type}). You cannot see it.]` });
      }
    } else if (m.from === "operator" && m.type === "text" && typeof m.content === "string" && m.content.trim()) {
      // Răspunsurile operatorilor și ale botului. Notele private NU intră: clientul nu le-a văzut.
      turns.push({ role: "agent", text: m.content.trim() });
    }
  }
  return turns;
}