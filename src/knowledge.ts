// Încarcă baza de cunoștințe și o transformă în text pentru prompt.
// Câmpul `source` NU intră în prompt: e pentru noi (de unde vine răspunsul),
// modelului nu-i folosește și ar dubla costul fiecărui apel.
// Folosim varianta în engleză. Originalul în română (baza_cunostinte.json) rămâne pentru noi.
import { neon } from "@neondatabase/serverless";
import { config } from "./config";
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
 
// Verificarea unei intrări (din JSON sau din Neon). Aruncă eroare cu motivul, dacă ceva e greșit.
function checkEntry(e: Omit<RawEntry, "source" | "owner_verified">, where: string): void {
  if (!/^KB-\d{2,}$/.test(e.id ?? "")) throw new Error(`${where}: id lipsă sau greșit ("${e.id}"), trebuie ca "KB-85"`);
  for (const field of ["topic", "question", "answer", "handoff"] as const) {
    if (!e[field]?.trim()) throw new Error(`${where} (${e.id}): câmpul "${field}" e gol`);
  }
  // always_human trebuie scris explicit la fiecare intrare (true sau false), nu ghicit din text
  if (typeof e.always_human !== "boolean") {
    throw new Error(`${where} (${e.id}): câmpul "always_human" lipsește, trebuie true sau false`);
  }
  // Textul spune „Always”, dar flagul e false: modelul ar preda chatul, iar codul ar lăsa răspunsul să treacă.
  if (e.handoff.trim().startsWith("Always") && !e.always_human) {
    throw new Error(`${where} (${e.id}): "handoff" începe cu „Always”, dar "always_human" e false`);
  }
}
 
const toEntry = (e: Omit<RawEntry, "source" | "owner_verified">): KbEntry => ({
  id: e.id, // fix: nu se schimbă când adăugăm sau ștergem alte intrări
  topic: e.topic,
  question: e.question,
  answer: e.answer,
  handoff: e.handoff,
  alwaysHuman: e.always_human, // explicit (punctul 14 din code review)
});
 
// Verificăm fișierul la pornire: dacă ceva e greșit, aplicația nu pornește deloc.
// Mai bine o eroare clară acum decât un agent care citează intrarea greșită.
const seen = new Set<string>();
raw.forEach((e, i) => {
  const where = `knowledge_base_en.json, intrarea nr. ${i + 1}`;
  checkEntry(e, where);
  if (seen.has(e.id)) throw new Error(`${where}: id-ul ${e.id} se repetă`);
  seen.add(e.id);
});
 
// Din fișier intră în prompt doar ce a verificat proprietarul
const fileEntries: KbEntry[] = raw.filter((e) => e.owner_verified).map(toEntry);
 
// ───────── Intrările aprobate din Neon (22.11) ─────────
// Botul nu poate scrie în fișierul JSON, așa că intrările noi și cele actualizate (aprobate cu ✅)
// stau în tabelul kb_entries. Botul folosește fișierul + Neon; la același ID câștigă Neon.
// Fără DATABASE_URL (teste) se țin în memorie.
type DbEntry = Omit<RawEntry, "source" | "owner_verified">;
const sql = config.databaseUrl ? neon(config.databaseUrl) : null;
let memDbEntries: DbEntry[] = [];
 
// Intrările folosite acum de bot (fișier + Neon). Se reîncarcă din Neon cel mult o dată pe minut.
export let entries: KbEntry[] = fileEntries;
export let kbById = new Map(entries.map((e) => [e.id, e]));
const RELOAD_MS = 60_000;
let loadedAt = 0;
 
async function readDbEntries(): Promise<DbEntry[]> {
  if (!sql) return memDbEntries;
  const rows = await sql`SELECT id, topic, question, answer, handoff, always_human FROM kb_entries`;
  return rows as DbEntry[];
}
 
// Se cheamă înaintea fiecărei întrebări către Claude (în decide)
export async function refreshKnowledge(force = false): Promise<void> {
  if (!force && Date.now() - loadedAt < RELOAD_MS) return;
  let dbRows: DbEntry[];
  try {
    dbRows = await readDbEntries();
  } catch (err) {
    // Neon nu răspunde: rămânem cu ce aveam (botul nu se oprește noaptea din cauza asta)
    console.error("kb_entries: nu am putut citi din Neon:", err instanceof Error ? err.message : err);
    return;
  }
  const merged = new Map(fileEntries.map((e) => [e.id, e]));
  for (const row of dbRows) {
    try {
      checkEntry(row, "kb_entries");
      merged.set(row.id, toEntry(row)); // același ID ca în fișier → înlocuiește intrarea din fișier
    } catch (err) {
      // O intrare greșită din Neon se sare (cu mesaj în log), restul bazei merge mai departe
      console.error(err instanceof Error ? err.message : err);
    }
  }
  // Ordine fixă după număr (KB-01, KB-02, … KB-85): același text de prompt → cache-ul rămâne valabil
  entries = [...merged.values()].sort((a, b) => Number(a.id.slice(3)) - Number(b.id.slice(3)));
  kbById = new Map(entries.map((e) => [e.id, e]));
  loadedAt = Date.now();
}
 
