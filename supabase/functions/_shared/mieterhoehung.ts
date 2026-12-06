// Regeln zur Mieterhöhung, die App (über src/utils/mieterhoehungRegeln.ts) und MCP-Server (Edge Function mcp, seit
// 16.11.2026) teilen. Ohne Bibliotheksimporte, damit Vite und Deno die Datei gleich laden. Seit 06.12.2026 auch Zugang,
// Wirksamkeit, Kappungsgrenze und offene Vorgänge (vorher nur in src/utils): Claude erstellt das Erhöhungsverlangen.

import { indexWirksamAb } from './indexmiete.ts';

/** § 558 Abs. 3 Satz 1 BGB — Regelfall: höchstens 20 % in drei Jahren. */
export const KAPPUNGSGRENZE_REGEL_PROZENT = 20;

/**
 * § 558 Abs. 3 Satz 2 BGB — in Gebieten mit angespanntem Wohnungsmarkt,
 * die eine Landesverordnung ausweist: höchstens 15 % in drei Jahren.
 */
export const KAPPUNGSGRENZE_ANGESPANNT_PROZENT = 15;

/** § 558 Abs. 1 BGB — die Miete muss 15 Monate unverändert gewesen sein. */
export const SPERRFRIST_MONATE = 15;

/**
 * § 558b Abs. 2 BGB — der Mieter hat bis zum Ende des zweiten Monats nach
 * Zugang Zeit zu überlegen; erst danach wird die Erhöhung fällig.
 */
export const UEBERLEGUNGSFRIST_MONATE = 2;

/** Postlaufzeit, mit der ein Schreiben als zugegangen gilt — wie POST_ZUGANG_TAGE der Mahnung (mahnungVersand.ts) */
const POST_ZUGANG_TAGE = 3;

/** Mehr als so viele Tage zwischen Schreiben und Zugang sind fast sicher ein Tippfehler */
export const ZUGANG_HOECHSTENS_TAGE = 60;

const zwei = (n: number) => String(n).padStart(2, '0');
const isoAusUtc = (d: Date) => `${d.getUTCFullYear()}-${zwei(d.getUTCMonth() + 1)}-${zwei(d.getUTCDate())}`;
const deutsch = (iso: string) => iso.slice(0, 10).split('-').reverse().join('.');

function tagPlus(isoTag: string, tage: number): string {
  const [jahr, monat, tag] = isoTag.split('-').map(Number);
  return isoAusUtc(new Date(Date.UTC(jahr, monat - 1, tag + tage, 12)));
}

function tageZwischen(vonIso: string, bisIso: string): number {
  const ms = (iso: string) => {
    const [jahr, monat, tag] = iso.split('-').map(Number);
    return Date.UTC(jahr, monat - 1, tag);
  };
  return Math.round((ms(bisIso) - ms(vonIso)) / 86_400_000);
}

function istKalendertag(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [j, m, t] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(j, m - 1, t));
  return d.getUTCFullYear() === j && d.getUTCMonth() === m - 1 && d.getUTCDate() === t;
}

export function kappungsgrenzeProzent(istAngespannterMarkt: boolean): number {
  return istAngespannterMarkt ? KAPPUNGSGRENZE_ANGESPANNT_PROZENT : KAPPUNGSGRENZE_REGEL_PROZENT;
}

/** Höchstbetrag, auf den die Kaltmiete angehoben werden darf. */
export function maximaleKaltmiete(aktuelleKaltmiete: number, istAngespannterMarkt: boolean): number {
  const grenze = kappungsgrenzeProzent(istAngespannterMarkt);
  // Auf den Cent abgerundet: kaufmännisch gerundet lag die angezeigte Grenze bei 446,13 € (→ 535,36 statt 535,35 €)
  // einen Cent darüber, und ein Verlangen in dieser Höhe wäre insoweit unwirksam (Prüfung 29.10.2026)
  return Math.floor((Math.round(aktuelleKaltmiete * 100) * (100 + grenze)) / 100 + 1e-9) / 100;
}

