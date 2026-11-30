/**
 * Indexmiete nach § 557b BGB (30.11.2026): neue Miete = bisherige Nettokaltmiete × neuer Index ÷ Index der letzten
 * Mietfestsetzung, Verbraucherpreisindex des Statistischen Bundesamts (heute Basis 2020 = 100).
 *
 * Bis dahin rechnete der Kunde von Hand (Schreiben vom 20.04.2026 und 21.09.2026, Kategorie Mietvertrag). Belege:
 * 575,00 € × 124,5 ÷ 113,2 ergibt höchstens 632,39 € (geschrieben: 632,00 €, zulässig), 1.400,00 € × 124,5 ÷ 116,6
 * höchstens 1.494,85 € (geschrieben: 1.495,00 €, 15 Cent zu viel). Zwei Schreiben vom September nannten den
 * 01.10.2026 statt des 01.11.2026.
 *
 * Die Vorlage des Kunden (§ 5 Ziff. 1.3, wohnraumKlauseln.ts) trägt die Klausel auch in Verträgen, die in der
 * Datenbank `mietanpassung_art = 'keine'` haben. Deshalb steht der Rechner jedem Vertrag offen außer der Staffelmiete.
 */

/** § 557b Abs. 2 Satz 1 BGB: Zwischen zwei Anpassungen bleibt die Miete mindestens ein Jahr unverändert. */
export const INDEX_SPERRFRIST_MONATE = 12;

/** § 557b Abs. 3 Satz 3 BGB: Die geänderte Miete ist ab Beginn des übernächsten Monats nach Zugang zu entrichten. */
export const INDEX_WIRKSAM_NACH_MONATEN = 2;

/** Wie weit der Zugang der Erklärung höchstens in der Zukunft liegen darf (Tage); ein Vorgang sperrt bis dahin andere Erhöhungen. */
export const INDEX_ZUGANG_VORLAUF_TAGE = 31;

/** Basisjahr, wenn die Quelle keines nennt (Destatis seit Februar 2023). */
export const VPI_BASISJAHR_VORGABE = 2020;

export interface VpiStand {
  /** JJJJ-MM */
  monat: string;
  wert: number;
}

export interface VpiReiheDaten {
  werte: VpiStand[];
  basisjahr: number;
}

const MONATSNAMEN = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const zwei = (n: number) => String(n).padStart(2, '0');
const MONAT = /^\d{4}-(0[1-9]|1[0-2])$/;
const TAG = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** JJJJ-MM-TT und ein Tag, den es gibt (kein 31.02.; QA 30.11.2026) */
export function istKalendertag(tag: string | null | undefined): tag is string {
  if (!tag || !TAG.test(tag)) return false;
  const [jahr, monat, t] = tag.split('-').map(Number);
  const d = new Date(Date.UTC(jahr, monat - 1, t));
  return d.getUTCFullYear() === jahr && d.getUTCMonth() === monat - 1 && d.getUTCDate() === t;
}

/** Monat JJJJ-MM plus n Monate (n darf negativ sein). */
export function plusMonate(monat: string, n: number): string {
  const [jahr, mon] = monat.split('-').map(Number);
  const index = jahr * 12 + (mon - 1) + n;
  return `${Math.floor(index / 12)}-${zwei((index % 12) + 1)}`;
}

/** „Dezember 2022“ zu JJJJ-MM oder JJJJ-MM-TT */
export function monatText(monat: string): string {
  const [jahr, mon] = monat.split('-').map(Number);
  return `${MONATSNAMEN[mon - 1]} ${jahr}`;
}

/** „1. Juni 2026“ zu JJJJ-MM-TT */
export function tagText(tag: string): string {
  const [jahr, mon, t] = tag.slice(0, 10).split('-').map(Number);
  return `${t}. ${MONATSNAMEN[mon - 1]} ${jahr}`;
}

/** Indexstand mit einer Nachkommastelle, „124,5“ */
export function indexText(wert: number): string {
  return wert.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 3 });
}

