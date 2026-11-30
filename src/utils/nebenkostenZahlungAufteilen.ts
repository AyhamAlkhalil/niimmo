/**
 * Schreibzeilen des Dialogs „Zahlung aufteilen“ (NebenkostenSplitDialog) für die RPC kostenpositionen_zahlung_speichern.
 *
 * Abnahmeprüfung 30.11.2026, Befund 2.5: Der Dialog schrieb bisher Position für Position; nach einem Teilfehler legte
 * der zweite Klick die schon gespeicherten Positionen noch einmal an. Jetzt geht alles in einer Transaktion, und eine
 * neue Position trägt die ID ihrer Dialogzeile — auch ein wiederholter Aufruf legt sie nicht doppelt an.
 *
 * Befund 3.4: Beträge werden über leseEuroBetrag gelesen. „1.200“ wurde mit parseFloat still zu 1,20 €.
 */
import { leseEuroBetrag } from './euroBetrag';

export interface AufteilungsEingabe {
  /** Zufällige ID der Dialogzeile — wird zur ID einer neuen Position */
  id: string;
  kategorieId: string;
  betrag: string;
  zeitraumVon: string;
  zeitraumBis: string;
  bezeichnung: string;
  existingPositionId?: string;
}

export interface KostenpositionZumSpeichern {
  id: string;
  nebenkostenart_id: string;
  gesamtbetrag: number;
  zeitraum_von: string;
  zeitraum_bis: string;
  bezeichnung: string;
  ist_umlagefaehig: boolean;
  quelle: 'manuell' | 'zahlung';
}

/** Betrag einer Zeile ohne Vorzeichen; null, wenn leer, mehrdeutig („1.200“), negativ oder 0. */
export function zeilenBetrag(text: string): number | null {
  const betrag = leseEuroBetrag(text);
  return typeof betrag === 'number' && betrag > 0 ? betrag : null;
}

/** Summe der lesbaren Beträge (für Fortschritt und Rest). */
export function summeZeilen(zeilen: readonly Pick<AufteilungsEingabe, 'betrag'>[]): number {
  return zeilen.reduce((summe, z) => summe + (zeilenBetrag(z.betrag) ?? 0), 0);
}

/**
 * Bestehende Positionen der Zahlung, die im Dialog entfernt wurden. Behalten wird jede Position, die eine Zeile
 * trägt — über existingPositionId oder, bei einer neu angelegten, über die ID der Zeile selbst: Ging die Antwort eines
 * ersten Speicherns verloren und liegt die Position inzwischen in den bestehenden, darf ein zweiter Klick sie nicht
 * löschen (Review 30.11.2026).
 */
export function zuLoeschendePositionen(
  bestehendeIds: readonly string[],
  zeilen: readonly Pick<AufteilungsEingabe, 'id' | 'existingPositionId'>[]
): string[] {
  const behalten = new Set(zeilen.flatMap((z) => [z.existingPositionId, z.id]).filter(Boolean));
  return bestehendeIds.filter((id) => !behalten.has(id));
}

/**
 * Zeilen für die RPC. `artIdJeKategorie` enthält die Nebenkostenart je Kategorie (vorher angelegt), `kategorien`
 * Name und Umlagefähigkeit. Eine Gutschrift wird negativ gespeichert (vorzeichen −1).
 */
export function positionenZumSpeichern(
  zeilen: readonly AufteilungsEingabe[],
  artIdJeKategorie: ReadonlyMap<string, string>,
  kategorien: (kategorieId: string) => { name: string; umlagefaehig: boolean } | undefined,
  vorzeichen: 1 | -1,
  istManuell: boolean
): KostenpositionZumSpeichern[] {
  return zeilen.map((zeile) => {
    const kategorie = kategorien(zeile.kategorieId);
    const artId = artIdJeKategorie.get(zeile.kategorieId);
    const betrag = zeilenBetrag(zeile.betrag);
    if (!kategorie || !artId || betrag === null) {
      throw new Error('Eine Position ist unvollständig: Kategorie und einen eindeutigen Betrag angeben.');
    }
    return {
      id: zeile.existingPositionId ?? zeile.id,
      nebenkostenart_id: artId,
      gesamtbetrag: vorzeichen * betrag,
      zeitraum_von: zeile.zeitraumVon,
      zeitraum_bis: zeile.zeitraumBis,
      bezeichnung: zeile.bezeichnung || kategorie.name,
      ist_umlagefaehig: kategorie.umlagefaehig,
      quelle: istManuell ? 'manuell' : 'zahlung',
    };
  });
}
