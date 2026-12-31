-- Content Studio: « Refuser » a proposed post (Salif, 2026-12-30).
--
-- NOT EXECUTED. Salif runs it. Depends on studio_publications (085, 087, applied).
--
--   * status accepts 'refuse': the founder turned the post down. It will not go
--     out, holds no slot, and is not a correction to make (that is « Renvoyer »,
--     'a_faire' + returned_at).
--   * who refused and why reuse returned_by and review_comment (087); the
--     reason is optional and returned_at stays NULL.
--
-- No column added, no data written. Safe to run again. Until it is run, the
-- rest of the Studio works as before and « Refuser » says it is not installed.

BEGIN;

ALTER TABLE public.studio_publications
  DROP CONSTRAINT IF EXISTS studio_publications_status_check;
ALTER TABLE public.studio_publications
  ADD CONSTRAINT studio_publications_status_check
  CHECK (status IN ('a_faire', 'a_valider', 'valide', 'publie', 'echec', 'refuse'));

COMMIT;
