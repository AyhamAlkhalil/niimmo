/**
 * Welche Mieter-Stammdaten der Vertrags-PDF-Dialog zurückschreibt (Abnahmeprüfung 30.11.2026, Befund 3.6).
 *
 * Bis dahin las der Dialog die Mieter-IDs beim Speichern mit einer zweiten Abfrage nach und ordnete sie über die
 * Listenposition den Mietern im Formular zu. Beide Abfragen sortierten nur nach `position` — und alle 36
 * Mehrpersonenverträge haben live `position` [1, 1]. Die Reihenfolge war damit nicht zugesichert: Anschrift und
 * Ausweisnummer des einen Mieters konnten beim anderen landen. Jetzt kommen die IDs aus derselben Abfrage wie die
 * Mieterdaten (`useMietvertragPdfDaten`, sortiert nach position und mieter_id) und werden mit ihnen zusammen gemerkt.
 */
import type { MieterDaten } from './typen';

export interface MieterRueckschreibung {
  mieterId: string;
  aenderung: {
    strasse: string | null;
    hausnummer: string | null;
    plz: string | null;
    ort: string | null;
    ausweisnummer: string | null;
  };
}

/**
 * Vergleicht die Mieter im Formular mit dem Stand beim Öffnen (`ausgang`) und liefert je geändertem Mieter die
 * Spalten für `mieter`, adressiert über die ID. Formular, Ausgangsstand und IDs stammen aus derselben Abfrage und
 * haben dieselbe Reihenfolge; der Dialog fügt keine Mieter hinzu und sortiert nicht um. Passt die Länge nicht, wird
 * nichts geschrieben — lieber kein Rückschreiben als eines beim falschen Mieter.
 */
export function mieterRueckschreibungen(
  entwurf: readonly MieterDaten[],
  ausgang: readonly MieterDaten[],
  mieterIds: readonly string[]
): MieterRueckschreibung[] {
  if (entwurf.length !== mieterIds.length || ausgang.length !== mieterIds.length) {
    throw new Error('Die Mieter im Formular passen nicht mehr zum geladenen Vertrag. Bitte den Dialog schließen und neu öffnen.');
  }
  return entwurf.flatMap((m, i) => {
    const alt = ausgang[i];
    const geaendert =
      m.strasse !== alt.strasse ||
      m.hausnummer !== alt.hausnummer ||
      m.plz !== alt.plz ||
      m.ort !== alt.ort ||
      (m.ausweisnummer ?? null) !== (alt.ausweisnummer ?? null);
    if (!geaendert || !mieterIds[i]) return [];
    return [
      {
        mieterId: mieterIds[i],
        aenderung: {
          strasse: m.strasse,
          hausnummer: m.hausnummer,
          plz: m.plz,
          ort: m.ort,
          // Besprechung 12.11.2026 — Firmen haben keine
          ausweisnummer: m.istUnternehmen ? null : m.ausweisnummer?.trim() || null,
        },
      },
    ];
  });
}
