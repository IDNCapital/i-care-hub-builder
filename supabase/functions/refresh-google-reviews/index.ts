import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { computeAvisGoogleVerdict } from "../_shared/avis_google_verdict.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-admin-token, x-cron-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const CACHE_TTL_MS = 6 * 24 * 60 * 60 * 1000; // 6 days

// ─────── HMAC admin-token helpers (same scheme as admin-* functions) ───────
function b64urlDecodeToString(s: string): string {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function hmacSign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return b64urlEncode(new Uint8Array(sig));
}
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function verifyAdminToken(token: string | null, secret: string): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [h, p, s] = parts;
  const expected = await hmacSign(secret, `${h}.${p}`);
  if (!constantTimeEqual(expected, s)) return false;
  try {
    const payload = JSON.parse(b64urlDecodeToString(p));
    if (typeof payload.exp !== "number") return false;
    if (payload.exp < Math.floor(Date.now() / 1000)) return false;
    if (payload.scope !== "admin") return false;
    return true;
  } catch {
    return false;
  }
}

type Cible = { slug: string; google_place_id: string; source: "praticien" | "cabinet" };
type Detail = {
  slug: string;
  source: "praticien" | "cabinet";
  status: "refreshed" | "skipped_cache_fresh" | "error";
  rating?: number;
  count?: number;
  error?: string;
};

class SafeRefreshError extends Error {}

