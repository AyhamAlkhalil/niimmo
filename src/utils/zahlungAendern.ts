/**
 * Änderung an genau einer Zahlung prüfen (Abnahmeprüfung 30.11.2026, 3.8).
 *
 * Ein UPDATE, das keine Zeile trifft — die Zahlung wurde inzwischen gelöscht, aufgeteilt (neue ids) oder RLS
 * verweigert es —, meldet PostgREST ohne Fehler. Zuordnen, Kategorie ändern und Zuordnung aufheben meldeten dann
 * „erfolgreich“, obwohl nichts geändert war. Deshalb schreiben sie mit `.select('id')` und prüfen die Trefferzahl.
 */
export const ZAHLUNG_VERALTET_MELDUNG = 'Die Zahlung wurde inzwischen geändert oder gelöscht – bitte neu laden.';

/** Wirft den Datenbankfehler oder, wenn nicht genau eine Zeile geändert wurde, die Meldung oben. */
export function pruefeEineZahlungGeaendert(antwort: { data: readonly unknown[] | null; error: unknown }): void {
  if (antwort.error) throw antwort.error;
  if (!Array.isArray(antwort.data) || antwort.data.length !== 1) throw new Error(ZAHLUNG_VERALTET_MELDUNG);
}
