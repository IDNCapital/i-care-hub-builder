// src/lib/taxonomy.ts
// SOURCE DE VÉRITÉ UNIQUE pour la taxonomie de l'Espace Patients I-CA.RE.
// Toute modification ici impacte le filtre /patients ET l'extraction LLM.
// Le miroir Edge Function est dans supabase/functions/_shared/taxonomy.ts :
// quand vous modifiez ce fichier, propagez la même modification dans le miroir
// ET incrémentez TAXONOMY_VERSION dans les deux fichiers.

import { norm } from "./norm.js";

export const TAXONOMY_VERSION = "0quater-2026-12-31.2";

/**
 * Normalisation utilitaire : minuscules + retrait des diacritiques.
 * Utilisée pour comparer libellés utilisateur ↔ termes de la taxonomie.
 *
 * Ré-export NU du corps unique de ./norm.js, que scripts/publishedRoutes.mjs
 * importe tel quel : ni enveloppe, ni valeur par défaut, ni `?? ""`. Le contrat
 * reste STRICT, exactement celui que ce fichier portait déjà, et les gardes se
 * posent aux appels ci-dessous.
 */
export { norm };

/**
 * Libellés d'affichage des cabinets I-CA.RE (slug → nom court).
 */
export const CABINETS_LABEL: Record<string, string> = {
  "i-ca-re-nansouty": "Nansouty",
  "i-ca-re-pey-berland": "Pey-Berland",
  "i-ca-re-jardin-public": "Jardin Public",
  "i-ca-re-chartrons": "Chartrons",
  "i-ca-re-le-bouscat": "Le Bouscat",
  "i-ca-re-toulouse-capitole": "Toulouse Capitole",
};

export const SPECIALITY_GROUPS: Record<string, string[]> = {
  "Soin psychique": [
    "Psychologie clinique",
    "Psychologie du travail",
    "Psychothérapie humaniste",
    "Psychothérapie intégrative",
    "Thérapie EMDR",
    "Thérapie brève",
    "Thérapie cognitivo-comportementale (TCC)",
    "TBSI",
    "Sophrologie",
    "Sophrothérapie",
    "Gestalt-thérapie",
    "Thérapie de couple",
    "Thérapie familiale",
    "Art-thérapie",
    "Hypnothérapie",
    "EFT",
    "Psychotraumatologie",
  ],
  "Soin du corps": [
    "Massage bien-être",
    "Kobido",
    "Réflexologie plantaire",
    "Shiatsu",
    "Breathwork",
    "Fasciathérapie",
    "Fasciathérapie biodynamique",
    "Kinésiologie",
    "Yoga",
    "Diététique et nutrition",
  ],
  "Pratiques énergétiques": [
    "Reiki",
    "Rebirthing",
  ],
  "Périnatalité & parentalité": [
    "Sage-femme",
    "Accompagnement périnatal",
    "Yoga prénatal",
    "Préparation à la naissance",
  ],
};

export const PROBLEMATIQUE_GROUPS: Record<string, string[]> = {
  "Stress et anxiété": [
    "anxiété",
    "anxiété de performance",
    "crises d'angoisse",
    "stress",
    "gestion des émotions",
    "surcharge mentale",
    "prise de parole en public",
    "charge mentale",
    "phobies",
  ],
  "Travail": [
    "burn-out",
    "souffrance au travail",
    "transition professionnelle",
    "orientation professionnelle",
  ],
  "Vie et transitions": [
    "transitions de vie",
    "périodes de doute",
    "blocages personnels",
    "deuil",
    "dépression",
    "perte de sens",
    "situation de crise",
    "solitude",
    "souffrance psychique",
  ],
  "Estime et confiance": [
    "estime de soi",
    "peur de l'échec",
    "manque de confiance",
    "développement personnel",
    "hypersensibilité",
  ],
  "Relations": [
    "difficultés relationnelles",
    "difficultés de couple",
    "difficultés familiales",
    "parentalité",
    "schémas répétitifs",
    "séparation",
  ],
  "Corps et bien-être": [
    "douleur chronique",
    "gestion de la douleur",
    "relation au corps",
    "troubles du comportement alimentaire",
    "traumatismes",
    "troubles du sommeil",
    "arrêt du tabac",
    "addictions",
    "alimentation émotionnelle",
    "détente et relaxation",
    "fatigue",
    "gestion du poids",
    "mal de dos",
    "ménopause",
    "tensions corporelles",
  ],
  "Scolarité": [
    "stress scolaire",
    "difficultés de concentration",
    "phobie scolaire",
    "pression scolaire",
  ],
  "Périnatalité": [
    "grossesse",
    "post-partum",
    "allaitement",
    "dépression post-partum",
    "sommeil du nourrisson",
    "diversification alimentaire",
    "gestion des émotions de l'enfant",
    "périnatalité",
  ],
};

