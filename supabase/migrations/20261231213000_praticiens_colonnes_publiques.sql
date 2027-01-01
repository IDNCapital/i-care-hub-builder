-- Lecture publique de praticiens limitée aux colonnes que le site affiche,
-- plus date_validation, lue par la synchronisation quotidienne du back-office.
-- Les politiques de lignes sont inchangées, service_role garde tous ses droits.
-- Une colonne ajoutée plus tard n'est pas publique tant qu'elle n'est pas nommée ici.
begin;
select set_config('lock_timeout', '3s', true);

revoke select on table public.praticiens from public, anon, authenticated;

grant select (
  id, slug, cabinet_slug, prenom, nom, profession,
  specialites, specialites_derivees,
  problematiques, problematiques_derivees, problematiques_manuelles,
  publics_derives, bio_courte, bio_longue, photo_url, lien_rdv, google_place_id,
  statut_validation, date_validation, actif, updated_at
) on table public.praticiens to anon, authenticated;

-- L'aperçu garde sa forme et ses lignes, mais ne remplit que les colonnes ci-dessus : ni note, ni jeton, ni journal
-- d'extraction. Une colonne ajoutée plus tard y reste vide tant qu'elle n'est pas nommée ici.
create or replace function public.get_praticien_preview(p_slug text, p_token text)
returns setof public.praticiens
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  source public.praticiens;
  fiche public.praticiens;
begin
  for source in
    select * from public.praticiens
    where slug = p_slug
      and preview_token = p_token
      and statut_validation in (
        'preview_envoyee','brouillon','validee','en_attente_infos'
      )
  loop
    fiche := null;
    fiche.id := source.id;
    fiche.slug := source.slug;
    fiche.cabinet_slug := source.cabinet_slug;
    fiche.prenom := source.prenom;
    fiche.nom := source.nom;
    fiche.profession := source.profession;
    fiche.specialites := source.specialites;
    fiche.specialites_derivees := source.specialites_derivees;
    fiche.problematiques := source.problematiques;
    fiche.problematiques_derivees := source.problematiques_derivees;
    fiche.problematiques_manuelles := source.problematiques_manuelles;
    fiche.publics_derives := source.publics_derives;
    fiche.bio_courte := source.bio_courte;
    fiche.bio_longue := source.bio_longue;
    fiche.photo_url := source.photo_url;
    fiche.lien_rdv := source.lien_rdv;
    fiche.google_place_id := source.google_place_id;
    fiche.statut_validation := source.statut_validation;
    fiche.date_validation := source.date_validation;
    fiche.actif := source.actif;
    fiche.updated_at := source.updated_at;
    return next fiche;
  end loop;
end;
$$;

comment on function public.get_praticien_preview(text, text) is 'lot:SITE-ICARE-FICHES-COLONNES-PUBLIQUES-3112';

do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_column_privilege(r, 'public.praticiens', 'notes_internes', 'select')
      or has_column_privilege(r, 'public.praticiens', 'preview_token', 'select')
      or not has_column_privilege(r, 'public.praticiens', 'slug', 'select') then
      raise exception 'Droits de lecture inattendus pour %', r;
    end if;
  end loop;
  if not has_table_privilege('service_role', 'public.praticiens', 'select') then
    raise exception 'service_role doit garder la lecture complète';
  end if;
end;
$$;

commit;
