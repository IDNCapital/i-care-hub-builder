/**
 * Test ciblé SITE-ICARE-BOUSCAT-GRILLE-0212 : la page Le Bouscat porte la grille
 * du 02/12/2026 (sept bureaux, charges comprises (100 €), livraison fin mars
 * 2027) et Toulouse garde « loyer hors charges ».
 *
 * Méthode : lecture du texte source réel de src/lib/cabinetsALouer.ts (le module
 * importe des images et des alias que Node seul ne résout pas), découpé par fiche.
 * Exécution : `node --experimental-strip-types tests/bouscat-grille-0212.test.mts`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RACINE = join(dirname(fileURLToPath(import.meta.url)), "..");
const lire = (f: string) => readFileSync(join(RACINE, f), "utf8");
const source = lire("src/lib/cabinetsALouer.ts");

const fiche = (debut: string, fin: string) => {
  const i = source.indexOf(`slug: "${debut}"`);
  const j = source.indexOf(`slug: "${fin}"`);
  assert.ok(i > 0 && j > i, `fiche ${debut} introuvable`);
  return source.slice(i, j);
};
const bouscat = fiche("le-bouscat", "toulouse-capitole");
const toulouse = fiche("toulouse-capitole", "floirac");

let echecs = 0;
function check(label: string, fn: () => void) {
  try {
    fn();
    console.log(`ok - ${label}`);
  } catch (e) {
    echecs += 1;
    console.log(`FAIL - ${label}: ${(e as Error).message}`);
  }
}

const lots = [...bouscat.matchAll(/libelle: "([^"]+)", surfaceM2: ([\d.]+), loyerMensuelEur: (\d+), statut: "libre"/g)].map(
  (m) => [m[1], Number(m[2]), Number(m[3])],
);

check("Le Bouscat : sept bureaux, grille du 02/12", () => {
  assert.deepStrictEqual(lots, [
    ["Bureau 1", 15.7, 850],
    ["Bureau 2", 14.4, 800],
    ["Bureau 5", 15.5, 850],
    ["Bureau 6", 13.2, 750],
    ["Bureau 8", 11.8, 700],
    ["Bureau 9", 11.9, 700],
    ["Bureau 10", 19.2, 900],
  ]);
});
check("Le Bouscat : Bureaux 3, 4 et 7 absents des lots", () => {
  for (const n of ["Bureau 3", "Bureau 4", "Bureau 7"]) assert.ok(!lots.some((l) => l[0] === n), n);
});
check("Le Bouscat : 100 € de charges, aucune mention hors charges, livraison fin mars 2027", () => {
  assert.match(source, /MENTION_BOUSCAT_CHARGES_COMPRISES = "charges comprises \(100 €\), non assujetti à la TVA"/);
  assert.match(bouscat, /mentionLoyer: MENTION_BOUSCAT_CHARGES_COMPRISES/);
  assert.ok(!/hors charges/.test(bouscat));
  assert.match(bouscat, /Sept bureaux libres\. Livraison de l'ensemble fin mars 2027\./);
  assert.match(bouscat, /disponibiliteLots: "Livraison fin mars 2027"/);
});
check("Le Bouscat : description et titres à jour (7 bureaux, 11,8 à 19,2 m², 700 à 900 €)", () => {
  assert.match(bouscat, /Sept bureaux de praticien à louer[^"]*11,8 à 19,2 m², de 700 à 900 € par mois charges comprises \(100 €\), livraison fin mars 2027/);
  assert.match(bouscat, /seoTitle: "[^"]*11,8 à 19,2 m², de 700 à 900 €/);
  assert.match(bouscat, /titreAnnonce: "[^"]*11,8 à 19,2 m², livraison fin mars 2027"/);
  assert.ok(!/910|19,8|10,4|Neuf/.test(bouscat));
});
check("Le Bouscat : ni étage ni nom de bénéficiaire", () => {
  assert.ok(!/étage|etage|rez de chauss/i.test(bouscat));
  assert.ok(!/Bureau [47] réservé|praticien [AB]/.test(bouscat));
});
check("Toulouse garde « hors charges », sans mention propre", () => {
  assert.match(source, /MENTION_TEMPS_PLEIN = "loyer hors charges, non assujetti à la TVA"/);
  assert.match(toulouse, /par mois hors charges/);
  assert.ok(!/mentionLoyer/.test(toulouse));
});
check("Page, carte et accueil lisent la mention par site", () => {
  for (const f of ["src/pages/CabinetALouer.tsx", "src/components/accueil/DisponibilitesVisite.tsx"]) {
    const t = lire(f);
    assert.ok(t.includes("mentionLoyerCabinet"), f);
    assert.ok(!/\{MENTION_TEMPS_PLEIN\}/.test(t), f);
  }
});
check("Aucun tiret cadratin ni demi cadratin dans les fichiers du lot", () => {
  for (const f of ["src/lib/cabinetsALouer.ts", "src/pages/CabinetALouer.tsx", "src/components/accueil/DisponibilitesVisite.tsx", "tests/bouscat-grille-0212.test.mts"]) {
    assert.ok(!new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`).test(lire(f)), f);
  }
});

if (echecs) process.exit(1);