/** Veränderung in Prozent, kaufmännisch auf zwei Stellen, mit Vorzeichen: „+9,98 %“ */
export function prozentText(prozent: number): string {
  const gerundet = Math.round(prozent * 100) / 100;
  const text = Math.abs(gerundet).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${gerundet > 0 ? '+' : gerundet < 0 ? '−' : '±'}${text} %`;
}

/**
 * Die Monatsreihe aus den marktdaten-Zeilen des Typs vpi. Nur Stichtage am Monatsersten: Eine Korrektur von der
 * Startseite schrieb bis zum 28.10.2026 den Tag der Eingabe (live: 15.04.2026 neben dem amtlichen April-Wert).
 * Das Basisjahr steht in der Quelle der jüngsten Zeile („… 2020=100)“).
 */
export function vpiReiheAusMarktdaten(
  zeilen: ReadonlyArray<{ stichtag: string | null; wert: number | string | null; quelle?: string | null }>
): VpiReiheDaten {
  const jeMonat = new Map<string, { wert: number; quelle: string | null }>();
  for (const z of zeilen) {
    if (!z.stichtag || !/^\d{4}-\d{2}-01/.test(z.stichtag)) continue;
    const wert = Number(z.wert);
    if (z.wert === null || !Number.isFinite(wert) || wert <= 0) continue;
    jeMonat.set(z.stichtag.slice(0, 7), { wert, quelle: z.quelle ?? null });
  }
  const sortiert = [...jeMonat.entries()].sort(([a], [b]) => a.localeCompare(b));
  const juengsteQuelle = [...sortiert].reverse().map(([, v]) => v.quelle).find((q) => q && /\d{4}\s*=\s*100/.test(q));
  const basis = juengsteQuelle ? /(\d{4})\s*=\s*100/.exec(juengsteQuelle) : null;
  return {
    werte: sortiert.map(([monat, v]) => ({ monat, wert: v.wert })),
    basisjahr: basis ? Number(basis[1]) : VPI_BASISJAHR_VORGABE,
  };
}

/** Der Indexstand eines Monats (JJJJ-MM oder JJJJ-MM-TT), sonst null. */
export function vpiImMonat(reihe: ReadonlyArray<VpiStand>, monat: string | null | undefined): number | null {
  if (!monat) return null;
  return reihe.find((s) => s.monat === monat.slice(0, 7))?.wert ?? null;
}

export interface IndexmieteErgebnis {
  /** auf den Cent abgerundet */
  neueKaltmiete: number;
  veraenderungEuro: number;
  /** ungerundet */
  veraenderungProzent: number;
  veraenderungPunkte: number;
  richtung: 'erhoehung' | 'senkung' | 'gleich';
}

// Indexstände in Tausendsteln als ganze Zahlen: Die Rechnung bleibt exakt, auch bei einer Korrektur mit mehr Stellen
const tausendstel = (wert: number) => Math.round(wert * 1000);

/**
 * Neue Miete nach dem Index. Auf den Cent abgerundet, nie aufgerundet: Was über dem Indexverhältnis liegt, schuldet
 * der Mieter nicht (Beleg oben: 1.494,85 € statt 1.495,00 €). Eine niedrigere Miete darf der Vermieter immer verlangen.
 * null bei fehlenden oder nicht positiven Werten.
 */
export function berechneIndexmiete(kaltmiete: number, vpiAlt: number, vpiNeu: number): IndexmieteErgebnis | null {
  if (![kaltmiete, vpiAlt, vpiNeu].every((x) => Number.isFinite(x) && x > 0)) return null;
  const centAlt = Math.round(kaltmiete * 100);
  const alt = tausendstel(vpiAlt);
  const neu = tausendstel(vpiNeu);
  const zaehler = centAlt * neu;
  let centNeu = Math.floor(zaehler / alt);
  // Gleitkomma-Absicherung: centNeu * alt ≤ zaehler < (centNeu + 1) * alt
  if (centNeu * alt > zaehler) centNeu -= 1;
  if ((centNeu + 1) * alt <= zaehler) centNeu += 1;
  return {
    neueKaltmiete: centNeu / 100,
    veraenderungEuro: (centNeu - centAlt) / 100,
    veraenderungProzent: ((neu - alt) / alt) * 100,
    veraenderungPunkte: (neu - alt) / 1000,
    richtung: centNeu > centAlt ? 'erhoehung' : centNeu < centAlt ? 'senkung' : 'gleich',
  };
}

/** Ab wann die geänderte Miete geschuldet wird (JJJJ-MM-TT): Zugang am 20.04.2026 → 01.06.2026. */
export function indexWirksamAb(zugangIso: string): string {
  return `${plusMonate(zugangIso.slice(0, 7), INDEX_WIRKSAM_NACH_MONATEN)}-01`;
}

/**
 * Der erste Monatserste, ab dem eine Indexanpassung gelten darf: ein Jahr nach der letzten Änderung der Miete
 * (Mietbeginn, letzte Erhöhung laut Vertrag, Wirksamkeit des letzten Vorgangs — das späteste zählt).
 * Mietbeginn 01.12.2022 → 01.12.2023; letzte Erhöhung 12.05.2026 → 01.06.2027. null ohne jedes Datum.
 */
export function fruehesteIndexanpassung(...aenderungen: Array<string | null | undefined>): string | null {
  const letzte = aenderungen
    .filter((d): d is string => !!d && istKalendertag(d.slice(0, 10)))
    .map((d) => d.slice(0, 10))
    .sort()
    .pop();
  if (!letzte) return null;
  const monat = plusMonate(letzte.slice(0, 7), INDEX_SPERRFRIST_MONATE);
  return letzte.endsWith('-01') ? `${monat}-01` : `${plusMonate(monat, 1)}-01`;
}

/** Ab diesem Tag darf die Erklärung zugehen, damit die Miete frühestens am Ende der Jahresfrist gilt. */
export function fruehesterZugang(fruehesteAnpassung: string): string {
  return `${plusMonate(fruehesteAnpassung.slice(0, 7), -INDEX_WIRKSAM_NACH_MONATEN)}-01`;
}

export type IndexBasisQuelle = 'vorgang' | 'vertrag' | 'mietbeginn' | 'unbekannt';

export interface IndexBasisVorgang {
  begruendungsart: string | null;
  status: string | null;
  wirksam_ab: string | null;
  index_neu_monat?: string | null;
}

/**
 * Von welchem Indexmonat die nächste Anpassung rechnet. Die Vorlage (§ 5 Ziff. 1.3): „gegenüber dem Stand des
 * Vertragsabschlusses oder einer Neuregelung“.
 * - vorgang: der neue Stand der letzten wirksamen Indexanpassung, wenn sie die letzte Änderung der Miete war. Eine
 *   zugestimmte, noch nicht wirksame zählt nicht: Bis dahin steht am Vertrag noch die alte Miete (Review 30.11.2026);
 * - unbekannt: Die Miete wurde danach oder ohne Indexvorgang geändert (§ 558, Vereinbarung, Eintrag von Hand) —
 *   dann steht der Stand im letzten Erhöhungsschreiben, und der Nutzer wählt ihn;
 * - vertrag: `index_basis_monat` des Vertrags (Vermietung seit 11.11.2026);
 * - mietbeginn: der Monat des Mietbeginns, wie der Kunde in seinen Schreiben rechnet („Index bei Mietbeginn“).
 */
export function indexBasisVorschlag(a: {
  mietbeginn: string | null | undefined;
  letzteErhoehungAm: string | null | undefined;
  indexBasisMonat: string | null | undefined;
  vorgaenge: ReadonlyArray<IndexBasisVorgang>;
}): { monat: string | null; quelle: IndexBasisQuelle; seit?: string } {
  const letzteAenderung = a.letzteErhoehungAm && TAG.test(a.letzteErhoehungAm.slice(0, 10)) ? a.letzteErhoehungAm.slice(0, 10) : null;
  const letzterVorgang = a.vorgaenge
    .filter((v) => v.status === 'wirksam' && !!v.wirksam_ab)
    .sort((x, y) => (x.wirksam_ab as string).localeCompare(y.wirksam_ab as string))
    .pop();
  if (letzterVorgang) {
    const wirksam = (letzterVorgang.wirksam_ab as string).slice(0, 10);
    if (letzteAenderung && letzteAenderung > wirksam) return { monat: null, quelle: 'unbekannt', seit: letzteAenderung };
    if (letzterVorgang.begruendungsart === 'index' && letzterVorgang.index_neu_monat) {
      return { monat: letzterVorgang.index_neu_monat.slice(0, 7), quelle: 'vorgang', seit: wirksam };
    }
    return { monat: null, quelle: 'unbekannt', seit: wirksam };
  }
  const beginn = a.mietbeginn && TAG.test(a.mietbeginn.slice(0, 10)) ? a.mietbeginn.slice(0, 10) : null;
  if (letzteAenderung && (!beginn || letzteAenderung > beginn)) return { monat: null, quelle: 'unbekannt', seit: letzteAenderung };
  if (a.indexBasisMonat && MONAT.test(a.indexBasisMonat.slice(0, 7))) return { monat: a.indexBasisMonat.slice(0, 7), quelle: 'vertrag' };
  if (beginn) return { monat: beginn.slice(0, 7), quelle: 'mietbeginn' };
  return { monat: null, quelle: 'unbekannt' };
}

/** Begründung im Vorgang: „Indexanpassung nach § 557b BGB: VPI (2020 = 100) März 2026 124,5 gegenüber Dezember 2022 113,2 (+9,98 %)“ */
export function indexBegruendungText(alt: VpiStand, neu: VpiStand, basisjahr: number): string {
  const prozent = ((tausendstel(neu.wert) - tausendstel(alt.wert)) / tausendstel(alt.wert)) * 100;
  return `Indexanpassung nach § 557b BGB: VPI (${basisjahr} = 100) ${monatText(neu.monat)} ${indexText(neu.wert)} ` +
    `gegenüber ${monatText(alt.monat)} ${indexText(alt.wert)} (${prozentText(prozent)})`;
}

/** „1.494,85 €“ */
export const euroText = (betrag: number) => `${betrag.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/**
 * Ob sich die Anpassung als Vorgang erfassen lässt, und ab wann sie gilt. Dieselben Regeln prüft die Datenbank zum
 * Teil noch einmal (Staffel, Vertragsende, schon vereinbart, höchstens das Indexverhältnis).
 * Alle Tage als JJJJ-MM-TT, `heute` in deutscher Zeit.
 */
export function pruefeIndexanpassung(a: {
  alteKaltmiete: number;
  neueKaltmiete: number | null | undefined;
  ergebnis: IndexmieteErgebnis;
  zugangAm: string;
  heute: string;
  mietbeginn: string | null | undefined;
  fruehesteAnpassung: string | null;
  vertragsende: string | null | undefined;
  mietanpassungArt: string | null | undefined;
}): { wirksamAb: string } | { fehler: string } {
  if (a.mietanpassungArt === 'staffel') {
    return { fehler: 'Der Vertrag hat eine Staffelmiete. Eine Indexanpassung ist daneben nicht vereinbart.' };
  }
  if (a.ergebnis.richtung !== 'erhoehung') {
    return {
      fehler: a.ergebnis.richtung === 'senkung'
        ? 'Der Index ist gesunken. Der Mieter kann eine entsprechende Senkung verlangen; erfasst wird hier nur eine Erhöhung.'
        : 'Der Index hat sich nicht so verändert, dass sich die Miete ändert.',
    };
  }
  const neu = a.neueKaltmiete;
  if (neu === null || neu === undefined || !Number.isFinite(neu)) return { fehler: 'Bitte die neue Kaltmiete eintragen.' };
  if (Math.round(neu * 100) > Math.round(a.ergebnis.neueKaltmiete * 100)) {
    return { fehler: `Höchstens ${euroText(a.ergebnis.neueKaltmiete)} – mehr trägt die Veränderung des Index nicht.` };
  }
  if (!(Math.round(neu * 100) > Math.round(a.alteKaltmiete * 100))) {
    return { fehler: `Die neue Kaltmiete muss über der bisherigen von ${euroText(a.alteKaltmiete)} liegen.` };
  }
  if (!istKalendertag(a.zugangAm)) return { fehler: 'Bitte angeben, wann die Erklärung dem Mieter zugeht.' };
  const beginn = a.mietbeginn?.slice(0, 10);
  if (beginn && a.zugangAm < beginn) return { fehler: 'Der Zugang liegt vor dem Mietbeginn.' };
  const [j, m, t] = a.heute.split('-').map(Number);
  const spaetester = new Date(Date.UTC(j, m - 1, t + INDEX_ZUGANG_VORLAUF_TAGE)).toISOString().slice(0, 10);
  if (a.zugangAm > spaetester) {
    return { fehler: `Der Zugang liegt mehr als ${INDEX_ZUGANG_VORLAUF_TAGE} Tage in der Zukunft. Bitte erst erfassen, wenn die Erklärung verschickt ist.` };
  }
  const wirksamAb = indexWirksamAb(a.zugangAm);
  // Rückwirkend höchstens zum 1. des laufenden Monats, wie die vereinbarte Erhöhung (vereinbarungGiltAbOptionen):
  // Ältere Monatsmieten schriebe mieterhoehung_anwenden_intern sonst still um (Review 30.11.2026)
  const laufenderMonat = `${a.heute.slice(0, 7)}-01`;
  if (wirksamAb < laufenderMonat) {
    return {
      fehler: `Die neue Miete gälte schon ab dem ${tagText(wirksamAb)}. Rückwirkend lässt sie sich höchstens zum ` +
        `${tagText(laufenderMonat)} erfassen, sonst änderte sie schon gebuchte Monatsmieten.`,
    };
  }
  if (a.fruehesteAnpassung && wirksamAb < a.fruehesteAnpassung) {
    return {
      fehler: `Die Miete muss seit der letzten Änderung ein Jahr unverändert bleiben (§ 557b Abs. 2 BGB): frühestens ab dem ` +
        `${tagText(a.fruehesteAnpassung)}, also bei Zugang ab dem ${tagText(fruehesterZugang(a.fruehesteAnpassung))}.`,
    };
  }
  const ende = a.vertragsende?.slice(0, 10);
  if (ende && ende < wirksamAb) return { fehler: `Der Vertrag endet am ${tagText(ende)}, vor dem Wirksamwerden am ${tagText(wirksamAb)}.` };
  return { wirksamAb };
}