/*
 * Zugang statt Speichertag (Abnahmeprüfung 30.11.2026, Befund 1.6): Der Dialog rechnete wirksam_ab bis dahin aus dem
 * Tag des Speicherns. Gespeichert am 30.11., per Post zugegangen am 02.12. → App 01.02.2027, richtig 01.03.2027 — der
 * Nachtlauf hob einen Monat zu früh an, die Differenz wurde Rückstand und gemahnt. Maßgeblich ist der Zugang beim Mieter
 * (§ 558b Abs. 1 BGB); vor der Zustimmung lässt er sich korrigieren.
 */

/**
 * Vorgabe für den Zugang eines Schreibens: Briefdatum plus drei Tage Postlaufzeit — dieselbe Annahme wie beim
 * Postversand der Mahnung (mahnungVersand.ts, POST_ZUGANG_TAGE). Bei Übergabe durch Boten trägt der Nutzer den Tag ein.
 */
export function zugangVorgabe(briefdatumIso: string): string {
  return tagPlus(briefdatumIso.slice(0, 10), POST_ZUGANG_TAGE);
}

/**
 * wirksam_ab aus dem Zugang (JJJJ-MM-TT): beim Verlangen nach § 558 der Beginn des dritten Kalendermonats nach Zugang
 * (§ 558b Abs. 1 BGB: Ablauf des zweiten Kalendermonats), bei einer Indexanpassung der übernächste Monat (§ 557b Abs. 3
 * BGB, indexWirksamAb — dieselbe Regel wie im Indexmiete-Rechner). Zugang im März → Juni.
 */
export function wirksamAbAusZugang(zugangIso: string, begruendungsart?: string | null): string {
  if (begruendungsart === 'index') return indexWirksamAb(zugangIso.slice(0, 10));
  const [jahr, monat] = zugangIso.slice(0, 10).split('-').map(Number);
  return isoAusUtc(new Date(Date.UTC(jahr, monat - 1 + UEBERLEGUNGSFRIST_MONATE + 1, 1)));
}

/**
 * Prüft einen Zugang gegen das Datum des Schreibens: nicht davor, höchstens 60 Tage danach; mit `spaetestens` (heute)
 * auch nicht in der Zukunft — für den tatsächlichen Zugang beim Erfassen der Zustimmung. null heißt in Ordnung.
 */
export function zugangFehler(zugangIso: string, briefdatumIso: string, spaetestens?: string): string | null {
  if (!zugangIso) return 'Bitte angeben, wann das Schreiben dem Mieter zugeht.';
  if (!istKalendertag(zugangIso)) return 'Der Zugang ist kein gültiges Datum.';
  const brief = briefdatumIso.slice(0, 10);
  if (zugangIso < brief) return `Der Zugang kann nicht vor dem Schreiben vom ${deutsch(brief)} liegen.`;
  if (spaetestens && zugangIso > spaetestens) return 'Der Zugang liegt in der Zukunft.';
  if (tageZwischen(brief, zugangIso) > ZUGANG_HOECHSTENS_TAGE) {
    return `Der Zugang liegt mehr als ${ZUGANG_HOECHSTENS_TAGE} Tage nach dem Schreiben vom ${deutsch(brief)} — bitte prüfen.`;
  }
  return null;
}

/** Vorgänge, die als vereinbarte Erhöhung zählen: übernommen ('wirksam') oder zugestimmt und noch offen. */
const ZAEHLT_ALS_ERHOEHUNG = new Set(['wirksam', 'zugestimmt']);