export const PUBLIC_CIBLE_GROUPS: Record<string, string[]> = {
  "Enfants": ["enfants"],
  "Adolescents": ["adolescents"],
  "Couples": ["couples"],
  "Familles": ["familles"],
  "Femmes enceintes": ["femmes enceintes"],
  "Jeunes parents": ["jeunes parents"],
  "Parents de jeunes enfants": ["parents de jeunes enfants"],
  "Sportifs": ["sportifs"],
};

// Termes implicites, silencieusement absorbés par l'extraction.
// Ne sont ni filtrés-in dans le résultat final, ni capturés comme candidats.
// "adultes" est le public par défaut, jamais explicité dans la taxonomie.
export const IMPLICIT_TERMS: Record<"specialites" | "problematiques" | "publics_cibles", string[]> = {
  publics_cibles: ["adultes"],
  specialites: [],
  problematiques: [],
};

// Dictionnaire de synonymes : variantes courantes → terme canonique de la taxonomie.
// Clés en minuscules sans accent ; matching après normalisation.
export const SYNONYM_MAP: Record<string, string> = {
  // Spécialités
  "thérapie brève self inductive": "TBSI",
  "tbsi": "TBSI",
  "thérapie brève systémique": "Thérapie brève",
  "emdr": "Thérapie EMDR",
  "psychothérapie": "Psychothérapie intégrative",
  "art therapie": "Art-thérapie",
  "art-therapie": "Art-thérapie",
  "mediation artistique": "Art-thérapie",
  "therapie de couple": "Thérapie de couple",
  "therapie familiale": "Thérapie familiale",
  "hypnose": "Hypnothérapie",
  "hypnose ericksonienne": "Hypnothérapie",
  "tcc": "Thérapie cognitivo-comportementale (TCC)",
  "thérapie cognitivo-comportementale": "Thérapie cognitivo-comportementale (TCC)",
  "fasciatherapie": "Fasciathérapie",
  "fasciatherapie biodynamique": "Fasciathérapie biodynamique",
  "fascia biodynamique": "Fasciathérapie biodynamique",
  "preparation a la naissance": "Préparation à la naissance",
  "yoga prenatal": "Yoga prénatal",
  "accompagnement perinatal": "Accompagnement périnatal",
  "sage femme": "Sage-femme",
  "kinesiologue": "Kinésiologie",
  "dietetique": "Diététique et nutrition",
  "dieteticienne": "Diététique et nutrition",
  "dieteticien": "Diététique et nutrition",
  "dieteticienne nutritionniste": "Diététique et nutrition",
  "dieteticien nutritionniste": "Diététique et nutrition",
  "dieteticienne-nutritionniste": "Diététique et nutrition",
  "dieteticien-nutritionniste": "Diététique et nutrition",

  // Problématiques
  "troubles de l'attention": "difficultés de concentration",
  "concentration": "difficultés de concentration",
  "manque de confiance en soi": "manque de confiance",
  "faible estime": "estime de soi",
  "perte de confiance": "manque de confiance",
  "épuisement professionnel": "burn-out",
  "burn-out professionnel": "burn-out",
  "burnout": "burn-out",
  "fatigue chronique au travail": "burn-out",
  "stress de performance": "anxiété de performance",
  "pression de performance": "anxiété de performance",
  "psychotraumatisme": "traumatismes",
  "trauma": "traumatismes",
  "tca": "troubles du comportement alimentaire",
  "troubles alimentaires": "troubles du comportement alimentaire",
  "troubles des conduites alimentaires": "troubles du comportement alimentaire",
  "insomnie": "troubles du sommeil",
  "troubles du couple": "difficultés de couple",
  "conflit familial": "difficultés familiales",
  "orientation": "orientation professionnelle",
  "douleur": "gestion de la douleur",
  "prise de parole": "prise de parole en public",
  "tabac": "arrêt du tabac",
  "sevrage tabagique": "arrêt du tabac",
  "post partum": "post-partum",
  "depression post-partum": "dépression post-partum",
  "depression post partum": "dépression post-partum",
  "dépendances": "addictions",
  "compulsions alimentaires": "alimentation émotionnelle",
  "grignotage": "alimentation émotionnelle",
  "angoisses": "anxiété",
  "troubles anxieux": "anxiété",
  "crise d'angoisse": "crises d'angoisse",
  "déprime": "dépression",
  "état dépressif": "dépression",
  "détente": "détente et relaxation",
  "bien-être global": "détente et relaxation",
  "perte d'un proche": "deuil",
  "connaissance de soi": "développement personnel",
  "relations": "difficultés relationnelles",
  "conflits relationnels": "difficultés relationnelles",
  "douleurs chroniques": "douleur chronique",
  "confiance en soi": "estime de soi",
  "fatigue chronique": "fatigue",
  "épuisement": "fatigue",
  "régulation émotionnelle": "gestion des émotions",
  "blocages émotionnels": "gestion des émotions",
  "surcharge émotionnelle": "gestion des émotions",
  "troubles émotionnels": "gestion des émotions",
  "difficultés émotionnelles": "gestion des émotions",
  "équilibre émotionnel": "gestion des émotions",
  "apaisement émotionnel": "gestion des émotions",
  "blocages persistants": "gestion des émotions",
  "surpoids": "gestion du poids",
  "perte de poids": "gestion du poids",
  "haut potentiel": "hypersensibilité",
  "lombalgies": "mal de dos",
  "douleurs lombaires": "mal de dos",
  "périménopause": "ménopause",
  "soutien à la parentalité": "parentalité",
  "questionnements": "perte de sens",
  "quête de sens": "perte de sens",
  "peurs": "phobies",
  "tensions liées à la pression scolaire": "pression scolaire",
  "stress des examens": "pression scolaire",
  "attachement": "schémas répétitifs",
  "rupture": "séparation",
  "divorce": "séparation",
  "crise": "situation de crise",
  "isolement": "solitude",
  "stress au travail": "souffrance au travail",
  "souffrance professionnelle": "souffrance au travail",
  "mal-être": "souffrance psychique",
  "gestion du stress": "stress",
  "relâchement des tensions": "tensions corporelles",
  "transitions de carrière": "transition professionnelle",
  "reconversion": "transition professionnelle",
  "parcours de vie difficiles": "transitions de vie",
  "changement de vie": "transitions de vie",
  "blessures du passé": "traumatismes",
  "déséquilibres alimentaires": "troubles du comportement alimentaire",
  "sommeil": "troubles du sommeil",
  "insomnies": "troubles du sommeil",

  // Publics
  "enfant": "enfants",
  "ado": "adolescents",
  "adolescent": "adolescents",
  "couple": "couples",
  "famille": "familles",
  "femme enceinte": "femmes enceintes",
  "futurs parents": "jeunes parents",
  "jeune parent": "jeunes parents",
  "sportif": "sportifs",
  "athletes": "sportifs",
};

