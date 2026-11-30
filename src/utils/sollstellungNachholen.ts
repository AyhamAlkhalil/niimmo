/**
 * Forderungen seit Mietbeginn beim Erfassen eines Vertrags (RPC `mietforderungen_nachholen`).
 *
 * Abnahmeprüfung 30.11.2026 (3.1): Ein nachträglich erfasster, schon beendeter Vertrag (Beginn 01.03.2025, Ende
 * 31.08.2026) bekam keine einzige Forderung, die Direkterfassung meldete trotzdem „✅ erfolgreich erstellt“. Seit
 * Migration 20261130130000 stellt die Funktion auch beendete Verträge bis zum Ende soll; die Meldung nennt jetzt die
 * Zahl der angelegten Monate und warnt, wenn weniger entstanden sind als erwartet.
 */

/** Erster Monat, ab dem Forderungen in dieser Datenbank stehen (wie in `mietforderungen_nachholen`). */
export const SOLLSTELLUNG_AB = '2025-01';

function monatIndex(isoMonat: string): number {
  const [jahr, monat] = isoMonat.split('-').map(Number);
  return jahr * 12 + (monat - 1);
}

const IST_DATUM = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Monate, für die `mietforderungen_nachholen` eine Monatsmiete anlegt: ab dem Monat des Mietbeginns (frühestens
 * 01/2025) bis zum laufenden Monat, höchstens bis zum Monat des Vertragsendes. `heute` ist der Berliner Kalendertag.
 */
export function nachzuholendeMonate(
  mietbeginn: string | null | undefined,
  vertragsende: string | null | undefined,
  heute: string
): number {
  if (!mietbeginn || !IST_DATUM.test(mietbeginn) || !IST_DATUM.test(heute)) return 0;
  const von = Math.max(monatIndex(mietbeginn.slice(0, 7)), monatIndex(SOLLSTELLUNG_AB));
  let bis = monatIndex(heute.slice(0, 7));
  if (vertragsende && IST_DATUM.test(vertragsende)) bis = Math.min(bis, monatIndex(vertragsende.slice(0, 7)));
  return Math.max(0, bis - von + 1);
}

/** „1 Monatsmiete“ / „18 Monatsmieten“ */
export function monatsmietenText(anzahl: number): string {
  return `${anzahl} Monatsmiete${anzahl === 1 ? '' : 'n'}`;
}

/**
 * Hinweis, wenn weniger Monatsmieten angelegt wurden als nach Beginn und Ende zu erwarten — sonst `null`.
 * Bei einem neu erfassten Vertrag gibt es nichts, was die Funktion überspringen dürfte.
 */
export function nachholHinweis(angelegt: number | null | undefined, erwartet: number): string | null {
  const anzahl = typeof angelegt === 'number' && Number.isFinite(angelegt) ? angelegt : 0;
  if (erwartet <= 0 || anzahl >= erwartet) return null;
  return anzahl === 0
    ? `Für die ${monatsmietenText(erwartet)} seit Mietbeginn wurde keine Forderung angelegt — bitte in der Vertragsansicht prüfen.`
    : `Nur ${anzahl} von ${monatsmietenText(erwartet)} seit Mietbeginn wurden als Forderung angelegt — bitte in der Vertragsansicht prüfen.`;
}

/** Teil der Erfolgsmeldung zu den Forderungen. */
export function nachholErfolgText(angelegt: number | null | undefined): string {
  const anzahl = typeof angelegt === 'number' && Number.isFinite(angelegt) ? angelegt : 0;
  return anzahl > 0
    ? `${monatsmietenText(anzahl)} seit Mietbeginn als Forderung angelegt.`
    : 'Die Monatsmieten entstehen ab Mietbeginn mit der monatlichen Sollstellung.';
}
