export type AvisGoogleFiche = {
  status: "refreshed" | "skipped_cache_fresh" | "error";
  cacheAgeMs: number | null;
};

export type AvisGoogleVerdict = {
  verdict: "ok" | "partiel" | "echec";
  cache_stale: number;
  cache_missing: number;
};

const MAX_CACHE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// Une écriture annoncée ne suffit pas : seul l'état relu après le passage compte.
export function computeAvisGoogleVerdict(fiches: readonly AvisGoogleFiche[]): AvisGoogleVerdict {
  let usable = 0;
  let cache_stale = 0;
  let cache_missing = 0;

  for (const fiche of fiches) {
    const age = fiche.cacheAgeMs;
    if (age === null || !Number.isFinite(age) || age < 0) cache_missing++;
    else if (age > MAX_CACHE_AGE_MS) cache_stale++;
    else if (fiche.status !== "error") usable++;
  }

  const verdict = usable === 0 ? "echec" : usable === fiches.length ? "ok" : "partiel";
  return { verdict, cache_stale, cache_missing };
}