export const ALL_SPECIALITIES: string[] = Array.from(
  new Set(Object.values(SPECIALITY_GROUPS).flat()),
);
export const ALL_PROBLEMATIQUES: string[] = Array.from(
  new Set(Object.values(PROBLEMATIQUE_GROUPS).flat()),
);
export const ALL_PUBLICS: string[] = Array.from(
  new Set(Object.values(PUBLIC_CIBLE_GROUPS).flat()),
);

export type TaxonomyDimension = "specialite" | "problematique" | "public";

/**
 * Matching partagé pour les pages /patients/specialite/[slug].
 * True si la profession du praticien OU un élément de specialites_derivees
 * (fallback specialites si dérivé vide) correspond, après normalisation,
 * au nom canonique ou à un synonyme de la spécialité.
 */
export interface PraticienForSpecialiteMatch {
  profession?: string | null;
  specialites?: string[] | null;
  specialites_derivees?: string[] | null;
  cabinet_slug?: string | null;
}

export interface SpecialiteForMatch {
  nom: string;
  synonymes?: string[] | null;
  cabinet_slug?: string | null;
}

export function matchSpecialite(
  praticien: PraticienForSpecialiteMatch,
  specialite: SpecialiteForMatch,
): boolean {
  if (specialite.cabinet_slug && praticien.cabinet_slug !== specialite.cabinet_slug) {
    return false;
  }
  // Gardes du contrat strict de norm(). Les colonnes nom, synonymes, profession,
  // specialites et specialites_derivees viennent de Supabase : leurs types
  // TypeScript décrivent le schéma, pas ce que la ligne porte vraiment, et un
  // null au milieu d'un tableau jsonb ferait lever norm(). On filtre donc AVANT
  // l'appel. Côté client le filtre est SILENCIEUX, contrairement aux scripts de
  // build : faire échouer le rendu d'une page parce qu'une ligne porte un tag
  // vide n'aurait aucun sens pour la personne qui la consulte, alors que la
  // passe de build, elle, doit refuser de publier une liste calculée de travers.
  const targets = [specialite.nom, ...(specialite.synonymes ?? [])]
    .filter((v): v is string => typeof v === "string")
    .map(norm);
  const derived = praticien.specialites_derivees ?? [];
  const raw = praticien.specialites ?? [];
  const specSource = derived.length > 0 ? derived : raw;
  const candidates: string[] = [];
  if (typeof praticien.profession === "string" && praticien.profession) {
    candidates.push(praticien.profession);
  }
  candidates.push(...specSource.filter((v): v is string => typeof v === "string"));
  return candidates.some((c) => targets.includes(norm(c)));
}

