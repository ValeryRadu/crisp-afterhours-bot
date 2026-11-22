-- 1. CHATURI: starea fiecărei conversații din Crisp
CREATE TABLE IF NOT EXISTS chats (
  session_id          TEXT PRIMARY KEY,           -- ID-ul conversației din Crisp
  website_id          TEXT,
  human_took_over     BOOLEAN NOT NULL DEFAULT FALSE,  -- operatorul a preluat chatul
  human_took_over_at  TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. JURNAL: tot ce face botul
CREATE TABLE IF NOT EXISTS events_log (
  id          BIGSERIAL PRIMARY KEY,
  session_id  TEXT,
  event_type  TEXT NOT NULL,      -- ex: customer_message, reply, handoff, error
  message     TEXT,
  confidence  REAL,               -- încrederea agentului (0–1)
  cost_usd    NUMERIC(10, 6),     -- costul apelului la Claude (doar la reply/handoff)
  payload     JSONB,              -- detalii suplimentare
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_events_session ON events_log (session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_events_created ON events_log (created_at); -- suma bugetului pe lună, alertele

-- 3. FINGERPRINT-URI: amprentele mesajelor trimise de bot
CREATE TABLE IF NOT EXISTS own_message_fingerprints (
  id           BIGSERIAL PRIMARY KEY,
  session_id   TEXT NOT NULL,
  fingerprint  TEXT NOT NULL,     -- hash-ul textului trimis
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, fingerprint)
);

-- 4. DRAFTURI: răspunsuri care așteaptă aprobare în Telegram
CREATE TABLE IF NOT EXISTS drafts (
  id                   BIGSERIAL PRIMARY KEY,
  session_id           TEXT NOT NULL,
  customer_message     TEXT,
  draft_text           TEXT NOT NULL,
  confidence           REAL,
  cost_usd    NUMERIC(10, 6),     -- costul apelului la Claude (doar la reply/handoff)
  status               TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'sent', 'rejected', 'expired')),
  telegram_message_id  BIGINT,
  decided_by           TEXT,        -- cine a apăsat butonul
  decided_at           TIMESTAMPTZ,
  -- 13.11.2026: decizia întreagă a botului, pentru butonul „Trimite” din Telegram
  ALTER TABLE drafts ADD COLUMN IF NOT EXISTS decision JSONB;
  corrected_text       TEXT,        -- butonul „Corectează”: textul scris de om
  corrected_by         TEXT,        -- cine a scris corectura
  correction_message_id BIGINT,     -- mesajul din Telegram cu corectura de confirmat
  reoffered_from       BIGINT,      -- reoferirea întrebării respinse din draftul #N (o singură dată)
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_drafts_status ON drafts (status, created_at);


-- MODIFICĂRI pentru o bază deja creată (se rulează o singură dată în Neon → SQL Editor)
-- 12.11.2026: costul fiecărui apel, pentru limita de buget
ALTER TABLE events_log ADD COLUMN IF NOT EXISTS cost_usd NUMERIC(10, 6);
-- 16.11.2026: index pe dată, pentru suma bugetului pe lună (riscul E)
CREATE INDEX IF NOT EXISTS idx_events_created ON events_log (created_at);

-- 18.11.2026: întrebarea respinsă reoferită separat (varianta 2), o singură dată
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS reoffered_from BIGINT;

-- 20.11.2026: butonul „Corectează” din Telegram (status nou 'edited' + textul corectat)
ALTER TABLE drafts DROP CONSTRAINT IF EXISTS drafts_status_check;
ALTER TABLE drafts ADD CONSTRAINT drafts_status_check CHECK (status IN ('pending', 'sent', 'rejected', 'expired', 'edited'));
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS corrected_text TEXT;
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS corrected_by TEXT;
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS correction_message_id BIGINT;



-- 22.11.2026: intrările bazei de cunoștințe aprobate din Telegram (noi sau actualizate).
-- Botul folosește fișierul knowledge_base_en.json + acest tabel; la același ID câștigă tabelul.
CREATE TABLE IF NOT EXISTS kb_entries (
  id           TEXT PRIMARY KEY CHECK (id ~ '^KB-[0-9]{2,}$'),
  topic        TEXT NOT NULL,
  question     TEXT NOT NULL,
  answer       TEXT NOT NULL,
  handoff      TEXT NOT NULL,
  always_human BOOLEAN NOT NULL,
  source       TEXT,                 -- de unde vine (ex. „propunerea #12, corectura din draftul #40”)
  approved_by  TEXT,                 -- cine a apăsat ✅
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);