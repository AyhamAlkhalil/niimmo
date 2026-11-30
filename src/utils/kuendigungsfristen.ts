/**
 * Kündigungsfristen für die App. Die Regeln liegen seit dem 30.11.2026 in
 * `supabase/functions/_shared/kuendigungsfristen.ts`, damit der MCP-Server (kuendigung_erfassen) dieselbe Prüfung
 * rechnet wie Kündigungsdialog und Kündigungsbestätigung (Abnahmeprüfung 30.11.2026, Befunde 1.2 und 1.8).
 */
export {
  abweichendeFristMoeglich,
  datumText,
  dritterWerktag,
  feiertageNiedersachsen,
  fruehestesVertragsende,
  istIsoTag,
  istKuendigungstermin,
  istWerktag,
  karenzEnde,
  mietartFuerFrist,
  monatsende,
  naechsterKuendigungstermin,
  ostersonntag,
  pruefeVertragsende,
  RECHTSGRUNDLAGE,
  tagPlusTage,
  type EndePruefung,
  type FristEingabe,
  type FristErgebnis,
  type FristKuendigungsart,
  type Kuendigender,
  type Mietart,
} from '../../supabase/functions/_shared/kuendigungsfristen.ts';
import {
  abweichendeFristMoeglich as abweichendeFristMoeglichIntern,
  type FristKuendigungsart,
  type Mietart,
} from '../../supabase/functions/_shared/kuendigungsfristen.ts';

/**
 * Überlassung der Mietsache für die Verlängerung der Vermieterfrist (§ 573c Abs. 1 S. 2 BGB): die Übergabe, sonst
 * der Mietbeginn. `uebergabe_datum` ist am 30.11.2026 bei keinem Vertrag gesetzt.
 */
export function ueberlassungsbeginn(vertrag: { uebergabe_datum?: string | null; start_datum?: string | null }): string | null {
  return (vertrag.uebergabe_datum || vertrag.start_datum || null)?.slice(0, 10) ?? null;
}

/**
 * Vorgabe für ein Datumsfeld, das einer berechneten Größe folgt (frühestes Vertragsende): Es zieht nach, solange es
 * leer ist oder noch der bisherigen Vorgabe entspricht; ein eigens eingetragenes Datum bleibt.
 */
export function folgtVorgabe(aktuell: string, bisherigeVorgabe: string | null, neueVorgabe: string | null): string {
  if (!neueVorgabe) return aktuell;
  return !aktuell || aktuell === bisherigeVorgabe ? neueVorgabe : aktuell;
}

/**
 * Art einer Mieterkündigung im Dialog (Review 30.11.2026): ordentlich oder Sonderkündigung mit gesetzlicher Frist
 * (§ 561 nach einer Mieterhöhung, § 540 Abs. 1 S. 2 bei verweigerter Untervermietung). Die Sonderkündigung rechnet mit
 * der Grundfrist (§ 573d Abs. 2 BGB) und ohne Kündigungsverzicht.
 */
export type MieterKuendigungsart = 'ordentlich' | 'sonderkuendigung';

export function fristArtDerMieterkuendigung(art: MieterKuendigungsart | null | undefined): FristKuendigungsart {
  return art === 'sonderkuendigung' ? 'ausserordentlich_mit_frist' : 'ordentlich';
}

/**
 * Wie ein Ende vor dem errechneten ausdrücklich bestätigt wurde: 'einvernehmlich' (Aufhebung, der Brief erklärt das
 * Einverständnis) oder 'frist' (vertraglich bzw. gesetzlich abweichende Frist, der Brief bleibt neutral).
 */
export type FristAbweichung = 'einvernehmlich' | 'frist';

/** Trägt die Bestätigung? Eine abweichende Frist nur, wo sie möglich ist (abweichendeFristMoeglich). */
export function abweichungTraegt(
  abweichung: FristAbweichung | null | undefined,
  mietart: Mietart,
  art: FristKuendigungsart,
): boolean {
  if (abweichung === 'einvernehmlich') return true;
  return abweichung === 'frist' && abweichendeFristMoeglichIntern(mietart, art);
}

/** Text der Bestätigung „abweichende Frist“ je nach Grund */
export function abweichendeFristText(mietart: Mietart, art: FristKuendigungsart): string {
  return mietart !== 'wohnraum'
    ? 'Der Mietvertrag sieht eine andere Kündigungsfrist vor (§ 580a BGB ist abdingbar).'
    : 'Es gilt eine gesetzliche Sonderfrist, etwa § 561 BGB nach einer Mieterhöhung (zum Ablauf des übernächsten Monats).';
}

/** Name der Mietart für Hinweise im Dialog */
export const MIETART_TEXT = {
  wohnraum: 'Wohnraum',
  geschaeftsraum: 'Geschäftsraum',
  garage_stellplatz: 'Garage oder Stellplatz',
} as const;