/**
 * Helper centralisé (Lot 16.0-bis).
 *
 * Règle de fusion canonique des tags problématiques d'un praticien pour
 * TOUTE lecture (matching /patients, pages problématique, etc.) :
 *
 *   tags = dédoublonnage normalisé (norm()) de
 *          (problematiques_derivees non vide ? problematiques_derivees : problematiques)
 *          UNION problematiques_manuelles.
 *
 * Le fallback vers les tags bruts (problematiques) reste conditionné
 * UNIQUEMENT à problematiques_derivees vide. La présence de
 * problematiques_manuelles ne désactive pas ce fallback.
 *
 * Les tags manuels vivent dans une colonne dédiée que l'Edge Function
 * extract-praticien-tags ne réécrit jamais.
 */
export interface PraticienForProblematiqueTags {
  problematiques?: string[] | null;
  problematiques_derivees?: string[] | null;
  problematiques_manuelles?: string[] | null;
}

export interface ProblematiqueForMatch {
  nom: string;
  synonymes?: string[] | null;
}

/**
 * Matching partagé pour les pages /patients/problematiques/[slug] ET pour
 * l'index qui y mène.
 *
 * Même règle que matchProblematiques() de scripts/publishedRoutes.mjs, qui
 * décide quelles pages de détail sont réellement prérendues. L'index doit s'y
 * conformer : lister une problématique sans praticienne ni praticien revenait à
 * proposer un lien vers une 404 depuis une page stratégique.
 */
export function matchProblematique(
  praticien: PraticienForProblematiqueTags,
  problematique: ProblematiqueForMatch,
): boolean {
  // Garde du contrat strict de norm(), même motif qu'en matchSpecialite : nom et
  // synonymes viennent de la base. Les tags, eux, sortent de
  // getPraticienProblematiqueTags qui ne rend que des chaînes non vides.
  const targets = [problematique.nom, ...(problematique.synonymes ?? [])]
    .filter((v): v is string => typeof v === "string")
    .map(norm);
  return getPraticienProblematiqueTags(praticien).some((tag) =>
    targets.includes(norm(tag)),
  );
}

export function getPraticienProblematiqueTags(
  praticien: PraticienForProblematiqueTags,
): string[] {
  const derived = praticien.problematiques_derivees ?? [];
  const raw = praticien.problematiques ?? [];
  const manual = praticien.problematiques_manuelles ?? [];
  const source = derived.length > 0 ? derived : raw;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of [...source, ...manual]) {
    // `if (!tag)` écartait déjà null, undefined et la chaîne vide ; le test de
    // type écarte en plus les valeurs non chaîne, sur lesquelles le contrat
    // strict de norm() lève. Filtre silencieux, voir matchSpecialite.
    if (typeof tag !== "string" || !tag) continue;
    const key = norm(tag);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}
