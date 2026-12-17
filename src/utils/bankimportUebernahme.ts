/**
 * Übernahme importierter Buchungen in `zahlungen` — was angelegt wird und was das Protokoll festhält.
 *
 * Seit dem 17.12.2026 (docs/bankimport.md):
 *  - Vor dem Schreiben wird noch einmal gegen den Bestand geprüft, aber nur in den sicheren Stufen
 *    (gleicheAb mit nurSicher): Was der Mensch in der Prüfmaske freigegeben hat, wird nicht wieder verworfen;
 *    was inzwischen (zweiter Tab, Doppelklick) schon angelegt wurde, nicht noch einmal.
 *  - Jede neue Buchung trägt einen Importschlüssel mit der laufenden Nummer gleicher Zeilen in der ganzen Datei.
 *    Die Datenbank lehnt einen zweiten gleichen Schlüssel ab (eindeutiger Index) — die letzte Sicherung gegen
 *    doppelte Buchungen, auch bei gleichzeitigen Übernahmen.
 *  - Eine bestehende Buchung wird nie verändert. Bis dahin überschrieb die Übernahme Kategorie, Vertrag und Objekt
 *    einer gleichen Bestandsbuchung, wenn diese nicht schon einen Vertrag hatte — eine von Hand gesetzte
 *    Objektzuordnung oder Kategorie (außer „Nebenkosten“) ging dabei verloren.
 */
import {
  bestandsZeitraum,
  gleicheAb,
  importSchluessel,
  laufendeNummern,
  type AbgleichBuchung,
  type BestandsBuchung,
} from '../../supabase/functions/_shared/bankabgleich.ts';

export interface UebernahmeZeile extends AbgleichBuchung {
  /** Position in der CSV (von process-payments durchgereicht). */
  zeile?: number;
}

export interface UebernahmePlan<T> {
  /** schluessel null: ohne Dateipositionen keine verlässliche laufende Nummer — dann ohne Schlüssel anlegen. */
  einfuegen: Array<{ zeile: T; schluessel: string | null }>;
  schonVorhanden: Array<{ zeile: T; bestandId: string }>;
}

/** Zeitraum, für den vor dem Schreiben der Bestand geladen werden muss (Buchungstage der zu speichernden Zeilen). */
export function uebernahmeZeitraum(zuSpeichern: ReadonlyArray<AbgleichBuchung>) {
  return bestandsZeitraum(zuSpeichern, 0);
}

/**
 * Entscheidet je zu speichernder Zeile: anlegen (mit Importschlüssel) oder schon vorhanden.
 * `dateiZeilen` ist die ganze Datei in ihrer Reihenfolge — nur so trägt die zweite von zwei gleichen
 * Überweisungen die Nummer 2, auch wenn die erste schon im Bestand war und nicht mitgespeichert wird.
 * `ausgeschlossen`: Bestandsbuchungen, die process-payments schon einer Dateizeile zugeordnet hat.
 */
export async function planeUebernahme<T extends UebernahmeZeile>(
  dateiZeilen: ReadonlyArray<AbgleichBuchung>,
  zuSpeichern: ReadonlyArray<T>,
  bestand: ReadonlyArray<BestandsBuchung>,
  ausgeschlossen: ReadonlySet<string>
): Promise<UebernahmePlan<T>> {
  const mitPosition = zuSpeichern.every((z) => Number.isInteger(z.zeile) && (z.zeile as number) >= 0 && (z.zeile as number) < dateiZeilen.length);
  // Ohne Positionen (process-payments vor dem 17.12.2026, Datei nicht mehr im Speicher) kein Schlüssel: Nach der
  // Position in der Liste trüge die zweite von zwei gleichen Überweisungen die Nummer 1, wenn die erste schon im
  // Bestand ist — der Index lehnte sie dann als „schon vorhanden“ ab, eine echte Buchung ginge verloren (Review 17.12.)
  const nummernDatei = laufendeNummern(dateiZeilen);

  const frei = bestand.filter((b) => !ausgeschlossen.has(b.id));
  const abgleich = gleicheAb(zuSpeichern, frei, [], { nurSicher: true });

  const plan: UebernahmePlan<T> = { einfuegen: [], schonVorhanden: [] };
  for (const e of abgleich.zeilen) {
    const zeile = zuSpeichern[e.index];
    if (e.status === 'vorhanden' && e.bestandId) {
      plan.schonVorhanden.push({ zeile, bestandId: e.bestandId });
    } else {
      plan.einfuegen.push({
        zeile,
        schluessel: mitPosition ? await importSchluessel(zeile, nummernDatei[zeile.zeile as number]) : null,
      });
    }
  }
  return plan;
}

/** Ein Eintrag im Importprotokoll (csv_uploads.protokoll) — je Dateizeile genau einer. */
export interface ProtokollEintrag {
  /** Datenzeile der Datei ab 1 (erste Zeile nach dem Kopf), für lesbare und nicht lesbare Zeilen gleich gezählt. */
  zeile: number | null;
  status:
    | 'nicht_lesbar'
    | 'vorhanden'
    | 'vorhanden_abweichend'
    | 'unsicher_nicht_uebernommen'
    | 'gespeichert'
    | 'schon_vorhanden'
    | 'fehler';
  datum?: string;
  betrag?: number;
  zahlung_id?: string | null;
  bestand_id?: string | null;
  grund?: string;
  /** Nur für Zeilen, die nicht im Bestand stehen (sonst über zahlung_id/bestand_id auffindbar). */
  text?: string;
}

export type ProtokollZaehler = Record<ProtokollEintrag['status'], number>;

export function protokollZaehlen(eintraege: ReadonlyArray<ProtokollEintrag>): ProtokollZaehler {
  const z: ProtokollZaehler = {
    nicht_lesbar: 0,
    vorhanden: 0,
    vorhanden_abweichend: 0,
    unsicher_nicht_uebernommen: 0,
    gespeichert: 0,
    schon_vorhanden: 0,
    fehler: 0,
  };
  for (const e of eintraege) z[e.status]++;
  return z;
}

/** Kurztext einer Zeile fürs Protokoll, nur wo die Buchung sonst nirgends steht. */
export function protokollText(z: { empfaengername?: string | null; verwendungszweck?: string | null }): string {
  return [z.empfaengername, z.verwendungszweck].map((t) => (t ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ').slice(0, 120);
}

/**
 * Gleicher Importschlüssel schon im Bestand. Nur dieser Index zählt — eine andere Eindeutigkeitsverletzung ist ein
 * Fehler und darf nicht als „schon vorhanden“ verschwinden (Review 17.12.2026).
 */
export function istSchonVorhandenFehler(error: { code?: string; message?: string; details?: string } | null | undefined): boolean {
  if (error?.code !== '23505') return false;
  return /zahlungen_import_schluessel_eindeutig|import_schluessel/.test(`${error.message ?? ''} ${error.details ?? ''}`);
}
