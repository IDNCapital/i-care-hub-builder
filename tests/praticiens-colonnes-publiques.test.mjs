// Colonnes de praticiens lisibles sans connexion : ce que le site demande, et ce que la base refuse.
// La seconde partie joue les migrations sur un PostgreSQL jetable, sans port réseau.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const racine = fileURLToPath(new URL("..", import.meta.url));
const lire = (chemin) => readFileSync(join(racine, chemin), "utf8");
const migrations = join(racine, "supabase/migrations");
const NOM = "20261231213000_praticiens_colonnes_publiques.sql";
const sql = lire(`supabase/migrations/${NOM}`);
const colonnes = (texte) => texte.split(",").map((c) => c.trim()).filter(Boolean);
const accordees = new Set(colonnes(/grant select \(([^)]+)\)/.exec(sql)[1]));

const fichiers = (dossier) => readdirSync(join(racine, dossier), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? fichiers(`${dossier}/${e.name}`) : /\.(tsx?|mjs|js)$/.test(e.name) ? [`${dossier}/${e.name}`] : []);

// Lecteur hors de ce dépôt : la synchronisation quotidienne du back-office, avec la clé publique.
const SYNCHRONISATION = [
  "id", "slug", "prenom", "nom", "profession", "cabinet_slug", "specialites", "problematiques", "photo_url", "lien_rdv",
  "bio_courte", "bio_longue", "google_place_id", "statut_validation", "actif", "date_validation",
];

