-- Retour arrière de 20261231213000_praticiens_colonnes_publiques.sql.
-- Rend la lecture de toutes les colonnes : aucune fiche portant une note ne doit être validée ensuite.
begin;
select set_config('lock_timeout', '3s', true);

revoke select on table public.praticiens from anon, authenticated;
grant select on table public.praticiens to anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_praticien_preview(
  p_slug text,
  p_token text
)
RETURNS SETOF public.praticiens
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
    SELECT * FROM public.praticiens
    WHERE slug = p_slug
      AND preview_token = p_token
      AND statut_validation IN (
        'preview_envoyee','brouillon','validee','en_attente_infos'
      );
END;
$$;

comment on function public.get_praticien_preview(text, text) is null;

commit;
