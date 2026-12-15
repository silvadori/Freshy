/**
 * Prénom affiché dans la salutation, depuis le compte Google :
 * premier mot du displayName, sinon partie de l'e-mail avant le @.
 * Renvoie une chaîne vide si rien d'exploitable.
 */
export function firstNameFromUser(
  user: { displayName?: string | null; email?: string | null } | null | undefined
): string {
  if (!user) return '';
  const displayName = user.displayName?.trim();
  if (displayName) {
    const first = displayName.split(/\s+/)[0]?.trim();
    if (first) return first;
  }
  const email = user.email?.trim();
  if (email) {
    const local = email.split('@')[0]?.trim();
    if (local) return local;
  }
  return '';
}

/** « Bonjour Younes » le jour, « Bonsoir Younes » le soir et la nuit. */
export function greetingFor(firstName: string, date: Date = new Date()): string {
  const hour = date.getHours();
  const base = hour >= 18 || hour < 5 ? 'Bonsoir' : 'Bonjour';
  const name = firstName.trim();
  return name ? `${base} ${name}` : base;
}
