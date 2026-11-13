// Transformă istoricul din Crisp în conversația pe care o înțelege decide() (din A2).
import type { ChatTurn } from "../claude";
import type { CrispMessage } from "./api";

const ATTACHMENT_TYPES = ["file", "audio", "animation"];

export function toTurns(messages: CrispMessage[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  const sorted = [...messages].sort((a, b) => a.timestamp - b.timestamp); // de la cel mai vechi
  for (const m of sorted) {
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