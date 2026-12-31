/**
 * Lot SITE-ICARE-DEMANDES-DEUX-BOITES-1512 (décision 659dbab5 du 15/12/2026).
 * Monte le vrai point d'entrée de chacune des cinq fonctions Edge, avec un double du client de base
 * et un double du transport SMTP, et lit les destinataires de la notification INTERNE.
 * Exécution : `node --experimental-strip-types tests/demandes-deux-boites.test.mts`. Aucun réseau, aucun envoi.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test } from "node:test";

type Message = { to: string; cc?: string; bcc?: string; subject?: string };
const CONTACT = "contact@i-ca.re";
const FONDATEUR = "n.idelot@idn-capital.fr";
const demandeur = "demandeur@example.invalid";
// Une ancienne valeur du réglage : elle ne doit plus orienter la notification.
const ancienReglage = "ancien-reglage@example.invalid";

const messages: Message[] = [];
const ligne = { id: "id-fictif", created_at: "2026-12-15T10:00:00Z", slug: "test", actif: true,
  first_name: "Test", last_name: "Fictif", email: demandeur, profile_type: "autre", ticket_range: "x" };
const sdk = {
  from() {
    const q: Record<string, unknown> = {};
    for (const nom of ["select", "eq", "is", "order", "limit", "insert", "update", "gte", "lte"]) q[nom] = () => q;
    q.single = async () => ({ data: ligne, error: null });
    q.maybeSingle = async () => ({ data: ligne, error: null });
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null, count: 0 }).then(ok);
    return q;
  },
};
const mail = { createTransport: () => ({ sendMail: async (message: Message) => {
  messages.push(message);
  const accepted = [message.to, ...(message.cc ? [message.cc] : [])];
  return { accepted, rejected: [] };
} }) };
const cle = Symbol.for("icare.demandes.deux.boites.test");
const avantDeno = Object.getOwnPropertyDescriptor(globalThis, "Deno");
const avantFetch = globalThis.fetch;
const avantLog = { log: console.log, error: console.error };
let handler: (req: Request) => Promise<Response>;
Object.assign(globalThis, { [cle]: { sdk, mail }, Deno: {
  serve: (fn: typeof handler) => { handler = fn; },
  env: { get: (nom: string) => nom === "CONCIERGERIE_WEBHOOK_URL" ? undefined : ({
    IDN_OS_WEBHOOK_ENABLED: "false", INTERNAL_NOTIFICATION_EMAIL: ancienReglage,
    MAIL_FROM_EMAIL: "expediteur@example.invalid", INFOMANIAK_SMTP_PORT: "465" } as Record<string, string>)[nom] ?? "fixture" },
} });
globalThis.fetch = () => { throw new Error("Transport externe fermé"); };
console.log = () => {}; console.error = () => {};
const hooks = registerHooks({ resolve(specifier, context, next) {
  const source = specifier === "npm:nodemailer@6.9.16" ? `export default globalThis[Symbol.for('icare.demandes.deux.boites.test')].mail` :
    specifier === "https://esm.sh/@supabase/supabase-js@2.49.1" ? `export const createClient = () => globalThis[Symbol.for('icare.demandes.deux.boites.test')].sdk` : null;
  if (source) return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(source) };
  if (/^(?:https?:|npm:)/.test(specifier)) throw new Error("Import externe fermé");
  return next(specifier, context);
} });
after(() => {
  hooks.deregister(); Reflect.deleteProperty(globalThis, cle); globalThis.fetch = avantFetch;
  console.log = avantLog.log; console.error = avantLog.error;
  if (avantDeno) Object.defineProperty(globalThis, "Deno", avantDeno); else Reflect.deleteProperty(globalThis, "Deno");
});

const post = (corps: unknown) => new Request("https://site.invalid/f", { method: "POST", body: JSON.stringify(corps) });
const cas: { nom: string; module: string; requete: () => Request; accuse: boolean }[] = [
  { nom: "send-contact-lead", module: "send-contact-lead", accuse: true,
    requete: () => post({ type: "contact_general", email: demandeur, message: "Bonjour, ceci est un essai.", source_url: "/contact", language: "fr" }) },
  { nom: "send-practitioner-lead", module: "send-practitioner-lead", accuse: true,
    requete: () => post({ first_name: "Test", last_name: "Fictif", email: demandeur, phone: "0102030405", profession: "autre", city: "Bordeaux", lang: "fr" }) },
  { nom: "submit-demande-installation", module: "submit-demande-installation", accuse: true,
    requete: () => post({ profession_slug: "test", nom: "Test", email: demandeur, consentement_rgpd: true }) },
  { nom: "submit-demande-conciergerie", module: "submit-demande-conciergerie", accuse: true,
    requete: () => post({ prenom: "Test", nom: "Fictif", email: demandeur, message: "Message d'essai suffisamment long pour passer la validation.", consentement_rgpd: true }) },
  { nom: "verify-investor-token", module: "verify-investor-token", accuse: false,
    requete: () => new Request("https://site.invalid/f?token=" + "t".repeat(40)) },
];

for (const c of cas) {
  test(c.nom + " : notification interne aux deux boîtes, accusé au demandeur inchangé", async () => {
    await import(`../supabase/functions/${c.module}/index.ts`);
    messages.length = 0;
    const reponse = await handler(c.requete());
    assert.equal(reponse.status, 200);
    const internes = messages.filter(m => m.to !== demandeur);
    assert.equal(internes.length, 1, "une seule notification interne");
    assert.deepEqual({ to: internes[0].to, cc: internes[0].cc, bcc: internes[0].bcc }, { to: CONTACT, cc: FONDATEUR, bcc: undefined });
    const accuses = messages.filter(m => m.to === demandeur);
    assert.equal(accuses.length, c.accuse ? 1 : 0);
    for (const a of accuses) assert.equal(a.cc, undefined, "l'accusé n'a aucune copie interne");
    assert.ok(!messages.some(m => [m.to, m.cc].includes(ancienReglage)), "l'ancien réglage n'oriente plus rien");
  });
}
