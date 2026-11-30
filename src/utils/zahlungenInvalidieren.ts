import type { QueryClient } from '@tanstack/react-query';

/**
 * Alle Ansichten, die Zahlungen oder daraus Abgeleitetes zeigen — nach jeder Änderung an einer Zahlung neu laden.
 *
 * Abnahmeprüfung 30.11.2026 (3.8): Zuordnung, Kategorie und Aufteilung luden je eine eigene, unvollständige Liste
 * neu. Die Übersicht im Zahlungsarbeitsplatz (`zahlungen-overview`, 2 Minuten frisch gehalten) zeigte nach dem
 * Zuordnen noch den alten Stand, das Aufteilen erneuerte die Vertragsansicht wegen des Tippfehlers
 * `mietvertrag-details` nie, und `zahlungen`/`immobilien-zahlungen` gibt es als Abfrage gar nicht.
 *
 * Die Schlüssel sind die tatsächlich vergebenen (`useQuery` im Code, Stand 30.11.2026); invalidiert wird jeweils der
 * Präfix, also für alle Verträge und Objekte. Nur aktive Abfragen laden sofort neu, der Rest beim nächsten Öffnen.
 */
export const ZAHLUNGS_ANSICHTEN: readonly (readonly string[])[] = [
  // Zahlungsarbeitsplatz: Übersicht und Reiter „Nicht zugeordnet“ (PaymentManagement, ZahlungenUebersicht)
  ['zahlungen-overview'],
  ['unassigned-payments'],
  ['last-upload-payments'],
  // Vertrag: Zahlungen, Forderungen (eine Rücklastschrift legt per Trigger eine Gebühr an), Kaution-Ist und
  // Einheitskarten (useMietvertragData, LinkedContractsTimeline, ImmobilienDetail)
  ['zahlungen-detail'],
  ['mietforderungen'],
  ['mietvertrag-detail'],
  // Rückstände, Auswertung, Prüfhinweise
  ['rueckstaende'],
  ['zahlungen-analytics'],
  ['zahlungs-anomalien'],
  // Nebenkosten: Zahlungen mit Objektbezug (NebenkostenArbeitsplatz, useNebenkostenDaten)
  ['unzugeordnete-nebenkosten'],
  ['zugeordnete-nebenkosten'],
  ['immobilie-nebenkosten-zahlungen'],
  // Darlehen: Buchungen nach Kontonummer (useObjektDarlehen, DarlehenVerwaltung)
  ['darlehen-buchungen'],
  ['darlehen_zahlungen_iban'],
];

/** Lädt alle Zahlungsansichten neu. Scheitert eine, laufen die anderen trotzdem (allSettled). */
export function zahlungenInvalidieren(queryClient: Pick<QueryClient, 'invalidateQueries'>): Promise<unknown> {
  return Promise.allSettled(
    ZAHLUNGS_ANSICHTEN.map((queryKey) => queryClient.invalidateQueries({ queryKey: [...queryKey] }))
  );
}