/**
 * Ausgangsmiete der Kappungsgrenze (§ 558 Abs. 3 BGB): die Miete drei Jahre vor dem Wirksamwerden.
 * Bis zum 27.10.2026 rechnete der Dialog von der heutigen Miete: 500 € → 550 € (vor einem Jahr) →
 * angeboten wurden bis 660 € statt 600 €. Gibt es im Fenster eine gespeicherte, wirksame Erhöhung,
 * ist deren alte Miete die Basis. Steht nur ein Datum der letzten Erhöhung im Fenster (ohne Vorgang),
 * ist die Basis unbekannt: dann die heutige Miete mit sicher = false, der Dialog warnt.
 */
export function kappungsBasis(
  aktuelleKaltmiete: number,
  wirksamAbIso: string,
  letzteErhoehungAm: string | null | undefined,
  erhoehungen: ReadonlyArray<{ wirksam_ab: string | null; alte_kaltmiete: number | string | null; status?: string | null }>
): { betrag: number; sicher: boolean } {
  const [j, m, t] = wirksamAbIso.split('-').map(Number);
  const fensterBeginn = isoAusUtc(new Date(Date.UTC(j - 3, m - 1, t)));
  // Seit 28.10.2026 zählt auch eine zugestimmte, noch nicht übernommene Erhöhung: Sie ist vereinbart,
  // und ihre alte Miete ist ebenso die Ausgangsmiete im Fenster (sonst würde zweimal erhöht).
  const imFenster = erhoehungen
    .filter((e) => ZAEHLT_ALS_ERHOEHUNG.has(e.status ?? 'wirksam') && e.wirksam_ab && e.wirksam_ab.slice(0, 10) > fensterBeginn && e.alte_kaltmiete !== null)
    .sort((a, b) => (a.wirksam_ab as string).localeCompare(b.wirksam_ab as string));
  if (imFenster.length > 0) return { betrag: Number(imFenster[0].alte_kaltmiete), sicher: true };
  if (letzteErhoehungAm && letzteErhoehungAm.slice(0, 10) > fensterBeginn) return { betrag: aktuelleKaltmiete, sicher: false };
  return { betrag: aktuelleKaltmiete, sicher: true };
}

export interface ErhoehungsVorgang {
  id: string;
  verlangt_am: string | null;
  wirksam_ab: string | null;
  alte_kaltmiete: number | string | null;
  alte_betriebskosten?: number | string | null;
  neue_kaltmiete: number | string | null;
  neue_betriebskosten: number | string | null;
  status: string | null;
  zugestimmt_am?: string | null;
  /** 'index' seit 30.11.2026: Anpassung nach § 557b BGB, auch an einem Indexvertrag möglich */
  begruendungsart?: string | null;
}

/**
 * Das offene Erhöhungsverlangen eines Vertrags: der jüngste Vorgang mit Status `verlangt`.
 *
 * Bis zum 28.10.2026 hieß es nach dem Speichern „Sobald der Mieter zustimmt, hier erneut öffnen und
 * den Haken setzen“. Das erzeugte ein zweites Schreiben mit heutigem Datum und einen zweiten Vorgang;
 * wirksam_ab und letzte_mieterhoehung_am zählten ab der Zustimmung statt ab dem Verlangen, und der
 * alte Vorgang blieb für immer `verlangt`. Der Dialog bietet stattdessen an, die Zustimmung zu diesem
 * Verlangen zu erfassen.
 */
export function offenesVerlangen<T extends ErhoehungsVorgang>(erhoehungen: ReadonlyArray<T>): T | null {
  const offen = erhoehungen
    .filter((e) => e.status === 'verlangt' && e.wirksam_ab && e.neue_kaltmiete !== null)
    .sort((a, b) => (b.verlangt_am ?? '').localeCompare(a.verlangt_am ?? ''));
  return offen[0] ?? null;
}

/**
 * Alle offenen Verlangen eines Vertrags. Ein neues Schreiben ohne Zustimmung ersetzt sie; sie werden
 * nach dem Speichern auf `zurueckgezogen` gesetzt, statt für immer `verlangt` zu bleiben (28.10.2026).
 */
export function offeneVerlangenIds(erhoehungen: ReadonlyArray<ErhoehungsVorgang>): string[] {
  return erhoehungen.filter((e) => e.status === 'verlangt').map((e) => e.id);
}