// Rend les colonnes demandées par chaque lecture, ou lève si une lecture n'est pas comprise.
function lectures(f, code) {
  const vues = [];
  for (const m of code.matchAll(/\.from\(\s*["'`]praticiens["'`]\s*\)([\s\S]*?);/g)) {
    const demande = /\.select\(\s*(?:["'`]([^"'`]*)["'`]|(\w+))/.exec(m[1]);
    assert.ok(demande, `${f} : lecture sans liste de colonnes`);
    const liste = demande[1] ?? new RegExp(`const ${demande[2]}\\s*=\\s*["'\`]([^"'\`]+)`).exec(code)?.[1];
    assert.ok(liste, `${f} : liste ${demande[2]} introuvable`);
    assert.doesNotMatch(m[1], /\.match\(/, `${f} : filtre à relire`);
    const filtres = [...m[1].matchAll(/\.(?!select\b)(\w+)\(\s*["'`]([^"'`]+)["'`]/g)]
      .flatMap(([, nom, arg]) => nom === "or" ? [...arg.matchAll(/(?:^|[,(])(\w+)\./g)].map((x) => x[1]) : [arg]);
    vues.push([...colonnes(liste), ...filtres]);
  }
  for (const m of code.matchAll(/\/rest\/v1\/praticiens`([\s\S]*?);/g)) {
    const demande = /\?select=([^&`]+)/.exec(m[1]);
    assert.ok(demande, `${f} : lecture sans liste de colonnes`);
    const filtres = [...m[1].matchAll(/&(\w+)=([^&`]+)/g)]
      .flatMap(([, nom, valeur]) => nom === "order" ? valeur.split(",").map((c) => c.split(".")[0]) : nom === "limit" || nom === "offset" ? [] : [nom]);
    vues.push([...colonnes(demande[1]), ...filtres]);
  }
  // Toute autre forme (table passée par variable, conversion de type, jointure) doit être relue à la main.
  const mentions = code.match(/["'`]praticiens["'`]|\/rest\/v1\/praticiens|\.select\(\s*["'`][^"'`]*\bpraticiens\b/g) ?? [];
  assert.equal(mentions.length, vues.length, `${f} : lecture de praticiens non comprise`);
  return vues;
}
const refusees = (vues) => vues.flat().filter((c) => !accordees.has(c));

test("chaque lecture publique ne demande que des colonnes accordées", () => {
  const trouvees = [];
  for (const f of [...fichiers("src"), ...fichiers("scripts")].filter((f) => !f.endsWith("integrations/supabase/types.ts"))) {
    for (const vue of lectures(f, lire(f))) {
      trouvees.push(f);
      assert.deepEqual(refusees([vue]), [], f);
    }
  }
  assert.equal(trouvees.length, 5, trouvees.join(", "));
  assert.deepEqual(refusees([SYNCHRONISATION]), []);
});

test("une lecture non accordée ou non comprise est vue", () => {
  const src = (suite) => `supabase.from("praticiens").select("slug")${suite};`;
  for (const suite of ['.filter("notes_internes", "is", null)', '.gt("date_envoi_preview", 1)', '.or("slug.eq.a,preview_token.eq.b")', '.order("nom").order("genre")'])
    assert.equal(refusees(lectures("x", src(suite))).length, 1, suite);
  assert.equal(refusees(lectures("x", "`${b}/rest/v1/praticiens` + `?select=slug` + `&genre=gt.a&order=nom.asc,notes_internes.desc`;")).length, 2);
  for (const code of [src(".match({ genre: 1 })"), 'supabase.from("praticiens" as never).select("*");', 'const t = "praticiens";', 'supabase.from("projets").select("slug, praticiens(notes_internes)");', 'supabase.from("projets").select("slug, praticiens(n:notes_internes, projets(slug))");'])
    assert.throws(() => lectures("x", code), code);
  assert.deepEqual(lectures("x", "const t = \"Les praticiens (ou leurs remplaçants)\";"), []);
});

const base = "/usr/lib/postgresql";
const bin = existsSync(base)
  ? readdirSync(base).sort((a, b) => Number(b) - Number(a)).map((v) => join(base, v, "bin")).find((d) => existsSync(join(d, "initdb")))
  : undefined;
const motif = !bin ? "PostgreSQL absent" : process.getuid?.() === 0 ? "initdb refuse root" : false;

test("la base refuse la note et le jeton, avant et après", { skip: process.env.CI ? false : motif }, () => {
  assert.ok(!motif, String(motif));
  const dossier = mkdtempSync(join(tmpdir(), "pg-"));
  const jouer = (programme, args, input) => spawnSync(join(bin, programme), args, { input, encoding: "utf8" });
  const psql = (texte) => jouer("psql", ["-h", dossier, "-U", "postgres", "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1"], texte);
  const ok = (texte) => {
    const r = psql(texte);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const sous = (role, texte) => psql(`set role ${role};\n${texte}`);
  const refuse = (role, texte) => {
    const r = sous(role, texte);
    assert.notEqual(r.status, 0, `${role} a pu lire : ${texte}`);
    assert.match(r.stderr, /permission denied for table praticiens/);
  };
  const init = jouer("initdb", ["-D", join(dossier, "d"), "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale=C"]);
  assert.equal(init.status, 0, init.stderr);
  const depart = spawnSync(join(bin, "pg_ctl"), ["-D", join(dossier, "d"), "-w", "-l", join(dossier, "journal"), "-o", `-c listen_addresses='' -k ${dossier}`, "start"], { stdio: "ignore" });
  try {
    assert.equal(depart.status, 0);
    const migration = (debut) => readFileSync(join(migrations, readdirSync(migrations).find((f) => f.startsWith(debut))), "utf8");
    ok(`create role anon; create role authenticated; create role service_role bypassrls;
      create function public.update_updated_at_column() returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end $$;`);
    ok(migration("20260429124400"));
    ok(migration("20260514195313"));
    ok(migration("20260515081035"));
    ok(`alter table public.praticiens add column problematiques_manuelles text[] not null default '{}';
      grant select on public.praticiens to anon, authenticated; grant all on public.praticiens to service_role;
      insert into public.praticiens (slug, cabinet_slug, prenom, nom, profession, statut_validation, preview_token, notes_internes) values
        ('x', 'c', 'Alice', 'Essai', 'p', 'validee', 'jeton-a', 'note-a'),
        ('y', 'c', 'Benoit', 'Essai', 'p', 'brouillon', 'jeton-b', 'note-b');
      -- Toutes les colonnes remplies : une valeur de trop dans l'aperçu se voit.
      update public.praticiens set genre = 'X', bio_courte = 'bc', bio_courte_en = 'bce', bio_longue = 'bl', bio_longue_en = 'ble',
        photo_url = 'ph', lien_rdv = 'rdv', google_place_id = 'pl', google_kgmid = 'kg', google_cid = 'cid', date_envoi_preview = now(),
        date_validation = now(), tags_extracted_at = now(), tags_bio_hash = 'h', tags_extraction_log = '["journal"]' where nom = 'Essai';`);
    const note = "select notes_internes from public.praticiens";
    const apercu = "select slug, coalesce(notes_internes, 'vide'), coalesce(preview_token, 'vide') from public.get_praticien_preview('benoit-essai', 'jeton-b')";
    // Colonnes que l'aperçu remplit, et fiche complète en base pour comparer les valeurs.
    const remplies = "select string_agg(key, ',' order by key) from public.get_praticien_preview('benoit-essai', 'jeton-b') p, jsonb_each(to_jsonb(p)) where value <> 'null'";
    const valeurs = (source) => `select jsonb_object_agg(key, value order by key) from ${source} p, jsonb_each(to_jsonb(p)) where key in (${[...accordees].map((c) => `'${c}'`).join(", ")})`;
    const publique = `select ${[...accordees].join(", ")} from public.praticiens where statut_validation = 'validee' and actif order by nom`;
    // Avant : le défaut existe bien.
    const avant = () => {
      assert.equal(sous("anon", note).stdout.trim(), "note-a");
      assert.equal(sous("anon", apercu).stdout.trim(), "benoit-essai|note-b|jeton-b");
      assert.match(sous("anon", remplies).stdout, /tags_extraction_log/);
    };
    avant();
    const definition = () => ok("select md5(pg_get_functiondef('public.get_praticien_preview(text,text)'::regprocedure)), coalesce(obj_description('public.get_praticien_preview(text,text)'::regprocedure), '')");
    const origine = definition();
    for (let passage = 0; passage < 2; passage++) {
      ok(sql);
      for (const role of ["anon", "authenticated"]) {
        for (const c of ["notes_internes", "preview_token", "tags_extraction_log", "date_envoi_preview", "*"]) refuse(role, `select ${c} from public.praticiens`);
        refuse(role, "select slug from public.praticiens where notes_internes is not null");
        refuse(role, "select p from public.praticiens p");
        const lue = sous(role, publique);
        assert.equal(lue.status, 0, lue.stderr);
        assert.match(lue.stdout, /alice-essai/);
        const synchro = sous(role, `select ${SYNCHRONISATION.join(", ")} from public.praticiens where statut_validation = 'validee' and actif order by id`);
        assert.equal(synchro.status, 0, synchro.stderr);
        assert.equal(sous(role, "select count(*) from public.praticiens where statut_validation = 'validee' and actif").stdout.trim(), "1");
        assert.equal(sous(role, apercu).stdout.trim(), "benoit-essai|vide|vide");
        assert.equal(sous(role, remplies).stdout.trim(), [...accordees].sort().join(","));
        assert.equal(sous(role, valeurs("public.get_praticien_preview('benoit-essai', 'jeton-b')")).stdout.trim(), ok(valeurs("(select * from public.praticiens where slug = 'benoit-essai')")));
        assert.equal(sous(role, "select count(*) from public.get_praticien_preview('benoit-essai', 'faux')").stdout.trim(), "0");
      }
      assert.equal(sous("service_role", `${note} order by 1`).stdout.trim(), "note-a\nnote-b");
      ok("alter table public.praticiens add column if not exists neuve text; update public.praticiens set neuve = 'secret'");
      for (const role of ["anon", "authenticated"]) {
        refuse(role, "select neuve from public.praticiens");
        assert.equal(sous(role, remplies).stdout.trim(), [...accordees].sort().join(","));
      }
    }
    ok(lire(`supabase/rollback/${NOM}`));
    avant();
    assert.equal(definition(), origine);
  } finally {
    jouer("pg_ctl", ["-D", join(dossier, "d"), "-m", "immediate", "stop"]);
    rmSync(dossier, { recursive: true, force: true });
  }
});
