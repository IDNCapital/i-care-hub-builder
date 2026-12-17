// Destinataires des notifications internes d'une demande reçue sur www.i-ca.re.
// Décision 659dbab5 du 15/12/2026 : chaque demande, quel que soit le formulaire,
// arrive dans contact@i-ca.re (Isabelle et Jazmin) ET dans n.idelot@idn-capital.fr.
// Une seule liste commune aux cinq fonctions Edge : plus aucune adresse écrite
// dans une fonction, plus aucune dépendance à un secret pour choisir les boîtes.
// Le réglage INTERNAL_NOTIFICATION_EMAIL n'est plus lu.
// Les accusés envoyés au demandeur ne passent pas par ce module.

export const CONTACT_MAILBOX = "contact@i-ca.re";
export const FOUNDER_MAILBOX = "n.idelot@idn-capital.fr";

// Liste commune, dans l'ordre d'affichage : le premier est le destinataire direct, les suivants sont en copie.
export const INTERNAL_NOTIFICATION_MAILBOXES: readonly string[] = [CONTACT_MAILBOX, FOUNDER_MAILBOX];

const MAILBOX = /^[^\s@,;:<>()"\\]+@[^\s@,;:<>()"\\]+$/;

// Retire les doublons sans tenir compte de la casse ni des espaces, garde le premier rang
// et refuse toute entrée qui n'est pas une boîte unique (pas de liste, pas de nom affiché).
export function uniqueMailboxes(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of list) {
    const mailbox = raw.trim();
    if (!MAILBOX.test(mailbox)) throw new Error("notification_destinataire_unique_requis");
    const key = mailbox.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(key);
  }
  return result;
}

// Champs to et cc d'un message nodemailer. Le reçu SMTP (installationDeliveryReceipt)
// contrôle chacune de ces deux boîtes, jamais une chaîne contenant une liste.
export function internalRecipients(
  list: readonly string[] = INTERNAL_NOTIFICATION_MAILBOXES,
): { to: string; cc?: string } {
  const [to, cc, ...reste] = uniqueMailboxes(list);
  if (!to || reste.length) throw new Error("notification_destinataires_deux_boites_attendus");
  return cc === undefined ? { to } : { to, cc };
}