async function fetchGooglePlace(placeId: string, apiKey: string) {
  const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`;
  const resp = await fetch(url, {
    method: "GET",
    headers: {
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask":
        "id,displayName,rating,userRatingCount,reviews,googleMapsUri",
    },
  });
  if (!resp.ok) {
    throw new SafeRefreshError(`Google Places HTTP ${resp.status}`);
  }
  const text = await resp.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new SafeRefreshError("Google Places invalid response");
  }
}

function normalizeReviews(reviews: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(reviews)) return [];
  return reviews.slice(0, 5).map((r: any) => ({
    author: r?.authorAttribution?.displayName ?? null,
    profile_photo_url: r?.authorAttribution?.photoUri ?? null,
    rating: typeof r?.rating === "number" ? r.rating : null,
    text: r?.text?.text ?? r?.originalText?.text ?? null,
    relative_time: r?.relativePublishTimeDescription ?? null,
    published_at: r?.publishTime ?? null,
  }));
}

async function refreshOne(
  supabase: SupabaseClient,
  apiKey: string,
  prat: Cible,
  force: boolean,
): Promise<Detail> {
  try {
    if (!force) {
      const { data: cur } = await supabase
        .from("avis_google_cache")
        .select("last_updated_at")
        .eq("place_id", prat.google_place_id)
        .maybeSingle();
      if (cur?.last_updated_at) {
        const ageMs = Date.now() - new Date(cur.last_updated_at).getTime();
        if (ageMs >= 0 && ageMs < CACHE_TTL_MS) {
          return { slug: prat.slug, source: prat.source, status: "skipped_cache_fresh" };
        }
      }
    }

    const place = await fetchGooglePlace(prat.google_place_id, apiKey);
    // Une réponse 200 seule ne prouve ni l'identité de la fiche ni l'absence d'avis.
    const count = place?.userRatingCount;
    const rating = place?.rating;
    const noReviews = count === 0;
    const validRating = (n: unknown) => typeof n === "number" && n >= 1 && n <= 5;
    if (place?.id !== prat.google_place_id ||
        (count != null && (!Number.isSafeInteger(count) || count < 0)) ||
        (noReviews ? rating != null : !validRating(rating)) ||
        (place.reviews != null && (!Array.isArray(place.reviews) ||
          place.reviews.some((r: { rating?: unknown } | null) => !validRating(r?.rating)))) ||
        (noReviews && place.reviews?.length)) {
      throw new SafeRefreshError("Google Places invalid response");
    }
    const reviews = normalizeReviews(place.reviews);
    const row = {
      place_id: prat.google_place_id,
      rating: rating ?? null,
      user_ratings_total: count ?? null,
      google_display_name: place?.displayName?.text ?? null,
      google_url: place?.googleMapsUri ?? null,
      last_updated_at: new Date().toISOString(),
      last_error: null,
      last_error_at: null,
    };

    if (noReviews || reviews.length > 0) {
      const { error } = await supabase.from("avis_google_cache")
        .upsert({ ...row, reviews }, { onConflict: "place_id" });
      if (error) throw new SafeRefreshError("Cache write failed");
    } else {
      // Note seule : ne jamais remplacer le détail des avis d'une fiche existante.
      const { data, error } = await supabase.from("avis_google_cache")
        .update(row).eq("place_id", row.place_id).select("place_id").maybeSingle();
      if (error || (data && data.place_id !== row.place_id)) throw new SafeRefreshError("Cache write failed");
      if (!data) {
        // Si un autre passage vient de créer la fiche, conserver sa version.
        const created = await supabase.from("avis_google_cache").insert({ ...row, reviews: [] });
        if (created.error) throw new SafeRefreshError("Cache write failed");
      }
    }

    console.log(`[refresh] ${prat.slug} ✓ rating=${row.rating} count=${row.user_ratings_total}`);
    return {
      slug: prat.slug,
      source: prat.source,
      status: "refreshed",
      rating: row.rating ?? undefined,
      count: row.user_ratings_total ?? undefined,
    };
  } catch (err) {
    const msg = err instanceof SafeRefreshError ? err.message : "Refresh failed";
    console.error(`[refresh] ${prat.slug} ✗ ${msg}`);
    // Do not erase existing reviews — only annotate the error.
    try {
      await supabase
        .from("avis_google_cache")
        .update({ last_error: msg, last_error_at: new Date().toISOString() })
        .eq("place_id", prat.google_place_id);
    } catch {
      console.error(`[refresh] ${prat.slug} cache error annotation failed`);
    }
    return { slug: prat.slug, source: prat.source, status: "error", error: msg };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const startedAt = Date.now();

  // Authentication: x-cron-token (batch) OR x-admin-token (manual targeted).
  const cronToken = Deno.env.get("CRON_TOKEN");
  const adminSecret = Deno.env.get("ADMIN_SESSION_SECRET");
  const apiKey = Deno.env.get("GOOGLE_PLACES_API_KEY");
  if (!cronToken || !adminSecret || !apiKey) {
    return new Response(JSON.stringify({ error: "Server misconfigured" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const providedCron = req.headers.get("x-cron-token");
  const providedAdmin = req.headers.get("x-admin-token");

  let mode: "cron" | "admin" | null = null;
  if (providedCron && constantTimeEqual(providedCron, cronToken)) {
    mode = "cron";
  } else if (await verifyAdminToken(providedAdmin, adminSecret)) {
    mode = "admin";
  }

  if (!mode) {
    await new Promise((r) => setTimeout(r, 600));
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // Parse optional body { place_id }
  let bodyPlaceId: string | null = null;
  try {
    const body = await req.json().catch(() => null);
    if (body && typeof body.place_id === "string" && body.place_id.length > 0) {
      bodyPlaceId = body.place_id;
    }
  } catch {
    /* no body */
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Chargement des praticiennes et praticiens
  let query = supabase
    .from("praticiens")
    .select("id,slug,google_place_id")
    .not("google_place_id", "is", null)
    .eq("actif", true)
    .in("statut_validation", ["validee", "brouillon", "preview_envoyee"]);

  if (bodyPlaceId) query = query.eq("google_place_id", bodyPlaceId);

  const { data: pratsRaw, error: listErr } = await query;
  if (listErr) {
    return new Response(JSON.stringify({ error: "Unable to load refresh targets" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // Chargement des cabinets (table projets), place_id lus en base
  let cabQuery = supabase
    .from("projets")
    .select("slug,google_place_id")
    .not("google_place_id", "is", null);

  if (bodyPlaceId) cabQuery = cabQuery.eq("google_place_id", bodyPlaceId);

  const { data: cabsRaw, error: cabErr } = await cabQuery;
  if (cabErr) {
    return new Response(JSON.stringify({ error: "Unable to load refresh targets" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const cibles: Cible[] = [];
  const vus = new Set<string>();
  for (const p of (pratsRaw ?? []) as Array<{ slug: string; google_place_id: string }>) {
    if (!p.google_place_id || vus.has(p.google_place_id)) continue;
    vus.add(p.google_place_id);
    cibles.push({ slug: p.slug, google_place_id: p.google_place_id, source: "praticien" });
  }
  for (const c of (cabsRaw ?? []) as Array<{ slug: string; google_place_id: string }>) {
    if (!c.google_place_id || vus.has(c.google_place_id)) continue;
    vus.add(c.google_place_id);
    cibles.push({ slug: c.slug, google_place_id: c.google_place_id, source: "cabinet" });
  }

  // Force refresh when targeting a specific place_id (manual mode) OR when admin without filter? -> spec: targeted = force.
  const force = bodyPlaceId !== null;

  const details: Detail[] = [];
  for (const p of cibles) {
    const d = await refreshOne(supabase, apiKey, p, force);
    details.push(d);
  }

  // Relire la base après le passage : les détails de traitement ne prouvent pas
  // que le cache public a effectivement été actualisé.
  let cacheRows: Array<{ place_id: string; last_updated_at: string | null }> = [];
  let cacheCheckError = false;
  if (cibles.length > 0) {
    try {
      const { data, error } = await supabase
        .from("avis_google_cache")
        .select("place_id,last_updated_at")
        .in("place_id", cibles.map((c) => c.google_place_id));
      if (error) cacheCheckError = true;
      else cacheRows = (data ?? []) as typeof cacheRows;
    } catch {
      cacheCheckError = true;
    }
  }
  if (cacheCheckError) console.error("[refresh-google-reviews] cache verification failed");
  const cacheByPlace = new Map(cacheRows.map((row) => [row.place_id, row.last_updated_at]));
  const checkedAt = Date.now();
  const fiches = details.map((detail, i) => {
    const stamp = cacheByPlace.get(cibles[i].google_place_id);
    const parsed = stamp ? new Date(stamp).getTime() : NaN;
    return {
      status: detail.status,
      cacheAgeMs: Number.isFinite(parsed) ? checkedAt - parsed : null,
    };
  });
  const evaluation = computeAvisGoogleVerdict(fiches);

  const summary = {
    total_cibles: cibles.length,
    total_praticiens: cibles.filter((c) => c.source === "praticien").length,
    total_cabinets: cibles.filter((c) => c.source === "cabinet").length,
    refreshed: details.filter((d) => d.status === "refreshed").length,
    skipped_cache_fresh: details.filter((d) => d.status === "skipped_cache_fresh").length,
    errors: details.filter((d) => d.status === "error").length,
    cache_stale: evaluation.cache_stale,
    cache_missing: evaluation.cache_missing,
    cache_check_error: cacheCheckError,
  };

  console.log(`[refresh-google-reviews] mode=${mode} ${JSON.stringify(summary)}`);
  if (evaluation.cache_stale > 0) {
    console.error(`[refresh-google-reviews] ALERT stale cache count=${evaluation.cache_stale}`);
  }
  // Le bilan partiel conserve les résultats individuels avec success à false.
  const httpStatus = evaluation.verdict === "echec" ? 503 : 200;

  return new Response(
    JSON.stringify({
      success: evaluation.verdict === "ok",
      verdict: evaluation.verdict,
      mode,
      summary,
      details,
      duration_ms: Date.now() - startedAt,
    }),
    { status: httpStatus, headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});