/** Die vereinbarte, noch nicht übernommene Erhöhung eines Vertrags (Status 'zugestimmt'), sonst null. */
export function vereinbarteErhoehung<T extends ErhoehungsVorgang>(erhoehungen: ReadonlyArray<T>): T | null {
  const vereinbart = erhoehungen
    .filter((e) => e.status === 'zugestimmt' && e.wirksam_ab)
    .sort((a, b) => (b.wirksam_ab as string).localeCompare(a.wirksam_ab as string));
  return vereinbart[0] ?? null;
}

/**
 * verlangt_am für den Vorgang einer vereinbarten Erhöhung: Die Datenbank verlangt verlangt_am < wirksam_ab.
 * Rückwirkend (gilt ab heute oder früher) wurde die Erhöhung vorher vereinbart, also der Vortag des
 * Wirksamkeitstags, sonst heute. Beide Tage als JJJJ-MM-TT.
 */
export function vereinbarungVerlangtAmTag(giltAbIso: string, heuteIso: string): string {
  const giltAb = giltAbIso.slice(0, 10);
  if (giltAb > heuteIso.slice(0, 10)) return heuteIso.slice(0, 10);
  const [j, m, t] = giltAb.split('-').map(Number);
  // In UTC gerechnet und gelesen: Ein Monatswechsel (1. → Vortag) kann so nicht in eine Zeitzone rutschen
  const vortag = new Date(Date.UTC(j, m - 1, t - 1));
  const zwei = (n: number) => String(n).padStart(2, '0');
  return `${vortag.getUTCFullYear()}-${zwei(vortag.getUTCMonth() + 1)}-${zwei(vortag.getUTCDate())}`;
}

/** Fachliche Meldung zu den Hinweisen der Datenbankfunktionen mieterhoehung_zustimmen/_anwenden. */
export function uebernahmeMeldung(hinweis: string | null | undefined, ersatz?: string): string {
  switch (hinweis) {
    case 'MIETE_GEAENDERT':
      return 'Die Miete am Vertrag hat sich seit dem Verlangen geändert. Bitte prüfen und gegebenenfalls „Trotzdem übernehmen“ wählen.';
    case 'STAFFEL_ODER_INDEX':
      return 'Der Vertrag hat eine Staffel- oder Indexmiete; eine Erhöhung nach § 558 BGB ist ausgeschlossen.';
    case 'VERTRAG_ENDET_VORHER':
      return 'Der Vertrag endet vor dem Wirksamwerden der Erhöhung.';
    case 'NICHT_OFFEN':
      return 'Das Verlangen ist nicht mehr offen. Bitte den Dialog neu öffnen.';
    case 'NOCH_NICHT_WIRKSAM':
      // Meist am Monatsersten kurz nach Mitternacht: Die Datenbank rechnet in UTC noch mit dem Vortag
      return 'Die Erhöhung wird heute früh automatisch übernommen.';
    case 'NICHT_ZUGESTIMMT':
      return 'Der Vorgang ist nicht mehr als zugestimmt erfasst. Bitte den Dialog neu öffnen.';
    case 'SCHON_VEREINBART':
      return 'Für diesen Vertrag ist schon eine Erhöhung vereinbart. Eine weitere ist erst nach deren Wirksamwerden möglich.';
    case 'NUR_UEBER_ZURUECKNEHMEN':
      return 'Eine Zustimmung lässt sich nur über „Zustimmung zurücknehmen“ aufheben.';
    case 'NICHT_GEFUNDEN':
      return 'Vorgang oder Vertrag wurde nicht gefunden. Bitte den Dialog neu öffnen.';
    case 'NUR_ADMIN':
      return 'Nur Administratoren dürfen Mieterhöhungen erfassen.';
    default:
      return ersatz || 'Die Mieterhöhung konnte nicht gespeichert werden.';
  }
}
