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
  failed?: string[];
  initialAgeDays?: number;
  afterAgeDays?: number;
  afterAges?: Record<string, number | null>;
  preserveOldCache?: boolean;
  cacheReadFailure?: boolean;
};

function compile(path: URL): string {
  return ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

function loadHandler(scenario: Scenario) {
  const now = Date.now();
  const cache = new Map<string, string>();
  for (const id of scenario.places) {
    if (scenario.initialAgeDays !== undefined) {
      cache.set(id, new Date(now - scenario.initialAgeDays * dayMs).toISOString());
    }
  }
  const lines: string[] = [];
  const log = { log: (...args: unknown[]) => lines.push(args.join(" ")), error: (...args: unknown[]) => lines.push(args.join(" ")) };

  function from(table: string) {
    const state: { placeId?: string; ids?: string[]; action?: string } = {};
    const query: any = {
      select: () => { state.action = "select"; return query; },
      not: () => query,
      eq: (field: string, value: string) => { if (field === "place_id" || field === "google_place_id") state.placeId = value; return query; },
      in: (field: string, values: string[]) => { if (field === "place_id") state.ids = values; return query; },
      maybeSingle: async () => ({ data: state.placeId && cache.has(state.placeId) ? { last_updated_at: cache.get(state.placeId) } : null, error: null }),
      upsert: async (row: Record<string, unknown>) => {
        if (!scenario.preserveOldCache) cache.set(String(row.place_id), String(row.last_updated_at));
        return { error: null };
      },
      update: () => query,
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
    if (scenario.failed?.includes(id)) return { ok: false, status: 403, text: async () => `denied ${secret}` };
    return { ok: true, status: 200, text: async () => JSON.stringify({ rating: 4.5, userRatingCount: 8, reviews: [] }) };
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
  new Function("require", "module", "exports", "Deno", "fetch", "console", compile(indexPath))(
    fakeRequire, m, m.exports, Deno, fakeFetch, log,
  );
  return { handler: handler!, lines };
}

async function run(scenario: Scenario, assertSafe = true) {
  const { handler, lines } = loadHandler(scenario);
  const response = await handler(new Request("https://invalid.local/refresh", { method: "POST", headers: { "x-cron-token": "local-cron" } }));
  const body: any = await response.json();
  if (assertSafe) assertNoLeaks(body, lines);
  return { response, body, lines };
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
  assert.equal(response.status, 503);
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
  assert.equal(response.status, 503);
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
