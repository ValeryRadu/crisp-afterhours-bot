// Webhook-urile Crisp: ce a venit și ce facem cu el.
// Aici e doar „sortarea” evenimentului, fără rețea și fără bază de date,
// ca s-o putem testa cu mesaje simulate, fără cheia Crisp.

// Forma unui webhook Crisp (doar câmpurile de care avem nevoie)
export interface CrispWebhook {
  website_id?: string;
  event?: string; // "message:send" (scrie clientul) sau "message:received" (scrie un operator)
  data?: {
    session_id?: string;
    type?: string; // "text", "file", "audio", "note"...
    from?: string; // "user" sau "operator"
    origin?: string; // "chat", "email"...
    content?: unknown; // text pentru "text"; obiect pentru "file" etc.
    fingerprint?: number; // ID-ul unic al mesajului
    user?: { nickname?: string; user_id?: string };
  };
}

// Ce înseamnă evenimentul pentru agent
export type WebhookKind =
  | { kind: "customer_text"; sessionId: string; text: string; fingerprint: number }
  | { kind: "customer_other"; sessionId: string; type: string; fingerprint: number } // fișier, audio, captură
  | { kind: "operator_message"; sessionId: string; fingerprint: number; nickname: string }
  | { kind: "ignore"; why: string; sessionId?: string; fingerprint?: number};

  // Tipurile de mesaje pe care le trimite un om din suport
const HUMAN_OPERATOR_TYPES = ["text", "file", "audio", "animation"];

export function classifyWebhook(body: CrispWebhook, websiteId: string): WebhookKind {
  const d = body.data;
  // „Ignorat” păstrează și ID-urile (dacă există), ca orice webhook să se poată găsi în jurnal
  const ignore = (why: string): WebhookKind => ({
    kind: "ignore",
    why,
    sessionId: d?.session_id,
    fingerprint: typeof d?.fingerprint === "number" ? d.fingerprint : undefined,
  });
  if (!d || !d.session_id || typeof d.fingerprint !== "number") return ignore("fără date de mesaj");
  if (body.website_id !== websiteId) return ignore("alt website_id");

  // 1. Scrie clientul, în chatul de pe site (nu pe email)
  if (body.event === "message:send" && d.from === "user") {
    if (d.origin !== "chat") return ignore(`client, dar origin=${d.origin}`);
    if (d.type === "text" && typeof d.content === "string" && d.content.trim()) {
      return { kind: "customer_text", sessionId: d.session_id, text: d.content.trim(), fingerprint: d.fingerprint };
    }
    // Agentul nu „vede” fișiere și capturi: decidem mai târziu (de obicei transfer la om)
    return { kind: "customer_other", sessionId: d.session_id, type: d.type ?? "unknown", fingerprint: d.fingerprint };
  }

  // 2. Scrie un operator. Notele private NU sunt răspunsuri către client (și draftul nostru e notă)
  if (body.event === "message:received" && d.from === "operator") {
    if (d.type === "note") return ignore("notă privată");
    // Un om din suport scrie text sau trimite fișier/audio/GIF. Restul („event”, formulare,
    // butoane) vine de la sistem sau automatizări, deci nu înseamnă că un om a preluat chatul.
    if (!HUMAN_OPERATOR_TYPES.includes(d.type ?? "")) return ignore(`operator, tip ${d.type}`);
    return {
      kind: "operator_message",
      sessionId: d.session_id,
      fingerprint: d.fingerprint,
      nickname: d.user?.nickname ?? "",
    };
  }

  return ignore(`eveniment ${body.event ?? "necunoscut"}`);
}
