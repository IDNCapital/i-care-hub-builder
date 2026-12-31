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

test("chaque lecture publique ne demande que des colonnes accordées", () => {
  const vues = [];
  for (const f of [...fichiers("src"), ...fichiers("scripts")]) {
    const code = lire(f);
    for (const m of code.matchAll(/\.from\(\s*["'`]praticiens["'`]\s*\)([\s\S]*?);/g)) {
      const appel = m[1];
      const demande = /\.select\(\s*(?:["'`]([^"'`]*)["'`]|(\w+))/.exec(appel);
      assert.ok(demande, `${f} : lecture sans liste de colonnes`);
      const liste = demande[1] ?? new RegExp(`const ${demande[2]}\\s*=\\s*["'\`]([^"'\`]+)`).exec(code)?.[1];
      assert.ok(liste, `${f} : liste ${demande[2]} introuvable`);
      const filtres = [...appel.matchAll(/\.(?:eq|neq|in|not|is|order|or|ilike|contains|overlaps)\(\s*["'`](\w+)/g)].map((x) => x[1]);
      vues.push([f, [...colonnes(liste), ...filtres]]);
    }
    for (const m of code.matchAll(/\/rest\/v1\/praticiens`([\s\S]*?);/g)) {
      const demande = /\?select=([\w,*]+)/.exec(m[1]);
      assert.ok(demande, `${f} : lecture sans liste de colonnes`);
      const filtres = [...m[1].matchAll(/&(\w+)=(?:eq|in|is)\./g)].map((x) => x[1]);
      const tri = /&order=(\w+)/.exec(m[1])?.[1];
      vues.push([f, [...colonnes(demande[1]), ...filtres, ...(tri ? [tri] : [])]]);
    }
  }
  assert.equal(vues.length, 5, `lectures trouvées : ${vues.map(([f]) => f).join(", ")}`);
  for (const [f, demandees] of vues) {
    for (const c of demandees) assert.ok(accordees.has(c), `${f} lit ${c}, non accordée`);
  }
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
        ('y', 'c', 'Benoit', 'Essai', 'p', 'brouillon', 'jeton-b', 'note-b');`);
    const note = "select notes_internes from public.praticiens";
    const apercu = "select slug, coalesce(notes_internes, 'vide'), preview_token from public.get_praticien_preview('benoit-essai', 'jeton-b')";
    const publique = `select ${[...accordees].join(", ")} from public.praticiens where statut_validation = 'validee' and actif order by nom`;
    // Avant : le défaut existe bien.
    const avant = () => {
      assert.equal(sous("anon", note).stdout.trim(), "note-a");
      assert.equal(sous("anon", apercu).stdout.trim(), "benoit-essai|note-b|jeton-b");
    };
    avant();
    const definition = () => ok("select md5(pg_get_functiondef('public.get_praticien_preview(text,text)'::regprocedure)), coalesce(obj_description('public.get_praticien_preview(text,text)'::regprocedure), '')");
    const origine = definition();
    for (let passage = 0; passage < 2; passage++) {
      ok(sql);
      for (const role of ["anon", "authenticated"]) {
        for (const c of ["notes_internes", "preview_token", "tags_extraction_log", "date_validation", "*"]) refuse(role, `select ${c} from public.praticiens`);
        refuse(role, "select slug from public.praticiens where notes_internes is not null");
        refuse(role, "select p from public.praticiens p");
        const lue = sous(role, publique);
        assert.equal(lue.status, 0, lue.stderr);
        assert.match(lue.stdout, /alice-essai/);
        assert.equal(sous(role, "select count(*) from public.praticiens where statut_validation = 'validee' and actif").stdout.trim(), "1");
        assert.equal(sous(role, apercu).stdout.trim(), "benoit-essai|vide|jeton-b");
        assert.equal(sous(role, "select count(*) from public.get_praticien_preview('benoit-essai', 'faux')").stdout.trim(), "0");
      }
      assert.equal(sous("service_role", `${note} order by 1`).stdout.trim(), "note-a\nnote-b");
      ok("alter table public.praticiens add column if not exists neuve text");
      refuse("anon", "select neuve from public.praticiens");
    }
    ok(lire(`supabase/rollback/${NOM}`));
    avant();
    assert.equal(definition(), origine);
  } finally {
    jouer("pg_ctl", ["-D", join(dossier, "d"), "-m", "immediate", "stop"]);
    rmSync(dossier, { recursive: true, force: true });
  }
});