// Doar pentru teste: intrările „din Neon” fără bază reală
export function setDbEntriesForTests(rows: DbEntry[]): void {
  memDbEntries = rows;
}
 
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
 

// ───────── 22.11, pasul 5: ✅ în Telegram → intrarea în kb_entries ─────────

export const NEW_ENTRY_HANDOFF = "Only in the general cases";
export const ALWAYS_HUMAN_HANDOFF = "Always — the team decided this topic always goes to a human (approved in Telegram)";

// Temele existente (din fișier + Neon), pentru Claude la propunerile noi
export function knownTopics(): string[] {
  return [...new Set(entries.map((e) => e.topic))].sort();
}

const idNumber = (id: string) => Number(id.slice(3));

// Următorul ID liber: după TOATE ID-urile din fișier (și cele neverificate) și din kb_entries
async function nextKbId(): Promise<string> {
  const used = [...raw.map((e) => e.id), ...(await readDbEntries()).map((e) => e.id)];
  const next = Math.max(0, ...used.map(idNumber)) + 1;
  return `KB-${String(next).padStart(2, "0")}`;
}

async function writeDbEntry(row: DbEntry, source: string, approvedBy: string, mode: "insert" | "upsert"): Promise<boolean> {
  checkEntry(row, "kb_entries (nouă)"); // aceleași reguli ca la pornire: o intrare greșită nu ajunge în bază
  if (!sql) {
    const i = memDbEntries.findIndex((e) => e.id === row.id);
    if (i >= 0 && mode === "insert") return false;
    if (i >= 0) memDbEntries[i] = row;
    else memDbEntries.push(row);
    return true;
  }
  if (mode === "insert") {
    const rows = await sql`
      INSERT INTO kb_entries (id, topic, question, answer, handoff, always_human, source, approved_by)
      VALUES (${row.id}, ${row.topic}, ${row.question}, ${row.answer}, ${row.handoff}, ${row.always_human}, ${source}, ${approvedBy})
      ON CONFLICT (id) DO NOTHING
      RETURNING id`;
    return rows.length > 0;
  }
  await sql`
    INSERT INTO kb_entries (id, topic, question, answer, handoff, always_human, source, approved_by)
    VALUES (${row.id}, ${row.topic}, ${row.question}, ${row.answer}, ${row.handoff}, ${row.always_human}, ${source}, ${approvedBy})
    ON CONFLICT (id) DO UPDATE SET
      answer = EXCLUDED.answer, source = EXCLUDED.source, approved_by = EXCLUDED.approved_by, updated_at = now()`;
  return true;
}

// Intrare nouă: ID-ul următor; dacă altcineva l-a luat chiar acum, încercăm următorul (de cel mult 3 ori)
export async function addKbEntry(
  e: { topic: string; question: string; answer: string; alwaysHuman: boolean },
  source: string,
  approvedBy: string,
): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const id = await nextKbId();
    const row: DbEntry = {
      id,
      topic: e.topic,
      question: e.question,
      answer: e.answer,
      handoff: e.alwaysHuman ? ALWAYS_HUMAN_HANDOFF : NEW_ENTRY_HANDOFF,
      always_human: e.alwaysHuman,
    };
    if (await writeDbEntry(row, source, approvedBy, "insert")) {
      await refreshKnowledge(true);
      return id;
    }
  }
  throw new Error("Nu am găsit un ID liber pentru intrarea nouă (încercați din nou)");
}

// Actualizare: se schimbă DOAR răspunsul; întrebarea, tema și regulile de siguranță rămân ale intrării de acum
export async function updateKbAnswer(id: string, answer: string, source: string, approvedBy: string): Promise<void> {
  await refreshKnowledge(true);
  const current = kbById.get(id);
  if (!current) throw new Error(`Intrarea ${id} nu mai există în bază`);
  await writeDbEntry(
    { id, topic: current.topic, question: current.question, answer, handoff: current.handoff, always_human: current.alwaysHuman },
    source,
    approvedBy,
    "upsert",
  );
  await refreshKnowledge(true);
}