/**
 * Test de supabase/functions/_shared/notificationRecipients.ts, exécuté avec
 * `node --experimental-strip-types tests/notification-recipients.test.mts`.
 */
import assert from "node:assert/strict";
import {
  CONTACT_MAILBOX,
  FOUNDER_MAILBOX,
  INTERNAL_NOTIFICATION_MAILBOXES,
  internalRecipients,
  uniqueMailboxes,
} from "../supabase/functions/_shared/notificationRecipients.ts";

// La liste commune est exactement celle de la décision du 15/12/2026.
assert.deepEqual([...INTERNAL_NOTIFICATION_MAILBOXES], ["contact@i-ca.re", "n.idelot@idn-capital.fr"]);
assert.equal(CONTACT_MAILBOX, "contact@i-ca.re");
assert.equal(FOUNDER_MAILBOX, "n.idelot@idn-capital.fr");
assert.deepEqual(internalRecipients(), { to: "contact@i-ca.re", cc: "n.idelot@idn-capital.fr" });

// Sans doublon quand deux adresses coïncident, casse et espaces compris.
assert.deepEqual(uniqueMailboxes(["a@example.invalid", " A@Example.INVALID ", "b@example.invalid"]), ["a@example.invalid", "b@example.invalid"]);
assert.deepEqual(internalRecipients(["Contact@I-CA.re", "contact@i-ca.re"]), { to: "contact@i-ca.re" });
assert.deepEqual(internalRecipients(["contact@i-ca.re", "n.idelot@idn-capital.fr", "CONTACT@i-ca.re"]), { to: "contact@i-ca.re", cc: "n.idelot@idn-capital.fr" });

// Une entrée n'est jamais une liste ni un nom affiché.
for (const mauvaise of ["a@example.invalid, b@example.invalid", "A <a@example.invalid>", "a@example.invalid;b@example.invalid", "", "sans-arobase", "a@b@c"]) {
  assert.throws(() => uniqueMailboxes([mauvaise]), /notification_destinataire_unique_requis/);
}
// Plus de deux boîtes distinctes ne tiennent pas dans to et cc : refus net, pas de troncature.
assert.throws(() => internalRecipients(["a@example.invalid", "b@example.invalid", "c@example.invalid"]), /notification_destinataires_deux_boites_attendus/);
assert.throws(() => internalRecipients([]), /notification_destinataires_deux_boites_attendus/);
console.log("notification-recipients : ok");
