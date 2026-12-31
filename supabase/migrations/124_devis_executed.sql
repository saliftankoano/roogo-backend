-- 124: Devis (quotes) made by the team for property papers, 3D tours, rent
-- management and any other paid job.
--
-- NOT EXECUTED. Salif runs it. Depends on users (001) and on the private
-- storage bucket ventes-3d (119), reused for the PDFs shared on WhatsApp.
-- Safe to run twice.
--
-- One row per quote. Roogo's fee lines (lines) and the official fees
-- (official) are two separate lists, because official fees are billed on top
-- and collected in full before Roogo pays an office. Amounts are whole FCFA.
-- The PDF is rebuilt from the row on demand; a quote that has been sent is no
-- longer edited, it is copied into a new one (enforced in lib/devis/server.ts).
--
-- Access follows 089, 111 and 119: RLS on, no policies, anon and
-- authenticated revoked, service role only through /api/admin/devis, which
-- checks the staff level.

BEGIN;

CREATE TABLE IF NOT EXISTS public.devis (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference TEXT NOT NULL UNIQUE CHECK (reference ~ '^[0-9]{3,}-[0-9]{2}-[0-9]{4}-DG-RGO$'),
  client_name TEXT NOT NULL CHECK (char_length(btrim(client_name)) BETWEEN 1 AND 160),
  client_phone TEXT CHECK (client_phone IS NULL OR char_length(client_phone) <= 40),
  client_email TEXT CHECK (client_email IS NULL OR char_length(client_email) <= 160),
  client_address TEXT CHECK (client_address IS NULL OR char_length(client_address) <= 200),
  subject TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 200),
  issued_on DATE NOT NULL,
  valid_until DATE NOT NULL,
  lines JSONB NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 30),
  official JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(official) = 'array' AND jsonb_array_length(official) <= 30),
  vat BOOLEAN NOT NULL DEFAULT FALSE,
  deposit_percent INTEGER NOT NULL DEFAULT 50 CHECK (deposit_percent BETWEEN 0 AND 100),
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 1000),
  signatory_name TEXT NOT NULL CHECK (char_length(signatory_name) BETWEEN 1 AND 120),
  signatory_role TEXT NOT NULL CHECK (char_length(signatory_role) BETWEEN 1 AND 80),
  status TEXT NOT NULL DEFAULT 'brouillon' CHECK (status IN ('brouillon', 'envoye', 'accepte', 'refuse')),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (valid_until >= issued_on)
);

CREATE INDEX IF NOT EXISTS devis_created_at_idx ON public.devis (created_at DESC);

ALTER TABLE public.devis ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.devis FROM anon, authenticated;

COMMIT;
