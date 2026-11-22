crisp-afterhours-bot

Agentul AI al LoadHunter care răspunde clienților în chatul Crisp în afara orelor de lucru ale suportului. Răspunde doar din baza de cunoștințe; ce e nesigur, ține de bani sau de securitate merge la un om.

Ce face
Clientul scrie în Crisp → Crisp trimite o notificare la api/crisp-webhook.
Verificările (src/crisp/gate.ts): e în afara programului? nu e nimeni din suport online? n-a răspuns deja un om? bugetul nu e depășit?
Claude (src/agent.ts) alege între „răspund din bază” și „transfer la om”. Codul verifică decizia (încredere, ID-uri din bază, intrări „mereu la om”, lungime).
Acum (mod draft): răspunsul nu pleacă singur. Ajunge în grupul Telegram „Aprobări” cu ✅ Trimite / ✏️ Corectează / 🚫 Nu răspunde.
În fiecare dimineață (api/kb-review, Vercel Cron 07:00 UTC): Claude citește ce a răspuns suportul și propune întrebări noi pentru bază → în „Aprobări” cu ✅ Aprobă / ✅ Mereu la om / 🚫 Respinge → la ✅ intrarea intră în bază (kb_entries) și botul o folosește.

Totul se scrie în jurnal (events_log în Neon). Datele personale (emailuri, telefoane, carduri) se maschează în jurnal.

Tehnologii

Node + TypeScript pe Vercel, Postgres pe Neon, Claude API (claude-sonnet-5-5, tool use), Crisp API, Telegram Bot API.

Unde e ce
Ce	Unde
Adresele (Vercel Functions)	api/crisp-webhook.ts, api/telegram-webhook.ts, api/kb-review.ts, api/health.ts
Setările	src/config.ts (lista completă cu explicații: .env.example)
Baza de cunoștințe	src/knowledge/knowledge_base_en.json + tabelul kb_entries (intrările aprobate în Telegram)
Instrucțiunile pentru Claude	src/prompt/instructions.md (botul), src/prompt/kb-review.md (propunerile zilnice)
Tabelele Neon	src/db/schema.sql
Crisp	src/crisp/
Telegram	src/telegram.ts, src/approvals.ts
Propunerile pentru bază	src/kb/
Pornire locală
powershell
npm install
copy .env.example .env    # apoi completează .env (cheile NU urcă pe GitHub)
npm test                  # toate testele, fără chei și fără costuri

Testele folosesc un Claude, un Crisp și un Telegram falși și nu scriu în Neon (scripts/test-env.ts). De aceea nu prind erorile API-ului real: după orice schimbare la instrumentele lui Claude (src/tools.ts) se face și un test real pe Preview.

Comenzi utile:

Comandă	Ce face
npm test	toate testele (typecheck + try:*)
npm run typecheck	verifică tipurile TypeScript
npm run show:prompt	afișează promptul întreg al botului
npm run check:crisp, check:telegram, check:alert	verifică legătura reală cu Crisp / Telegram (cer cheile din .env)
npm run set:telegram-webhook	leagă botul Telegram de adresa Vercel (după orice schimbare de adresă)
Pe Vercel
Setările se pun în Settings → Environment Variables (aceleași nume ca în .env.example), pentru Preview și/sau Production.
Cron-ul (vercel.json → crons) rulează doar pe Production (ramura main).
Orice fișier nou din api/ se adaugă în vercel.json → functions.
După schimbarea adresei: Crisp → Web Hooks (.../api/crisp-webhook?key=...) și npm run set:telegram-webhook.
Siguranță
Stop de urgență: BOT_ENABLED=false → botul nu trimite nimic clienților.
Botul are doar două acțiuni: răspunde sau predă unui om. Nu poate schimba abonamente, da reduceri sau returna bani.
Nimic nu intră în baza de cunoștințe fără ✅ de la un om.
Cheile nu se scriu niciodată în cod, în chat sau în capturi.