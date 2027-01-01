import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const indexPath = new URL("../supabase/functions/refresh-google-reviews/index.ts", import.meta.url);
const verdictPath = new URL("../supabase/functions/_shared/avis_google_verdict.ts", import.meta.url);
const secret = "SECRET_MUST_NOT_APPEAR";
const dayMs = 24 * 60 * 60 * 1000;

type Scenario = {
  places: string[];
  payload?: unknown;
  concurrentInsert?: boolean;
  failed?: string[];
  initialAgeDays?: number;
  afterAgeDays?: number;
  afterAges?: Record<string, number | null>;
  preserveOldCache?: boolean;
  cacheReadFailure?: boolean;
  panne?: "google" | "ecriture" | "exception";
};

function compile(path: URL): string {
  return ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

function loadHandler(scenario: Scenario) {
  const now = Date.UTC(2026, 9, 15, 12);
  class Horloge extends Date {
    static now() { return now; }
    constructor(date: string | number = now) { super(date); }
  }
  const cache = new Map<string, string>();
  for (const id of scenario.places) {
    if (scenario.initialAgeDays !== undefined) {
      cache.set(id, new Date(now - scenario.initialAgeDays * dayMs).toISOString());
    }
  }
  const writes: Record<string, unknown>[] = [];
  const annotations: Record<string, unknown>[] = [];
  const reviews = new Map<string, unknown>();
  for (const id of cache.keys()) reviews.set(id, [{ rating: 5 }]);
  const lines: string[] = [];
  const log = { log: (...args: unknown[]) => lines.push(args.join(" ")), error: (...args: unknown[]) => lines.push(args.join(" ")) };

  function from(table: string) {
    const state: { placeId?: string; ids?: string[]; action?: string; patch?: Record<string, unknown> } = {};
    function write(row: Record<string, unknown>, id: string, method: "update" | "insert" | "upsert") {
      if (scenario.panne === "ecriture") return { error: { message: secret }, data: null };
      if (method === "update" && !cache.has(id)) return { data: null, error: null };
      if (method === "insert" && scenario.concurrentInsert) {
        cache.set(id, new Date(now).toISOString());
        reviews.set(id, [{ rating: 3 }]);
      }
      if (method === "insert" && cache.has(id)) return { error: { message: secret }, data: null };
      writes.push(row);
      if (!scenario.preserveOldCache) {
        cache.set(id, String(row.last_updated_at));
        if (method !== "update" || "reviews" in row) reviews.set(id, row.reviews ?? []);
      }
      return { data: { place_id: id }, error: null };
    }
    const query: any = {
      select: () => { state.action = "select"; return query; },
      not: () => query,
      eq: (field: string, value: string) => { if (field === "place_id" || field === "google_place_id") state.placeId = value; return query; },
      in: (field: string, values: string[]) => { if (field === "place_id") state.ids = values; return query; },
      maybeSingle: async () => state.patch
        ? write(state.patch, state.placeId!, "update")
        : { data: state.placeId && cache.has(state.placeId) ? { last_updated_at: cache.get(state.placeId) } : null, error: null },
      upsert: async (row: Record<string, unknown>) => write(row, String(row.place_id), "upsert"),
      insert: async (row: Record<string, unknown>) => write(row, String(row.place_id), "insert"),
      update: (row: Record<string, unknown>) => {
        if ("last_updated_at" in row) state.patch = row;
        else annotations.push(row);
        return query;
      },
      then: (resolve: (value: unknown) => void, reject?: (reason: unknown) => void) => {
        let value: unknown;
        if (table === "praticiens") value = { data: scenario.places.map((id) => ({ slug: id, google_place_id: id })), error: null };
        else if (table === "projets") value = { data: [], error: null };
        else if (state.action === "select") {
          const ids = state.ids ?? (state.placeId ? [state.placeId] : []);
          value = { data: ids.flatMap((id) => {
            const age = scenario.afterAges && id in scenario.afterAges ? scenario.afterAges[id] : scenario.afterAgeDays;
            if (age === null) return [];
            const stamp = age !== undefined ? new Date(now - age * dayMs).toISOString() : cache.get(id);
            return stamp ? [{ place_id: id, last_updated_at: stamp }] : [];
          }), error: scenario.cacheReadFailure ? { message: secret } : null };
        } else value = { data: null, error: null };
        return Promise.resolve(value).then(resolve, reject);
      },
    };
    return query;
  }

  let handler: (request: Request) => Promise<Response>;
  const Deno = {
    env: { get: (name: string) => ({
      CRON_TOKEN: "local-cron", ADMIN_SESSION_SECRET: "local-admin", GOOGLE_PLACES_API_KEY: secret,
      SUPABASE_URL: "https://invalid.local", SUPABASE_SERVICE_ROLE_KEY: secret,
    } as Record<string, string>)[name] },
    serve: (fn: typeof handler) => { handler = fn; },
  };
  const fakeFetch = async (url: string) => {
    const id = decodeURIComponent(url.split("/").at(-1) ?? "");
    if (scenario.panne === "exception") throw new Error(secret);
    if (scenario.panne === "google" || scenario.failed?.includes(id)) return { ok: false, status: 403, text: async () => `denied ${secret}` };
    return { ok: true, status: 200, text: async () => JSON.stringify("payload" in scenario ? scenario.payload : { id, rating: 4.5, userRatingCount: 8, reviews: [] }) };
  };
  const modules = new Map<string, any>();
  const fakeRequire = (name: string) => {
    if (name.startsWith("https://esm.sh/")) return { createClient: () => ({ from }) };
    if (name === "../_shared/avis_google_verdict.ts") {
      if (!modules.has(name)) {
        const m = { exports: {} };
        new Function("require", "module", "exports", compile(verdictPath))(fakeRequire, m, m.exports);
        modules.set(name, m.exports);
      }
      return modules.get(name);
    }
    throw new Error(`Unexpected module: ${name}`);
  };
  const m = { exports: {} };
  new Function("require", "module", "exports", "Deno", "fetch", "console", "Date", compile(indexPath))(
    fakeRequire, m, m.exports, Deno, fakeFetch, log, Horloge,
  );
  return { handler: handler!, lines, writes, annotations, reviews };
}

async function run(scenario: Scenario, assertSafe = true) {
  const { handler, lines, writes, annotations, reviews } = loadHandler(scenario);
  const response = await handler(new Request("https://invalid.local/refresh", { method: "POST", headers: { "x-cron-token": "local-cron" } }));
  const body: any = await response.json();
  if (assertSafe) assertNoLeaks(body, lines);
  return { response, body, lines, writes, annotations, reviews };
}

function assertNoLeaks(body: unknown, lines: string[]) {
  assert.equal(JSON.stringify(body).includes(secret), false, "response exposed a secret");
  assert.equal(lines.join("\n").includes(secret), false, "logs exposed a secret");
}

test("all failed: no successful refresh and no secret disclosure", async () => {
  const { response, body, lines } = await run({ places: ["p1", "p2"], failed: ["p1", "p2"], initialAgeDays: 10 }, false);
  assert.equal(body.success, false, "all failed but success was true");
  assert.equal(response.status, 503);
  assert.equal(body.verdict, "echec");
  assert.equal(body.summary.errors, 2);
  assertNoLeaks(body, lines);
});

test("one of two failed: partial outcome", async () => {
  const { response, body } = await run({ places: ["p1", "p2"], failed: ["p2"], initialAgeDays: 10 });
  assert.equal(body.success, false);
  assert.equal(body.verdict, "partiel");
  assert.equal(response.status, 200);
  assert.equal(body.summary.refreshed, 1);
  assert.equal(body.summary.errors, 1);
});

test("old cache unchanged after claimed refresh: failed", async () => {
  const { response, body } = await run({ places: ["p1"], initialAgeDays: 10, preserveOldCache: true });
  assert.equal(body.summary.refreshed, 1);
  assert.equal(body.success, false, "unchanged old cache but success was true");
  assert.equal(body.verdict, "echec");
  assert.equal(response.status, 503);
});

test("fresh cache after passage: ok", async () => {
  const { response, body } = await run({ places: ["p1"], initialAgeDays: 10 });
  assert.equal(body.verdict, "ok");
  assert.equal(body.success, true);
  assert.equal(response.status, 200);
});

test("empty target list: failed", async () => {
  const { response, body } = await run({ places: [] });
  assert.equal(body.verdict, "echec");
  assert.equal(response.status, 503);
});

test("one stale cache among two: partial and explicit stale alert", async () => {
  const { response, body, lines } = await run({ places: ["p1", "p2"], initialAgeDays: 10, afterAges: { p1: 0, p2: 8 } });
  assert.equal(body.verdict, "partiel");
  assert.equal(body.summary.cache_stale, 1);
  assert.equal(body.success, false);
  assert.equal(response.status, 200);
  assert.equal(lines.some((line) => line.includes("ALERT stale cache count=1")), true);
});

test("missing cache after passage: failed", async () => {
  const { body } = await run({ places: ["p1"], afterAges: { p1: null } });
  assert.equal(body.verdict, "echec");
  assert.equal(body.summary.cache_missing, 1);
});

test("cache verification failure: failed and no database message disclosure", async () => {
  const { response, body } = await run({ places: ["p1"], cacheReadFailure: true });
  assert.equal(body.verdict, "echec");
  assert.equal(body.summary.cache_check_error, true);
  assert.equal(response.status, 503);
});


function adminSimule(data: unknown, error: unknown = null) {
  const cible = new URL("../src/lib/adminAuth.ts", import.meta.url);
  const admin = { exports: {} as { callAdminFunction?: (name: string, input: unknown) => Promise<unknown>; nombreAvis?: (n: number | null | undefined) => string } };
  const requireDouble = (path: string) => {
    assert.equal(path, "@/integrations/supabase/client");
    return { supabase: { functions: { invoke: async () => ({ data, error }) } } };
  };
  const stockage = { getItem: () => JSON.stringify({ token: "fixture", exp: Date.now() / 1000 + 60 }) };
  new Function("require", "module", "exports", "localStorage", compile(cible))(
    requireDouble, admin, admin.exports, stockage,
  );
  return admin.exports;
}

function appelSimule(data: unknown, error: unknown = null) {
  const admin = adminSimule(data, error);
  return (name = "refresh-google-reviews") => admin.callAdminFunction!(name, {});
}

test("une fiche en erreur avec un cache frais ne compte pas comme un succès", async () => {
  const { body, response } = await run({ places: ["a"], failed: ["a"], afterAgeDays: 1 });
  assert.equal(response.status, 503);
  assert.equal(body.verdict, "echec");
  assert.equal(body.summary.errors, 1);
  assert.equal(body.summary.cache_missing, 0);
});

test("une date future ne confirme pas le rafraîchissement", async () => {
  const { body } = await run({ places: ["a"], afterAgeDays: -1 });
  assert.equal(body.verdict, "echec");
  assert.equal(body.summary.cache_missing, 1);
});

test("sept jours exactement sont admis, une milliseconde de plus est périmée", async () => {
  const limite = await run({ places: ["a"], afterAgeDays: 7 });
  assert.equal(limite.body.verdict, "ok");
  const auDela = await run({ places: ["a"], afterAgeDays: 7 + 1 / dayMs });
  assert.equal(auDela.body.verdict, "echec");
  assert.equal(auDela.body.summary.cache_stale, 1);
});

test("corps brut, erreur de stockage et exception restent hors réponse", async () => {
  for (const panne of ["google", "ecriture", "exception"] as const) {
    const { body, response } = await run({ places: ["a"], panne });
    assert.equal(response.status, 503);
    assert.equal(body.details[0].status, "error");
    assert.equal(body.details[0].error, {
      google: "Google Places HTTP 403", ecriture: "Cache write failed", exception: "Refresh failed",
    }[panne]);
  }
});

test("le bouton admin de lot affiche les comptes partiels par la voie d’erreur", async () => {
  const { body } = await run({ places: ["a", "b"], failed: ["b"] });
  await assert.rejects(appelSimule(body)(), /partiel.*1 mis à jour.*1 erreur/i);
  const stale = await run({ places: ["a", "b"], afterAges: { a: 0, b: 9 } });
  await assert.rejects(appelSimule(stale.body)(), /partiel.*1.*périm/i);
  const ok = await run({ places: ["a"] });
  assert.deepEqual(await appelSimule(ok.body)(), ok.body);
});

test("le bouton individuel garde le motif sûr du corps HTTP 503", async () => {
  const { body } = await run({ places: ["a"], failed: ["a"] });
  await assert.rejects(appelSimule(null, { context: Response.json(body, { status: 503 }) })(), /Google Places HTTP 403/);
  const absent = await run({ places: [] });
  await assert.rejects(appelSimule(null, { context: Response.json(absent.body, { status: 503 }) })(), /Aucune fiche/);
});

test("un corps illisible ou étranger ne peut annoncer un succès ni restituer une erreur brute", async () => {
  const inconnu = { verdict: "echec", success: false, details: [{ status: "error", error: secret }], summary: { errors: 1, total_cibles: 1 } };
  for (const context of [
    Response.json(inconnu, { status: 503 }),
    new Response(secret, { status: 503 }),
    Response.json({ success: true, verdict: "ok" }, { status: 503 }),
    Response.json({ error: secret }, { status: 401 }),
  ]) {
    await assert.rejects(appelSimule(null, { context })(), (err: Error) => !err.message.includes(secret));
  }
  await assert.rejects(appelSimule({ success: false })());
  await assert.rejects(appelSimule({ success: true, verdict: "partiel" })());
  await assert.rejects(appelSimule(null)());
  await assert.rejects(appelSimule(null, { context: Response.json(inconnu, { status: 503 }) })("autre"), /Erreur de l'appel admin/);
  const autre = { ok: true };
  assert.deepEqual(await appelSimule(autre)("autre"), autre);
});

for (const [nom, payload] of Object.entries({
  vide: {}, nul: null, tableau: [], sans_identite: { rating: 4 },
  autre_lieu: { id: secret, rating: 4 }, identite_seule: { id: "p1" },
  note_invalide: { id: "p1", rating: 9 }, nombre_negatif: { id: "p1", rating: 4, userRatingCount: -1 },
  incoherent: { id: "p1", userRatingCount: 0, rating: 4 },
  detail_vide: { id: "p1", rating: 4, reviews: [{}] },
  detail_incompatible: { id: "p1", userRatingCount: 0, reviews: [{ rating: 4 }] },
})) {
  test("réponse 200 non exploitable, garder le cache : " + nom, async () => {
    const { response, body, writes, annotations } = await run({ places: ["p1"], initialAgeDays: 9, payload });
    assert.equal(response.status, 503);
    assert.equal(body.details[0].status, "error");
    assert.equal(body.details[0].error, "Google Places invalid response");
    assert.equal(body.summary.cache_stale, 1);
    assert.deepEqual(writes, []);
    assert.deepEqual(annotations.map(a => Object.keys(a).sort()), [["last_error", "last_error_at"]]);
  });
}

for (const avis of [undefined, [], null]) {
  test("note sans détail, conserver les avis existants : " + JSON.stringify(avis), async () => {
    const { body, writes, reviews } = await run({ places: ["p1"], initialAgeDays: 9,
      payload: { id: "p1", rating: 4, reviews: avis } });
    assert.equal(body.success, true);
    assert.equal(writes.length, 1);
    assert.equal("reviews" in writes[0], false);
    assert.deepEqual(reviews.get("p1"), [{ rating: 5 }]);
    assert.equal(writes[0].rating, 4);
    assert.equal(writes[0].user_ratings_total, null);
    assert.equal(body.details[0].count, undefined);
  });
}

test("note seule sur une nouvelle fiche", async () => {
  const { body, reviews } = await run({ places: ["p1"], payload: { id: "p1", rating: 4 } });
  assert.equal(body.success, true);
  assert.deepEqual(reviews.get("p1"), []);
});

test("une insertion concurrente avec avis n'est jamais écrasée", async () => {
  const { body, reviews } = await run({ places: ["p1"], concurrentInsert: true, payload: { id: "p1", rating: 4 } });
  assert.equal(body.success, false);
  assert.deepEqual(reviews.get("p1"), [{ rating: 3 }]);
});

test("un nombre nul explicite remplace les avis antérieurs", async () => {
  const { body, writes } = await run({ places: ["p1"], initialAgeDays: 9,
    payload: { id: "p1", userRatingCount: 0 } });
  assert.equal(body.success, true);
  assert.deepEqual(writes[0].reviews, []);
  assert.equal(writes[0].user_ratings_total, 0);
});

test("une fiche avec avis met à jour le détail", async () => {
  const { writes } = await run({ places: ["p1"],
    payload: { id: "p1", rating: 4, userRatingCount: 1, reviews: [{ rating: 4 }] } });
  assert.equal((writes[0].reviews as { rating: number }[])[0].rating, 4);
});

test("nombre inconnu et zéro restent distincts en administration", () => {
  const { nombreAvis } = adminSimule(null);
  assert.equal(nombreAvis!(null), "nombre d’avis inconnu");
  assert.equal(nombreAvis!(undefined), "nombre d’avis inconnu");
  assert.equal(nombreAvis!(0), "0 avis");
  assert.equal(nombreAvis!(2), "2 avis");
});

test("une date dans le futur ne dispense pas de relire la fiche", async () => {
  const { body, writes } = await run({ places: ["p1"], initialAgeDays: -1 });
  assert.equal(body.summary.refreshed, 1);
  assert.equal(writes.length, 1);
});

test("une demande manuelle sans session valable ne lance aucune mise à jour", async () => {
  const { handler, writes, lines } = loadHandler({ places: ["p1"] });
  const response = await handler(new Request("https://invalid.local/refresh", {
    method: "POST", headers: { "x-admin-token": "session-fictive-invalide" },
    body: JSON.stringify({ place_id: "p1" }),
  }));
  assert.equal(response.status, 401);
  assert.deepEqual(writes, []);
  assertNoLeaks(await response.json(), lines);
});
