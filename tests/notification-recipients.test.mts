/**
 * Test de supabase/functions/_shared/notificationRecipients.ts, exécuté avec
 * `node --experimental-strip-types tests/notification-recipients.test.mts`.
 */
import assert from "node:assert/strict";
import { buildInternalRecipients } from "../supabase/functions/_shared/notificationRecipients.ts";

assert.deepEqual(buildInternalRecipients("n.idelot@idn-capital.fr", "contact@i-ca.re"), { to: "n.idelot@idn-capital.fr", cc: "contact@i-ca.re" });
assert.deepEqual(buildInternalRecipients("Contact@I-CA.re", "contact@i-ca.re"), { to: "Contact@I-CA.re" });
assert.deepEqual(buildInternalRecipients(undefined, "contact@i-ca.re"), { to: "contact@i-ca.re" });
assert.deepEqual(buildInternalRecipients("", "no-reply@i-ca.re"), { to: "no-reply@i-ca.re", cc: "contact@i-ca.re" });
assert.deepEqual(buildInternalRecipients(null, null), { to: "contact@i-ca.re" });
const interne = "reception@example.invalid";
const affiche = '"Accueil, équipe" <reception@example.invalid>';
assert.deepEqual(buildInternalRecipients(affiche, null), { to: affiche, cc: "contact@i-ca.re" });
assert.deepEqual(buildInternalRecipients("Accueil <CONTACT@I-CA.RE>", null), { to: "Accueil <CONTACT@I-CA.RE>" });
assert.deepEqual(buildInternalRecipients("  ", interne), { to: interne, cc: "contact@i-ca.re" });

const envoyes: { to: string; cc?: string }[] = [];
const transport = { sendMail: (options: { to: string; cc?: string }) => envoyes.push(options) };
const notifier = (option: string | null, repli: string | null = null) =>
  transport.sendMail(buildInternalRecipients(option, repli));
for (const liste of [
  "a@example.invalid, b@example.invalid",
  "A <a@example.invalid>; B <b@example.invalid>",
  "Équipe: a@example.invalid, b@example.invalid;",
]) {
  assert.throws(() => notifier(liste), /notification_destinataire_unique_requis/);
  assert.throws(() => notifier(null, liste), /notification_destinataire_unique_requis/);
}
assert.equal(envoyes.length, 0);
notifier(affiche);
assert.deepEqual(envoyes, [{ to: affiche, cc: "contact@i-ca.re" }]);
console.log("notification-recipients : ok");
