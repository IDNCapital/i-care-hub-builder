import { supabase } from "@/integrations/supabase/client";

const STORAGE_KEY = "icare_admin_token";

type StoredToken = { token: string; exp: number };

export function getAdminToken(): string | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredToken;
    if (!parsed?.token || !parsed.exp) return null;
    if (parsed.exp * 1000 < Date.now()) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed.token;
  } catch {
    return null;
  }
}

export function isAdminAuthenticated(): boolean {
  return getAdminToken() !== null;
}

export function clearAdminToken(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export async function adminLogin(password: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke<{ token: string; exp: number; error?: string }>(
    "check-admin-password",
    { body: { password } },
  );
  if (error) {
    // Edge Function non-2xx → message
    throw new Error("Mot de passe invalide");
  }
  if (!data?.token || !data?.exp) {
    throw new Error(data?.error || "Réponse invalide");
  }
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ token: data.token, exp: data.exp } satisfies StoredToken),
  );
}

export async function adminLogout(): Promise<void> {
  try {
    await supabase.functions.invoke("admin-logout", { body: {} });
  } catch {
    // ignore
  }
  clearAdminToken();
}

export function nombreAvis(count: number | null | undefined): string {
  return count == null ? "nombre d’avis inconnu" : `${count} avis`;
}

type BilanAvis = {
  success?: boolean;
  verdict?: string;
  summary?: Record<string, unknown>;
  details?: Array<{ status?: string; error?: string }>;
};

// Les deux écrans confirment l'opération quand la promesse se résout.
// Un bilan partiel doit donc emprunter la voie d'erreur, même en HTTP 200.
function messageAvis(bilan: BilanAvis | null): string {
  const s = bilan?.summary;
  if (!s || (bilan?.verdict !== "partiel" && bilan?.verdict !== "echec")) {
    return "Rafraîchissement des avis non confirmé.";
  }
  if (s.total_cibles === 0) return "Aucune fiche à rafraîchir.";
  const nombre = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0;
  const erreurs = nombre(s.errors);
  const titres = [
    bilan.verdict === "partiel" ? "Rafraîchissement partiel" : "Échec du rafraîchissement",
    `${nombre(s.refreshed)} mis à jour`,
    `${nombre(s.skipped_cache_fresh)} déjà frais`,
    `${erreurs} erreur${erreurs > 1 ? "s" : ""}`,
  ];
  if (nombre(s.cache_stale)) titres.push(`${nombre(s.cache_stale)} en cache périmé`);
  if (nombre(s.cache_missing)) titres.push(`${nombre(s.cache_missing)} sans date de cache valide`);
  if (s.cache_check_error === true) titres.push("contrôle du cache impossible");
  const motif = Array.isArray(bilan.details)
    ? bilan.details.find((d) => d?.status === "error")?.error
    : undefined;
  if (typeof motif === "string" && /^Google Places HTTP [45][0-9]{2}$/.test(motif)) titres.push(motif);
  if (motif === "Cache write failed") titres.push("mise en cache impossible");
  if (motif === "Google Places invalid response") titres.push("réponse Google illisible");
  return titres.join(" · ");
}

/** Wrapper pour appeler une Edge Function admin-* avec le token */
export async function callAdminFunction<T = unknown>(
  name: string,
  body: unknown,
): Promise<T> {
  const token = getAdminToken();
  if (!token) throw new Error("Session admin expirée");
  const { data, error } = await supabase.functions.invoke<T & { error?: string }>(
    name,
    {
      body,
      headers: { "x-admin-token": token },
    },
  );
  if (name === "refresh-google-reviews") {
    if (error) {
      const reponse = error.context;
      if (reponse?.status === 503) {
        let bilan: BilanAvis | null = null;
        try {
          bilan = await reponse.json();
        } catch {
          // Un corps absent ou illisible ne confirme jamais le passage.
        }
        throw new Error(messageAvis(bilan));
      }
      throw new Error("Erreur de l'appel admin");
    }
    const bilan = data as BilanAvis | null;
    if (bilan?.success !== true || bilan.verdict !== "ok") {
      throw new Error(messageAvis(bilan));
    }
  }
  if (error) {
    throw new Error("Erreur de l'appel admin");
  }
  const enveloppe = data as { error?: string } | null | undefined;
  if (enveloppe?.error) {
    throw new Error(enveloppe.error);
  }
  return data as T;
}
