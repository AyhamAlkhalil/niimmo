// Rechenkern des Mietkontos — die eine Quelle für die App (über src/utils/rueckstandsberechnung.ts,
// rueckstandSeit.ts und contractUtils.ts), die Edge Function send-mahnung (30.10.2026) und den MCP-Server
// (Edge Function mcp, 16.11.2026). Bis dahin lag er nur
// in src/utils; der Server konnte nicht nachrechnen, ob der Mietrückstand eine fristlose Kündigung trägt.
// Ohne Importe, damit Vite und Deno ihn gleich laden: keine Bibliotheken, keine Pfad-Aliase.

const zweistellig = (n: number): string => String(n).padStart(2, '0');
/** Kalendertag JJJJ-MM-TT aus den lokalen Datumsteilen (wie date-fns format 'yyyy-MM-dd') */
const isoTag = (d: Date): string => `${d.getFullYear()}-${zweistellig(d.getMonth() + 1)}-${zweistellig(d.getDate())}`;

/**
 * Das massgebliche Ende eines Mietverhaeltnisses.
 *
 * `ende_datum` ist die fuehrende Quelle: Der Kuendigungs-Workflow schreibt den
 * Kuendigungstermin seit dem 03.09.2026 dorthin mit. Zuvor fuehrten beide
 * Felder dieselbe Aussage getrennt -- die Einheiten-Karte zeigte
 * `kuendigungsdatum`, die Vertragsdetails `ende_datum`, und bei 23 Vertraegen
 * wichen sie voneinander ab.
 *
 * `kuendigungsdatum` bleibt nur noch Fallback fuer Datensaetze, die von aussen
 * (Import, Altbestand) ohne `ende_datum` hereinkommen.
 */
export const getVertragsende = (
  vertrag: { ende_datum?: string | null; kuendigungsdatum?: string | null } | null | undefined
): string | null => {
  if (!vertrag) return null;
  return vertrag.ende_datum || vertrag.kuendigungsdatum || null;
};

/**
 * Forderungen, deren Fälligkeit (faelligkeitsdatum, DB) am Stichtag erreicht ist.
 *
 * Die Rückstandsliste rechnet nur mit diesen, die Mahnung bekam bis zum 27.10.2026 alle:
 * Vom 1. bis 7. jedes Monats (Fälligkeit ist der 8.) war der Mahnbetrag um eine volle
 * Monatsmiete zu hoch, und ab Stufe 3 begründete die aufgerundete Monatszahl im Schreiben
 * die fristlose Kündigung. Ohne Fälligkeitsdatum zählt eine Forderung nicht (wie bisher
 * in der Rückstandsliste).
 *
 * Ein BKA-Guthaben (typ BKA, negativ) zählt ab seinem Monat. Der DB-Trigger setzt bei BKA-Einträgen
 * die Fälligkeit auf Anlage + 30 Tage; bis zum 28.10.2026 galt das auch für Guthaben. Zahlte der
 * Vermieter es aus, stand die Auszahlung sofort im Konto, die Gutschrift erst 30 Tage später — so
 * lange zeigten Liste und Mahnung den Betrag als Rückstand. Eine Minderung (typ Miete, negativ)
 * folgt dagegen der Fälligkeit ihrer Monatsmiete.
 */
export function nurFaelligeForderungen<
  T extends {
    faelligkeitsdatum?: string | null;
    sollmonat?: string | null;
    sollbetrag?: number | string | null;
    typ?: string | null;
  }
>(
  forderungen: readonly T[],
  stichtag: Date = new Date()
): T[] {
  const heute = isoTag(stichtag);
  return forderungen.filter((f) => {
    if (f.faelligkeitsdatum && f.faelligkeitsdatum.slice(0, 10) <= heute) return true;
    return f.typ === 'BKA' && Number(f.sollbetrag) < 0 && !!f.sollmonat && f.sollmonat.slice(0, 10) <= heute;
  });
}

/** Auf Cent; Summen aus Gleitkommazahlen ließen Reste wie 3,6e-12 stehen (28.10.2026). */
const aufCent = (betrag: number): number => {
  const gerundet = Math.round(betrag * 100) / 100;
  return gerundet === 0 ? 0 : gerundet; // kein „-0“
};

export interface KontoForderung {
  sollmonat?: string | null;
  sollbetrag?: number | string | null;
  faelligkeitsdatum?: string | null;
  typ?: string | null;
  /** Gesetzt bei Rücklastschrift-Gebühren (DB-Trigger create_ruecklastschrift_forderung) */
  ruecklastschrift_am?: string | null;
}

/**
 * Die reguläre Monatsmiete der Sollstellung — Typ Miete, keine Rücklastschrift-Gebühr, nicht negativ (eine
 * erlassene Miete über 0 € zählt, eine eigene Gutschrift nicht). Nur sie zeigt an, dass ein Monat angelegt
 * ist: Eine Gebühr mit sollmonat im Folgemonat (Rücklastschrift ab dem 28.) hätte sonst die erwartete
 * Folgemiete auf 0 gesetzt (Review 29.10.2026).
 *
 * Abnahmeprüfung 30.11.2026 (1.4): Bis dahin galt jede Forderung außer BKA als Monatsmiete. Eine Schadensersatz-
 * oder Reparaturforderung ließ sich nur als „Miete“ anlegen und zählte für Mahnung und fristlose Kündigung als
 * Mietrückstand. Seither gibt es den Typ „Sonstige“: Er zählt zum fälligen Rückstand, aber nie als Miete.
 */
export const istMonatsmiete = (f: KontoForderung): boolean =>
  (f.typ ?? 'Miete') === 'Miete' && !f.ruecklastschrift_am && (Number(f.sollbetrag) || 0) >= 0;

/** Die Monatsmiete ist am 8. fällig: sollmonat + 7 Tage (DB-Trigger set_faelligkeitsdatum_trigger). */
const FAELLIGKEITSTAG = 8;

export interface KontoZahlung {
  betrag?: number | string | null;
  buchungsdatum?: string | null;
  kategorie?: string | null;
  zugeordneter_monat?: string | null;
}

/** Zahlungen, die das Mietkonto ausgleichen: Miete, Rücklastschrift und BKA-Zahlungen. */
export const zaehltImMietkonto = (z: KontoZahlung): boolean =>
  !!z.buchungsdatum &&
  (z.kategorie === 'Miete' || z.kategorie === 'Rücklastschrift' || z.kategorie === 'Betriebskostenabrechnung');

/** Monat, für den eine Zahlung gilt (JJJJ-MM): der zugeordnete Monat, sonst der Buchungsmonat */
export const zahlungsMonat = (z: KontoZahlung): string => (z.zugeordneter_monat || z.buchungsdatum || '').slice(0, 7);

/**
 * Als Betriebskostenabrechnung gebuchte Zahlungen sind für die BKA bestimmt (§ 366 Abs. 1 BGB): Was sie
 * über die fälligen BKA-Nachzahlungen hinaus zahlen, deckt zuerst noch nicht fällige BKA-Nachzahlungen;
 * erst was auch darüber hinausgeht, steht dem Mietkonto zur Verfügung. Bis zum 29.10.2026 senkte eine
 * vorab bezahlte BKA-Nachzahlung den Mietrückstand und den Mahnbetrag (Review). Ein fälliges BKA-Guthaben
 * ist keine Zahlung und zählt hier nicht mit.
 */
export function bkaVorauszahlung(
  faellig: readonly KontoForderung[],
  nichtFaellig: readonly KontoForderung[],
  zahlungen: readonly KontoZahlung[]
): number {
  const istBka = (f: KontoForderung) => f.typ === 'BKA';
  const bkaZahlungen = zahlungen
    .filter((z) => zaehltImMietkonto(z) && z.kategorie === 'Betriebskostenabrechnung')
    .map((z) => Number(z.betrag) || 0);
  const vomMieter = bkaZahlungen.filter((b) => b > 0).reduce((s, b) => s + b, 0);
  const ausgezahlt = -bkaZahlungen.filter((b) => b < 0).reduce((s, b) => s + b, 0);
  const faelligeBka = faellig.filter(istBka).map((f) => Number(f.sollbetrag) || 0);
  const nachzahlungenFaellig = faelligeBka.filter((b) => b > 0).reduce((s, b) => s + b, 0);
  const guthabenFaellig = -faelligeBka.filter((b) => b < 0).reduce((s, b) => s + b, 0);
  // Eine Auszahlung erledigt zuerst ein fälliges Guthaben; nur was darüber hinaus ausgezahlt wurde, mindert die
  // Zahlungen des Mieters. Bis zum 29.10.2026 minderte jede Auszahlung sie, auch die eines Guthabens — eine vorab
  // bezahlte neue Nachzahlung wurde so zum Teil zum Scheinguthaben (Prüfung 29.10.2026). Ein noch nicht
  // ausgezahltes Guthaben ist keine Zahlung des Mieters.
  const ueberAuszahlung = Math.max(0, ausgezahlt - guthabenFaellig);
  const bkaOffen = nichtFaellig.filter(istBka).reduce((s, f) => s + Math.max(0, Number(f.sollbetrag) || 0), 0);
  return aufCent(Math.min(Math.max(0, vomMieter - ueberAuszahlung - nachzahlungenFaellig), bkaOffen));
}

/**
 * BKA-Zahlungen zählen im Mietkonto nur bis zur Höhe der BKA-Forderungen (Nachzahlungen nach oben,
 * Guthaben nach unten). Der Rest ist eine BKA-Zahlung ohne Forderung: Die Abrechnung ist nicht als
 * Forderung angelegt, die Zahlung tilgt keine Miete und steht als Hinweis am Vertrag (Entscheidung des
 * Nutzers 29.10.2026). Live senkten 782,53 € solcher Zahlungen den Mietrückstand zweier Verträge.
 */
export function bkaAnrechnung(
  forderungen: readonly KontoForderung[],
  zahlungen: readonly KontoZahlung[]
): { angerechnet: number; ohneForderung: number } {
  // Wie überall: Eine Forderung ohne Fälligkeitsdatum zählt nirgends (Gutschriften zählen ab ihrem Monat)
  const bka = forderungen
    .filter((f) => f.sollmonat && f.typ === 'BKA' && (!!f.faelligkeitsdatum || (Number(f.sollbetrag) || 0) < 0))
    .map((f) => Number(f.sollbetrag) || 0);
  const obergrenze = bka.reduce((s, b) => s + Math.max(0, b), 0);
  const untergrenze = bka.reduce((s, b) => s + Math.min(0, b), 0);
  const gezahlt = zahlungen
    .filter((z) => zaehltImMietkonto(z) && z.kategorie === 'Betriebskostenabrechnung')
    .reduce((s, z) => s + (Number(z.betrag) || 0), 0);
  const angerechnet = aufCent(Math.min(Math.max(gezahlt, untergrenze), obergrenze));
  return { angerechnet, ohneForderung: aufCent(gezahlt - angerechnet) };
}

// ---- Laufender Vertrag und Mietsummen (bis 16.11.2026 nur in src/utils/contractUtils.ts) ----

export interface VertragZeitraum {
  status?: string | null;
  start_datum?: string | null;
  ende_datum?: string | null;
  kuendigungsdatum?: string | null;
}

/**
 * Laeuft das Mietverhaeltnis am Stichtag tatsaechlich?
 *
 * Massgeblich fuer jede Mietsumme. Vorher hatte jede Auswertung ihre eigene
 * Regel: Das Dashboard verlangte Start <= heute und Ende >= heute, die
 * Mietaufstellung pruefte gar keine Daten, die Mietuebersicht zaehlte sogar
 * beendete Vertraege mit. Dieselbe Kaltmiete stand deshalb an drei Stellen mit
 * drei Betraegen -- 50.078 EUR, 51.478 EUR und 55.196 EUR.
 */
export const istLaufenderVertrag = (
  vertrag: VertragZeitraum | null | undefined,
  stichtag: Date = new Date()
): boolean => {
  if (!vertrag) return false;
  if (vertrag.status !== 'aktiv' && vertrag.status !== 'gekuendigt') return false;

  const tag = isoTag(stichtag);
  if (vertrag.start_datum && vertrag.start_datum > tag) return false;

  const ende = getVertragsende(vertrag);
  if (ende && ende < tag) return false;

  return true;
};

/**
 * Der am Stichtag laufende Vertrag einer Einheit, sonst null (= Leerstand).
 *
 * Anders als getCurrentContract faellt diese Funktion nicht auf beendete oder
 * noch nicht begonnene Vertraege zurueck -- fuer Mietsummen ist ein Vertrag,
 * der erst in Wochen beginnt, kein Ertrag.
 */
export const getLaufenderVertrag = <T extends VertragZeitraum>(
  contracts: T[] | null | undefined,
  stichtag: Date = new Date()
): T | null => {
  const laufende = (contracts ?? []).filter((c) => istLaufenderVertrag(c, stichtag));
  if (laufende.length === 0) return null;
  if (laufende.length === 1) return laufende[0];
  // Mehrere gleichzeitig laufende Vertraege auf einer Einheit sind ein
  // Datenfehler. Damit die Summe nicht doppelt zaehlt, gewinnt der zuletzt
  // begonnene.
  return [...laufende].sort((a, b) => (b.start_datum ?? '').localeCompare(a.start_datum ?? ''))[0];
};

/**
 * Kalt- und Betriebskostensumme eines Bestands: je Einheit nur der am Stichtag
 * laufende Vertrag (getLaufenderVertrag).
 *
 * Der Objektkopf summierte bis zum 07.10.2026 alle aktiven und gekuendigten
 * Vertraege. Bei einem Mieterwechsel standen der gekuendigte Vormieter und der
 * Nachmieter, der erst im Folgemonat einzieht, gleichzeitig in der Summe --
 * Objekt 5 zeigte 9.280 EUR statt 7.970 EUR Kaltmiete (Kundenmeldung vom 02.10.2026).
 */
export const summiereLaufendeMieten = <
  T extends VertragZeitraum & {
    einheit_id?: string | null;
    kaltmiete?: number | null;
    betriebskosten?: number | null;
  }
>(
  vertraege: T[] | null | undefined,
  stichtag: Date = new Date()
): { kaltmiete: number; betriebskosten: number } => {
  const jeEinheit = new Map<string, T[]>();
  (vertraege ?? []).forEach((v, i) => {
    // Ohne Einheit kann kein Nachfolger kollidieren -- jeder Vertrag zaehlt fuer sich.
    const schluessel = v.einheit_id ?? `ohne-einheit-${i}`;
    jeEinheit.set(schluessel, [...(jeEinheit.get(schluessel) ?? []), v]);
  });

  let kaltmiete = 0;
  let betriebskosten = 0;
  for (const liste of jeEinheit.values()) {
    const laufend = getLaufenderVertrag(liste, stichtag);
    if (!laufend) continue;
    kaltmiete += Number(laufend.kaltmiete) || 0;
    betriebskosten += Number(laufend.betriebskosten) || 0;
  }
  return { kaltmiete, betriebskosten };
};

export interface SollVertrag {
  status?: string | null;
  start_datum?: string | null;
  ende_datum?: string | null;
  kuendigungsdatum?: string | null;
  kaltmiete?: number | string | null;
  betriebskosten?: number | string | null;
}

/** Läuft der Vertrag in irgendeinem Teil des Monats (JJJJ-MM)? Ohne Ende gilt der Status. */
export function laeuftImMonat(vertrag: SollVertrag | null | undefined, monat: string): boolean {
  if (!vertrag) return false;
  const endeMonat = getVertragsende(vertrag)?.slice(0, 7);
  return (!vertrag.start_datum || vertrag.start_datum.slice(0, 7) <= monat) &&
    (endeMonat ? monat <= endeMonat : vertrag.status !== 'beendet');
}

/**
 * Monatsmiete, wie die Sollstellung sie für den Monat (JJJJ-MM) anlegt: Kaltmiete + Betriebskosten, im
 * Monat von Mietbeginn oder -ende taggenau anteilig, auf Cent gerundet; außerhalb der Laufzeit 0.
 * Nachbildung von generate_monthly_mietforderungen (SQL) für Monate, die sie noch nicht angelegt hat.
 */
export function sollMonatsmiete(vertrag: SollVertrag | null | undefined, monat: string): number {
  if (!vertrag) return 0;
  const jahr = Number(monat.slice(0, 4));
  const mon = Number(monat.slice(5, 7));
  const tage = new Date(jahr, mon, 0).getDate();
  const ende = getVertragsende(vertrag)?.slice(0, 10);
  if (!ende && vertrag.status === 'beendet') return 0;
  const start = vertrag.start_datum?.slice(0, 10);
  if ((start && start.slice(0, 7) > monat) || (ende && ende.slice(0, 7) < monat)) return 0;
  const von = start && start.slice(0, 7) === monat ? Number(start.slice(8, 10)) : 1;
  const bis = ende && ende.slice(0, 7) === monat ? Number(ende.slice(8, 10)) : tage;
  const betrag = (Number(vertrag.kaltmiete) || 0) + (Number(vertrag.betriebskosten) || 0);
  if (von === 1 && bis === tage) return aufCent(betrag);
  return anteilWiePostgres(betrag, tage, Math.max(bis - von + 1, 0));
}

const hochZehn = (n: number): bigint => BigInt(10) ** BigInt(n);
/** Ganzzahlige Division, halb vom Nullpunkt weg gerundet (beide Werte ≥ 0) */
const teileGerundet = (zaehler: bigint, nenner: bigint): bigint => {
  const q = zaehler / nenner;
  return (zaehler % nenner) * BigInt(2) >= nenner ? q + BigInt(1) : q;
};

/**
 * round((betrag / tage) * n, 2) genau wie Postgres numeric (monatsanteil, generate_monthly_mietforderungen):
 * Die Division rundet auf die Stellenzahl aus select_div_scale (16 signifikante Stellen, Basis 10000),
 * das Produkt ist exakt, round() rundet halb vom Nullpunkt weg. Mit Gleitkomma wichen genaue
 * Halbcent-Fälle um 1 Cent ab (QA 29.10.2026: 3.231,65 € · 15/30 ergibt 1.615,83 €, nicht 1.615,82 €).
 */
function anteilWiePostgres(betrag: number, tage: number, n: number): number {
  const cent = BigInt(Math.round(Math.abs(betrag) * 100));
  if (cent === BigInt(0) || n <= 0) return 0;
  const ganz = cent / BigInt(100);
  const gewicht = ganz > BigInt(0) ? Math.floor((ganz.toString().length - 1) / 4) : -1;
  const ersteZiffer = ganz > BigInt(0) ? ganz / hochZehn(gewicht * 4) : (cent % BigInt(100)) * BigInt(100);
  const qGewicht = gewicht - (ersteZiffer <= BigInt(tage) ? 1 : 0);
  const stellen = Math.max(16 - qGewicht * 4, 2);
  const quotient = teileGerundet(cent * hochZehn(stellen), BigInt(100) * BigInt(tage));
  const ergebnisCent = teileGerundet(quotient * BigInt(n), hochZehn(stellen - 2));
  const wert = Number(ergebnisCent) / 100;
  return betrag < 0 ? -wert : wert;
}

export interface RueckstandsBerechnung {
  gesamtForderungen: number;
  gesamtZahlungen: number;
  rueckstand: number;
}

export const calculateMietvertragRueckstand = (
  mietvertrag: any,
  forderungen: readonly any[],
  zahlungen: readonly any[]
): RueckstandsBerechnung => {
  if (!mietvertrag || !forderungen || !zahlungen) {
    return { gesamtForderungen: 0, gesamtZahlungen: 0, rueckstand: 0 };
  }

  // Alle übergebenen Forderungen mit Monat, ohne Fälligkeitsprüfung — die macht der Aufrufer
  // (berechneMietkontostand). Bis zum 28.10.2026 lief hier eine „Vorauszahlungs-Verschiebung“, die
  // nur zugeordneter_monat umschrieb und die Summe nie änderte; bei Zahlungen ohne id ersetzte sie
  // eine durch die andere.
  const gesamtForderungen = forderungen
    .filter((f) => f.sollmonat)
    .reduce((sum, f) => sum + (Number(f.sollbetrag) || 0), 0);

  // Unkategorisierte Zahlungen zählen nicht als Miete; BKA-Zahlungen gleichen BKA-Forderungen aus
  const gesamtZahlungen = zahlungen
    .filter(zaehltImMietkonto)
    .reduce((sum, z) => sum + (Number(z.betrag) || 0), 0);

  // Rücklastschrift-Gebühren werden nicht abgezogen: Der DB-Trigger legt dafür eine Forderung an
  const rueckstand = gesamtForderungen - gesamtZahlungen;

  return {
    gesamtForderungen: aufCent(gesamtForderungen),
    gesamtZahlungen: aufCent(gesamtZahlungen),
    rueckstand: aufCent(rueckstand),
  };
};

export interface Mietkontostand extends RueckstandsBerechnung {
  /** Überzahlung, die mit noch nicht fälligen Forderungen verrechnet ist — weder Rückstand noch Guthaben */
  vorauszahlung: number;
  /** Summe der Forderungen, die am Stichtag noch nicht fällig sind */
  nichtFaellig: number;
  /** BKA-Zahlungen ohne passende BKA-Forderung — nicht im Mietkonto, als Hinweis anzeigen */
  bkaOhneForderung: number;
}

/**
 * Stand des Mietkontos am Stichtag: fällige Forderungen gegen alle Zahlungen. `rueckstand` > 0 ist
 * Rückstand, < 0 Guthaben. Verbindlich für Rückstandsliste, Vertragsdetail und Mahnbetrag.
 *
 * Bis zum 28.10.2026 galt jede Überzahlung als Guthaben. Die Monatsmiete ist erst am 8. fällig, wer
 * vorher zahlt, stand bis dahin mit einer Monatsmiete Guthaben in der Liste: am 05.10.2026 68 Verträge
 * mit 47.127 €, 48 davon nur wegen pünktlich gezahlter Oktobermiete. Ebenso Zahlungen ab dem 28., die
 * die Datenbank schon dem Folgemonat zuordnet (calculate_zugeordneter_monat), bevor die Sollstellung
 * am 1. dessen Forderung anlegt.
 *
 * Jetzt gilt als Vorauszahlung, was seit dem letzten Fälligkeitstag eingezahlt wurde und die kommende
 * Miete deckt; Guthaben ist, was darüber hinausgeht oder schon vorher bestand. Der Rückstand bleibt
 * unverändert: Zahlungen tilgen zuerst die fällige Schuld (§ 366 Abs. 2 BGB).
 */
export function berechneMietkontostand(
  mietvertrag: unknown,
  forderungen: readonly KontoForderung[],
  zahlungen: readonly KontoZahlung[],
  stichtag: Date = new Date()
): Mietkontostand {
  if (!mietvertrag || !forderungen || !zahlungen) {
    return { gesamtForderungen: 0, gesamtZahlungen: 0, rueckstand: 0, vorauszahlung: 0, nichtFaellig: 0, bkaOhneForderung: 0 };
  }
  const heute = isoTag(stichtag);
  const mitMonat = forderungen.filter((f) => f.sollmonat);
  const faellig = nurFaelligeForderungen(mitMonat, stichtag);
  const basisRoh = calculateMietvertragRueckstand(mietvertrag, faellig, zahlungen);
  // BKA-Zahlungen ohne passende Forderung tilgen keine Miete
  const { ohneForderung: bkaOhneForderung } = bkaAnrechnung(mitMonat, zahlungen);
  const basis: RueckstandsBerechnung = {
    gesamtForderungen: basisRoh.gesamtForderungen,
    gesamtZahlungen: aufCent(basisRoh.gesamtZahlungen - bkaOhneForderung),
    rueckstand: aufCent(basisRoh.rueckstand + bkaOhneForderung),
  };

  // Noch nicht fällig ist, was eine Fälligkeit nach dem Stichtag hat; ohne Datum zählt eine Forderung nirgends
  const zaehltSchon = new Set(faellig);
  const nichtFaellige = mitMonat.filter(
    (f) => !zaehltSchon.has(f) && !!f.faelligkeitsdatum && f.faelligkeitsdatum.slice(0, 10) > heute
  );
  const summeNichtFaellig = nichtFaellige.reduce((s, f) => s + (Number(f.sollbetrag) || 0), 0);
  const nichtFaellig = aufCent(summeNichtFaellig);

  // Eine vorab bezahlte BKA-Nachzahlung steht für die BKA bereit und mindert den Mietrückstand nicht
  const vorausBka = bkaVorauszahlung(faellig, nichtFaellige, zahlungen);
  const saldo = aufCent(basis.rueckstand + vorausBka);
  if (saldo >= 0) {
    return { ...basis, rueckstand: saldo, vorauszahlung: vorausBka, nichtFaellig, bkaOhneForderung };
  }

  // Vorauszahlung auf die Miete ist nur, was nach dem letzten Fälligkeitstag eingezahlt oder ausdrücklich
  // einem kommenden Monat zugeordnet wurde und die kommende Miete deckt; was davor schon zu viel war,
  // bleibt Guthaben. Der Zahltag entscheidet, nicht der Trigger-Monat: Die DB ordnet erst ab dem 28. dem
  // Folgemonat zu, gezahlt wird die Folgemiete aber ab etwa dem 16. (28.10.2026 live: 320 € am 25.,
  // 725 € am 25., 100 € am 21.). BKA-Zahlungen sind oben schon verrechnet.
  const monat = heute.slice(0, 7);
  const kommenderMonat = stichtag.getDate() >= FAELLIGKEITSTAG
    ? isoTag(new Date(stichtag.getFullYear(), stichtag.getMonth() + 1, 1)).slice(0, 7)
    : monat;
  const letzterFaelligkeitstag = isoTag(
    new Date(stichtag.getFullYear(), stichtag.getMonth() - (stichtag.getDate() >= FAELLIGKEITSTAG ? 0 : 1), FAELLIGKEITSTAG)
  );
  // Rücklastschriften heben eine Zahlung auf; Auszahlungen und Erstattungen sind keine Vorauszahlung. Eine
  // Rücklastschrift hebt nur auf, was seither gezahlt wurde (nach Buchungstag): Platzt nach dem 8. die Lastschrift
  // von vor dem 8., blieb bis zum 29.10.2026 die spätere Vorauszahlung auf der Strecke (Prüfung 29.10.2026)
  const seitherGezahlt = zahlungen
    .filter((z) =>
      zaehltImMietkonto(z) &&
      z.kategorie !== 'Betriebskostenabrechnung' &&
      ((z.buchungsdatum as string).slice(0, 10) > letzterFaelligkeitstag ||
        (typeof z.zugeordneter_monat === 'string' && z.zugeordneter_monat.slice(0, 7) >= kommenderMonat))
    )
    .sort((a, b) => (a.buchungsdatum as string).localeCompare(b.buchungsdatum as string))
    .reduce((s, z) => {
      const betrag = Number(z.betrag) || 0;
      if (betrag > 0) return s + betrag;
      return z.kategorie === 'Rücklastschrift' ? Math.max(0, s + betrag) : s;
    }, 0);

  // Gedeckt wird, was angelegt und noch nicht fällig ist, und die kommende Monatsmiete, solange die
  // Sollstellung (05:00 UTC am 1.) sie noch nicht angelegt hat: ab dem 8. die des Folgemonats, davor die
  // des laufenden. Dazu Zahlungen auf spätere Monate ohne Monatsmiete. Nie außerhalb der Laufzeit.
  const vertrag = mietvertrag as SollVertrag;
  const laeuftIm = (m: string) => laeuftImMonat(vertrag, m);
  const mietmonate = new Set(mitMonat.filter(istMonatsmiete).map((f) => (f.sollmonat as string).slice(0, 7)));
  // Erwartet wird genau, was die Sollstellung anlegen wird (Vertragsmiete, anteilig bei Beginn/Ende)
  const kommendeMiete = mietmonate.has(kommenderMonat) ? 0 : Math.max(0, sollMonatsmiete(vertrag, kommenderMonat));
  const aufSpaetereMonate = zahlungen
    .filter((z) => {
      if (!zaehltImMietkonto(z) || z.kategorie === 'Betriebskostenabrechnung' || typeof z.zugeordneter_monat !== 'string') return false;
      const m = z.zugeordneter_monat.slice(0, 7);
      return m > kommenderMonat && !mietmonate.has(m) && laeuftIm(m);
    })
    .reduce((s, z) => s + (Number(z.betrag) || 0), 0);
  const deckung = Math.max(0, summeNichtFaellig - vorausBka) + kommendeMiete + Math.max(0, aufSpaetereMonate);

  const vorausMiete = aufCent(Math.min(-saldo, deckung, seitherGezahlt));
  const vorauszahlung = aufCent(vorausBka + vorausMiete);

  return { ...basis, rueckstand: aufCent(saldo + vorausMiete), vorauszahlung, nichtFaellig, bkaOhneForderung };
}

// Einfache Berechnung für Miete-Zahlungen (alle mit Kategorie "Miete")
export const calculateMieteZahlungen = (zahlungen: any[]): number => {
  return zahlungen
    .filter(z => z.kategorie === 'Miete')
    .reduce((sum, z) => sum + (Number(z.betrag) || 0), 0);
};

// Berechnung der gesamten Rücklastschrift-Gebühren
export const calculateRuecklastschriftGebuehren = (zahlungen: any[]): number => {
  return zahlungen
    .filter(z => z.kategorie === 'Rücklastschrift')
    .reduce((sum, z) => sum + (Number(z.ruecklastschrift_gebuehr) || 0), 0);
};

/**
 * Nicht negativer Euro-Betrag aus Text nach denselben Regeln wie leseEuroBetrag (src/utils/euroBetrag.ts), das hier
 * nicht importiert werden kann: „1200“, „1200,50“, „1200.50“, „1.200,50“ und „1.234.567“ werden gelesen; „1.200“ ist
 * mehrdeutig (Tausenderpunkt oder Tippfehler) und ergibt undefined, ebenso Unlesbares. euroBetrag.test.ts vergleicht beide.
 */
function leseEuroText(text: string): number | undefined {
  let t = text.trim();
  if (/^\d{1,3}(\.\d{3})+,\d*$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3}){2,}$/.test(t)) t = t.replace(/\./g, '');
  else if (/^(?!0\.)\d+\.\d{3}$/.test(t)) return undefined;
  else t = t.replace(/^(\d+),(\d*)$/, '$1.$2');
  // „12,345“: drei Nachkommastellen hat kein Euro-Betrag (wie leseKautionsbetrag)
  if (/^[1-9]\d{0,2}\.\d{3}$/.test(t)) return undefined;
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return undefined;
  const zahl = Number(t);
  return Number.isFinite(zahl) ? zahl : undefined;
}

/**
 * Betrag einer Forderung aus einem Eingabefeld (Vertragsansicht, „Forderung erstellen“). Negativ ist erlaubt
 * (BKA-Guthaben, Gutschrift), 0 auch (bewusst erlassen). `null`: leer. `undefined`: kein eindeutiger Betrag —
 * das Feld zeigt dann EURO_BETRAG_HINWEIS. Bis zum 27.10.2026 wurde ein leeres Feld per `parseFloat(...) || 0`
 * still eine Forderung über 0 €; bis zum 30.11.2026 wurde „1.200“ still zu 1,20 € (Abnahmeprüfung 30.11.2026, 3.4).
 */
export function leseForderungsbetrag(text: string): number | null | undefined {
  const roh = String(text ?? '').trim();
  if (!roh) return null;
  const negativ = roh.startsWith('-');
  const betrag = leseEuroText(negativ ? roh.slice(1) : roh);
  if (betrag === undefined) return undefined;
  const gerundet = Math.round(betrag * 100) / 100;
  if (!Number.isFinite(gerundet)) return undefined;
  const mitVorzeichen = negativ ? -gerundet : gerundet;
  return mitVorzeichen === 0 ? 0 : mitVorzeichen; // kein „-0,00“
}

// ---- Offene Posten und Rückstand seit (bis 30.10.2026 src/utils/rueckstandSeit.ts) ----

/** Cent-Reste machen ein Konto nicht „seit Jahren“ offen */
const TOLERANZ = 1;

const faelligAm = (f: KontoForderung): string => (f.faelligkeitsdatum ?? f.sollmonat ?? '').slice(0, 10);

/**
 * Positive fällige Forderungen, jüngste zuerst — offen sind nach § 366 Abs. 2 BGB die jüngsten. Bei gleicher
 * Fälligkeit gilt die Monatsmiete als zuerst getilgt (die lästigere Schuld), Gebühr und Nachzahlung bleiben offen.
 * Bis zum 30.10.2026 entschied dort die Reihenfolge der Abfrage; der Server (send-mahnung) hätte anders zählen können.
 */
const juengsteZuerst = (faellige: readonly KontoForderung[]): KontoForderung[] =>
  faellige
    .filter((f) => !!faelligAm(f) && (Number(f.sollbetrag) || 0) > 0)
    .sort((a, b) => faelligAm(b).localeCompare(faelligAm(a)) || Number(istMonatsmiete(a)) - Number(istMonatsmiete(b)));

/**
 * Seit wann ein Rückstand offen ist (29.10.2026, Prüfung der Rückstandsliste), als Monat (JJJJ-MM): Jede Zahlung
 * deckt zuerst den Monat, dem sie zugeordnet ist (`zugeordneter_monat`, sonst der Buchungsmonat); was übrig
 * bleibt, deckt die ältesten offenen Monate. Genannt wird der älteste Monat, der danach noch offen ist.
 * Wer den Juli ausließ und seitdem jeden Monat pünktlich zahlt, ist so seit Juli im Rückstand — die erste
 * Fassung verteilte alle Zahlungen auf die älteste Schuld und nannte Oktober (Review). Am Saldo ändert das
 * nichts; der kommt weiter aus berechneMietkontostand. Bleibt kein Monat offen (BKA-Sonderfälle der
 * Kontoführung), der älteste offene Monat nach § 366 Abs. 2 BGB.
 */
export function rueckstandSeit(
  faellige: readonly KontoForderung[],
  zahlungen: readonly KontoZahlung[],
  rueckstand: number
): string | null {
  if (!(rueckstand > 0)) return null;
  const offenJe = new Map<string, number>();
  for (const f of faellige) {
    const monat = faelligAm(f).slice(0, 7);
    if (monat) offenJe.set(monat, (offenJe.get(monat) ?? 0) + (Number(f.sollbetrag) || 0));
  }
  let ueberschuss = 0;
  for (const z of zahlungen) {
    if (!zaehltImMietkonto(z)) continue;
    const monat = zahlungsMonat(z);
    const betrag = Number(z.betrag) || 0;
    if (offenJe.has(monat)) offenJe.set(monat, (offenJe.get(monat) as number) - betrag);
    else ueberschuss += betrag;
  }
  const monate = [...offenJe.keys()].sort();
  for (const monat of monate) {
    const offen = offenJe.get(monat) as number;
    if (offen < 0) {
      ueberschuss -= offen;
      offenJe.set(monat, 0);
    }
  }
  for (const monat of monate) {
    if (ueberschuss <= 0) break;
    const deckung = Math.min(ueberschuss, offenJe.get(monat) as number);
    offenJe.set(monat, (offenJe.get(monat) as number) - deckung);
    ueberschuss -= deckung;
  }
  const aeltester = monate.find((monat) => (offenJe.get(monat) as number) > TOLERANZ);
  if (aeltester) return aeltester;

  let summe = 0;
  const offen = juengsteZuerst(faellige);
  for (const f of offen) {
    summe += Number(f.sollbetrag) || 0;
    if (summe >= rueckstand - 0.005) return faelligAm(f).slice(0, 7);
  }
  return offen.length > 0 ? faelligAm(offen[offen.length - 1]).slice(0, 7) : null;
}

/** Ein offener Posten eines Rückstands, wie ihn das Mahnschreiben aufzählt */
export interface OffenerPosten {
  /** JJJJ-MM des Sollmonats; leer bei einem Rest ohne passende Forderung */
  monat: string;
  betrag: number;
  art: 'Miete' | 'Rücklastschriftgebühr' | 'Betriebskostennachzahlung' | 'Sonstige Forderung';
}

/** Art einer Forderung im Mahnschreiben; „Sonstige Forderung“ auch für den Typ Sonstige (30.11.2026) */
const artDerForderung = (f: KontoForderung): OffenerPosten['art'] =>
  istMonatsmiete(f) ? 'Miete'
    : f.ruecklastschrift_am ? 'Rücklastschriftgebühr'
      : f.typ === 'BKA' ? 'Betriebskostennachzahlung' : 'Sonstige Forderung';

/** Betrag in ganzen Cent — die Zuordnung rechnet ohne Gleitkommareste */
const inCent = (betrag: unknown): number => Math.round((Number(betrag) || 0) * 100);

interface ZugeordneterPosten {
  f: KontoForderung;
  /** Fälligkeitsmonat JJJJ-MM: der Monat, dem Zahlungen zugeordnet werden (wie in rueckstandSeit) */
  faelligMonat: string;
  art: OffenerPosten['art'];
  /** Forderung und offener Rest in Cent */
  cent: number;
  offen: number;
}

/**
 * Reihenfolge, in der Zahlungen die Posten decken: der ältere Fälligkeitsmonat zuerst, im selben Monat die Monatsmiete
 * zuerst (die lästigere Schuld, § 366 Abs. 2 BGB — wie juengsteZuerst), dann nach Fälligkeitstag.
 */
const deckungsfolge = (a: ZugeordneterPosten, b: ZugeordneterPosten): number =>
  a.faelligMonat.localeCompare(b.faelligMonat) ||
  Number(b.art === 'Miete') - Number(a.art === 'Miete') ||
  faelligAm(a.f).localeCompare(faelligAm(b.f));

/**
 * Welche fälligen Forderungen nach den Zahlungen offen sind (Abnahmeprüfung 30.11.2026, 1.3), mit derselben
 * Monatszuordnung wie rueckstandSeit: Jede Zahlung deckt zuerst den Monat, dem sie zugeordnet ist (`zugeordneter_monat`,
 * sonst der Buchungsmonat), im Monat die Monatsmiete zuerst; was übrig bleibt oder keinem Monat mit Forderung gilt, deckt
 * die ältesten offenen Posten. Eine Gutschrift (negative Forderung außer BKA, etwa eine Minderung) zählt wie eine Zahlung
 * in ihrem Monat. BKA-Zahlungen sind für die BKA bestimmt (§ 366 Abs. 1 BGB): Sie decken nur fällige BKA-Nachzahlungen,
 * ältere zuerst; was darüber hinausgeht, tilgt keine Miete — wie im Mietkontostand (bkaAnrechnung, bkaVorauszahlung).
 *
 * Zuletzt wird die Summe an den Rückstand angeglichen, der im Schreiben steht (berechneMietkontostand, höchstens der
 * eingetragene Betrag): Ist er kleiner (ein noch nicht ausgezahltes BKA-Guthaben, ein von Hand gesenkter Betrag), gilt
 * der Unterschied als Zahlung auf die ältesten Posten; ist er größer (eine Rücklastschrift ohne Monat mit Forderung),
 * bleiben die jüngsten gedeckten Posten offen (§ 366 Abs. 2 BGB), und was dann noch fehlt, steht ohne Monat.
 *
 * Liegt der Betrag im Schreiben unter dem des Mietkontos (`obergrenze`, von Hand gesenkt), gilt der Unterschied zuerst
 * als erlassen bei Gebühren, sonstigen Forderungen und BKA-Nachzahlungen, erst danach bei Mieten — wer den Betrag
 * senkt, verzichtet in aller Regel auf Nebenforderungen, nicht auf Miete (Review 30.11.2026).
 *
 * Bis dahin galten nach § 366 Abs. 2 BGB einfach die jüngsten Forderungen als offen: Juli offen, Oktober zur Hälfte,
 * November bezahlt — das Schreiben nannte „Oktober 400 €, November 800 €“, und Stufe 3 war freigegeben.
 */
function zuordnung(
  faellige: readonly KontoForderung[],
  zahlungen: readonly KontoZahlung[],
  /** null: ohne Angleichung an einen Kontostand (nur offenBisFaelligkeit) */
  rueckstand: number | null,
  obergrenze?: number | null,
): { posten: ZugeordneterPosten[]; restCent: number } {
  const posten: ZugeordneterPosten[] = faellige
    .filter((f) => !!faelligAm(f) && inCent(f.sollbetrag) > 0)
    .map((f) => ({
      f,
      faelligMonat: faelligAm(f).slice(0, 7),
      art: artDerForderung(f),
      cent: inCent(f.sollbetrag),
      offen: inCent(f.sollbetrag),
    }))
    .sort(deckungsfolge);
  const decke = (p: ZugeordneterPosten, verfuegbar: number): number => {
    const teil = Math.max(0, Math.min(verfuegbar, p.offen));
    p.offen -= teil;
    return teil;
  };

  // BKA-Zahlungen nur auf BKA-Nachzahlungen
  let bka = zahlungen
    .filter((z) => zaehltImMietkonto(z) && z.kategorie === 'Betriebskostenabrechnung')
    .reduce((s, z) => s + Math.max(0, inCent(z.betrag)), 0);
  for (const p of posten) {
    if (bka <= 0) break;
    if (p.art === 'Betriebskostennachzahlung') bka -= decke(p, bka);
  }

  // Zahlungen und Gutschriften decken zuerst ihren Monat
  const jeMonat = new Map<string, number>();
  const dazu = (monat: string, cent: number) => jeMonat.set(monat, (jeMonat.get(monat) ?? 0) + cent);
  for (const f of faellige) {
    if (f.typ !== 'BKA' && faelligAm(f) && inCent(f.sollbetrag) < 0) dazu(faelligAm(f).slice(0, 7), -inCent(f.sollbetrag));
  }
  for (const z of zahlungen) {
    if (zaehltImMietkonto(z) && z.kategorie !== 'Betriebskostenabrechnung') dazu(zahlungsMonat(z), inCent(z.betrag));
  }
  let ueberschuss = 0;
  for (const [monat, summe] of jeMonat) {
    let rest = summe;
    for (const p of posten) {
      if (rest <= 0) break;
      if (p.faelligMonat === monat) rest -= decke(p, rest);
    }
    // Negativ bei einer Rücklastschrift, die mehr aufhebt, als im Monat gezahlt wurde
    ueberschuss += rest;
  }
  // Der Rest deckt die ältesten offenen Posten
  for (const p of posten) {
    if (ueberschuss <= 0) break;
    ueberschuss -= decke(p, ueberschuss);
  }

  // An den Rückstand des Schreibens angleichen
  let differenz = rueckstand === null ? 0 : posten.reduce((s, p) => s + p.offen, 0) - Math.max(0, Math.round(rueckstand * 100));
  for (const p of posten) {
    if (differenz <= 0) break;
    differenz -= decke(p, differenz);
  }
  for (let i = posten.length - 1; i >= 0 && differenz < 0; i--) {
    const wieder = Math.min(posten[i].cent - posten[i].offen, -differenz);
    posten[i].offen += wieder;
    differenz += wieder;
  }
  let restCent = Math.max(0, -differenz);

  // Von Hand gesenkter Betrag im Schreiben: zuerst Rest ohne Monat, dann Nebenforderungen, zuletzt Mieten
  if (typeof obergrenze === 'number' && Number.isFinite(obergrenze) && obergrenze >= 0) {
    let zuViel = posten.reduce((s, p) => s + p.offen, 0) + restCent - Math.round(obergrenze * 100);
    const weg = Math.min(Math.max(0, zuViel), restCent);
    restCent -= weg;
    zuViel -= weg;
    for (const nurMiete of [false, true]) {
      for (const p of posten) {
        if (zuViel <= 0) break;
        if ((p.art === 'Miete') === nurMiete) zuViel -= decke(p, zuViel);
      }
    }
  }
  return { posten, restCent };
}

/**
 * Die offenen Posten eines Rückstands, ältester zuerst (29.10.2026, Prüfung: das Mahnschreiben kündigte „folgende
 * Mietzahlungen“ an und zählte keine auf).
 *
 * Mit `zahlungen` (seit 30.11.2026, Dialog und send-mahnung) nach der Monatszuordnung von rueckstandSeit (zuordnung):
 * Ein bezahlter Monat erscheint nie als offen. Ohne `zahlungen` wie bisher: Offen sind nach § 366 Abs. 2 BGB die
 * jüngsten fälligen Forderungen. In beiden Fällen steht, was der Rückstand über die Forderungen hinaus ausmacht, als
 * „Sonstige Forderung“ ohne Monat.
 */
export function offenePosten(
  faellige: readonly KontoForderung[],
  rueckstand: number,
  zahlungen?: readonly KontoZahlung[],
  /** Betrag im Schreiben, wenn kleiner als `rueckstand` (nur mit `zahlungen`); siehe zuordnung */
  obergrenze?: number | null,
): OffenerPosten[] {
  if (zahlungen) {
    const { posten, restCent } = zuordnung(faellige, zahlungen, rueckstand, obergrenze);
    const liste: OffenerPosten[] = posten
      .filter((p) => p.offen > 0)
      .map((p) => ({ monat: (p.f.sollmonat ?? faelligAm(p.f)).slice(0, 7), betrag: p.offen / 100, art: p.art }));
    if (restCent > 0) liste.push({ monat: '', betrag: restCent / 100, art: 'Sonstige Forderung' });
    return liste;
  }
  let rest = Math.round(rueckstand * 100) / 100;
  const posten: OffenerPosten[] = [];
  for (const f of juengsteZuerst(faellige)) {
    if (rest <= 0.005) break;
    const teil = Math.round(Math.min(rest, Number(f.sollbetrag) || 0) * 100) / 100;
    posten.push({ monat: (f.sollmonat ?? faelligAm(f)).slice(0, 7), betrag: teil, art: artDerForderung(f) });
    rest = Math.round((rest - teil) * 100) / 100;
  }
  if (rest > 0.005) posten.push({ monat: '', betrag: rest, art: 'Sonstige Forderung' });
  return posten.reverse();
}

/**
 * Der Mietanteil eines Rückstands (Review 29.10.2026): die offenen Posten (offenePosten, mit `zahlungen` nach der
 * Monatszuordnung), davon nur Monatsmieten — eine Betriebskostennachzahlung, Rücklastschriftgebühr oder sonstige
 * Forderung ist keine Miete.
 */
export function mietrueckstand(
  faellige: readonly KontoForderung[],
  rueckstand: number,
  zahlungen?: readonly KontoZahlung[],
): number {
  const miete = offenePosten(faellige, rueckstand, zahlungen).filter((p) => p.art === 'Miete').reduce((s, p) => s + p.betrag, 0);
  return Math.round(miete * 100) / 100;
}

/**
 * Wie viel von den Forderungen, die bis `bisTag` (JJJJ-MM-TT) fällig waren, nach der Monatszuordnung noch offen ist;
 * ein Rest ohne Monat zählt mit. Für die Mahnfolge (src/utils/mahnfolge.ts, Review 30.11.2026): Sind die bei der
 * letzten Mahnung fälligen Posten gedeckt, ist die Folge ausgeglichen. `rueckstand` null: ohne Angleichung an den
 * Kontostand (für einen vergangenen Tag mit den Forderungen bis zu dessen Monat, damit eine vorab gezahlte Monatsmiete
 * ihren Monat deckt und nicht als Überschuss einen älteren).
 */
export function offenBisFaelligkeit(
  forderungen: readonly KontoForderung[],
  rueckstand: number | null,
  zahlungen: readonly KontoZahlung[],
  bisTag: string,
): number {
  const { posten, restCent } = zuordnung(forderungen, zahlungen, rueckstand);
  const cent = posten.filter((p) => faelligAm(p.f) <= bisTag.slice(0, 10)).reduce((s, p) => s + p.offen, 0) + restCent;
  return cent / 100;
}

/** Offene Miete je Sollmonat (JJJJ-MM), ältester zuerst — nur Monatsmieten (30.11.2026) */
export function offeneMietenJeMonat(posten: readonly OffenerPosten[]): Array<{ monat: string; betrag: number }> {
  const jeMonat = new Map<string, number>();
  for (const p of posten) {
    if (p.art === 'Miete' && /^\d{4}-\d{2}$/.test(p.monat)) jeMonat.set(p.monat, (jeMonat.get(p.monat) ?? 0) + inCent(p.betrag));
  }
  return [...jeMonat.entries()]
    .filter(([, cent]) => cent > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([monat, cent]) => ({ monat, betrag: cent / 100 }));
}

const monatsNummer = (monat: string): number => Number(monat.slice(0, 4)) * 12 + Number(monat.slice(5, 7)) - 1;

/** Tatbestand des § 543 Abs. 2 Satz 1 Nr. 3 BGB: Buchstabe a oder b */
export type KuendigungsVariante = 'a' | 'b';

/**
 * Welche Variante des § 543 Abs. 2 Satz 1 Nr. 3 BGB die offene Miete trägt (Abnahmeprüfung 30.11.2026, 1.3), mit
 * § 569 Abs. 3 Nr. 1 BGB für Wohnraum:
 * - a: für zwei aufeinanderfolgende Termine (Monate) mit Miete in Verzug, die zusammen eine Monatsmiete übersteigt;
 * - b: in einem Zeitraum über mehr als zwei Termine mit Miete in Verzug, die zwei Monatsmieten erreicht.
 * Gezählt wird je Monat die offene Miete nach der Monatszuordnung (offeneMietenJeMonat), ohne BKA, Gebühren und
 * sonstige Forderungen. Bis dahin genügte „Rückstand > eine Monatsmiete“, gleich aus welchen Monaten. Ohne Miete: null.
 */
export function kuendigungsVariante(
  offeneMieten: ReadonlyArray<{ monat: string; betrag: number }>,
  monatsmiete: number,
): KuendigungsVariante | null {
  const miete = inCent(monatsmiete);
  if (miete <= 0) return null;
  const monate = offeneMieten
    .filter((m) => /^\d{4}-\d{2}$/.test(m.monat) && inCent(m.betrag) > 0)
    .map((m) => ({ nr: monatsNummer(m.monat), cent: inCent(m.betrag) }))
    .sort((x, y) => x.nr - y.nr);
  for (let i = 0; i + 1 < monate.length; i++) {
    if (monate[i + 1].nr - monate[i].nr === 1 && monate[i].cent + monate[i + 1].cent > miete) return 'a';
  }
  const summe = monate.reduce((s, m) => s + m.cent, 0);
  if (monate.length >= 2 && summe >= 2 * miete && monate[monate.length - 1].nr - monate[0].nr >= 2) return 'b';
  return null;
}

/**
 * Trägt der Mietrückstand die fristlose Kündigung der Mahnstufe 3? Seit 30.11.2026 nach den Varianten a und b
 * (kuendigungsVariante) über die offene Miete je Monat. Dialog und send-mahnung entscheiden mit dieser einen Regel.
 */
export function kuendigungsrueckstandErreicht(
  offeneMieten: ReadonlyArray<{ monat: string; betrag: number }>,
  monatsmiete: number,
): boolean {
  return kuendigungsVariante(offeneMieten, monatsmiete) !== null;
}

/** Ergebnis der Stufe-3-Prüfung (pruefeKuendigungsrueckstand) */
export interface KuendigungsPruefung {
  erreicht: boolean;
  /** Variante, mit der das Kündigungsrecht entstand */
  variante: KuendigungsVariante | null;
  /** Fälligkeitstermin (JJJJ-MM-TT), an dem das Kündigungsrecht entstand; seither nicht vollständig ausgeglichen */
  entstandenAm: string | null;
  /** Rückstand, an den die Posten angeglichen sind: Mietkonto, höchstens der Betrag im Schreiben */
  rueckstand: number;
  /** Summe der offenen Monatsmieten heute */
  mietrueckstand: number;
  monatsmiete: number;
  /** Offene Posten in der Monatszuordnung, ältester zuerst — so stehen sie im Schreiben */
  posten: OffenerPosten[];
  offeneMieten: Array<{ monat: string; betrag: number }>;
}

/** So lange nach einem Tag gilt eine Rücklastschrift noch als Rückbuchung einer Zahlung von diesem Tag */
export const RUECKLASTSCHRIFT_FENSTER_TAGE = 14;

const tagesende = (tag: string): Date => {
  const [jahr, monat, t] = tag.split('-').map(Number);
  return new Date(jahr, monat - 1, t, 23, 59);
};
const tagVerschoben = (tag: string, tage: number): string => {
  const [jahr, monat, t] = tag.split('-').map(Number);
  return isoTag(new Date(jahr, monat - 1, t + tage, 12));
};

/**
 * Offene Miete am Ende eines Tages: fällig bis dahin, Zahlungen gebucht bis dahin, dazu Rücklastschriften der folgenden
 * 14 Tage — eine geplatzte Lastschrift hat nie bezahlt.
 */
function offeneMietenAm(
  vertrag: SollVertrag,
  forderungen: readonly KontoForderung[],
  zahlungen: readonly KontoZahlung[],
  tag: string,
): Array<{ monat: string; betrag: number }> {
  const fensterEnde = tagVerschoben(tag, RUECKLASTSCHRIFT_FENSTER_TAGE);
  const gebucht = zahlungen.filter((z) => {
    const am = (z.buchungsdatum ?? '').slice(0, 10);
    return !!am && (am <= tag || (z.kategorie === 'Rücklastschrift' && am <= fensterEnde));
  });
  const stichtag = tagesende(tag);
  const konto = Math.max(0, berechneMietkontostand(vertrag, forderungen, gebucht, stichtag).rueckstand);
  return offeneMietenJeMonat(offenePosten(nurFaelligeForderungen(forderungen.filter((f) => f.sollmonat), stichtag), konto, gebucht));
}

/**
 * Wann das Recht zur fristlosen Kündigung wegen Zahlungsverzugs entstand und ob es noch besteht (Review 30.11.2026).
 * § 543 Abs. 2 Satz 2 BGB: Ein entstandenes Kündigungsrecht entfällt nur, wenn der Vermieter vorher vollständig
 * befriedigt wird. Eine Teilzahlung unter die Schwelle lässt es bestehen. Geprüft wird deshalb an jedem
 * Fälligkeitstermin einer Monatsmiete, ob Variante a oder b vorlag (kuendigungsVariante mit der Monatszuordnung dieses
 * Tages); an jedem Zahltag und Termin, ob die Miete vollständig ausgeglichen war — dann beginnt die Prüfung neu.
 * Liefert den ersten Termin seit dem letzten vollständigen Ausgleich, an dem das Recht entstand, sonst null.
 * Vereinfachung: Maßstab ist die heutige Monatsmiete, auch für Termine vor einer Mieterhöhung.
 */
export function kuendigungsrechtEntstanden(
  vertrag: SollVertrag,
  forderungen: readonly KontoForderung[],
  zahlungen: readonly KontoZahlung[],
  heute: string,
  monatsmiete: number,
): { am: string; variante: KuendigungsVariante } | null {
  const termine = new Set(
    forderungen
      .filter((f) => f.sollmonat && istMonatsmiete(f) && inCent(f.sollbetrag) > 0 && !!faelligAm(f) && faelligAm(f) <= heute)
      .map(faelligAm),
  );
  const zahltage = zahlungen
    .filter((z) => zaehltImMietkonto(z) && (z.buchungsdatum as string).slice(0, 10) <= heute)
    .map((z) => (z.buchungsdatum as string).slice(0, 10));
  const tage = [...new Set([...termine, ...zahltage])].sort();
  let entstanden: { am: string; variante: KuendigungsVariante } | null = null;
  for (const tag of tage) {
    const offen = offeneMietenAm(vertrag, forderungen, zahlungen, tag);
    if (offen.length === 0) {
      entstanden = null; // vollständig befriedigt
      continue;
    }
    if (entstanden || !termine.has(tag)) continue;
    const variante = kuendigungsVariante(offen, monatsmiete);
    if (variante) entstanden = { am: tag, variante };
  }
  return entstanden;
}

/**
 * Stufe-3-Prüfung aus allen Forderungen und Zahlungen eines Vertrags (30.11.2026): Rückstand nach
 * berechneMietkontostand, höchstens `obergrenze` (der Betrag im Schreiben; ungültig oder fehlend zählt nicht), die
 * offenen Posten nach der Monatszuordnung. Die Kündigung ist zulässig, solange heute Miete offen ist und das Recht seit
 * dem letzten vollständigen Ausgleich an einem Fälligkeitstermin entstand (kuendigungsrechtEntstanden, § 543 Abs. 2
 * Satz 2 BGB) — bis zum Review vom 30.11.2026 zählte nur der heutige Stand, und eine Teilzahlung unter die Schwelle
 * sperrte die Kündigung. Der Mahndialog und send-mahnung rufen genau diese Funktion mit den Daten der Datenbank auf.
 */
export function pruefeKuendigungsrueckstand(
  mietvertrag: SollVertrag,
  forderungen: readonly KontoForderung[],
  zahlungen: readonly KontoZahlung[],
  stichtag: Date = new Date(),
  obergrenze?: number | null,
): KuendigungsPruefung {
  const konto = Math.max(0, berechneMietkontostand(mietvertrag, forderungen, zahlungen, stichtag).rueckstand);
  const grenze = typeof obergrenze === 'number' && Number.isFinite(obergrenze) && obergrenze >= 0 ? obergrenze : null;
  const rueckstand = aufCent(grenze === null ? konto : Math.min(konto, grenze));
  const posten = offenePosten(nurFaelligeForderungen(forderungen.filter((f) => f.sollmonat), stichtag), konto, zahlungen, grenze);
  const offeneMieten = offeneMietenJeMonat(posten);
  const mietrueckstandHeute = aufCent(offeneMieten.reduce((s, m) => s + m.betrag, 0));
  const monatsmiete = aufCent((Number(mietvertrag?.kaltmiete) || 0) + (Number(mietvertrag?.betriebskosten) || 0));
  const heute = isoTag(stichtag);
  let entstehung: { am: string; variante: KuendigungsVariante } | null = null;
  if (mietrueckstandHeute > 0) {
    entstehung = kuendigungsrechtEntstanden(mietvertrag, forderungen, zahlungen, heute, monatsmiete);
    if (!entstehung) {
      const varianteHeute = kuendigungsVariante(offeneMieten, monatsmiete);
      if (varianteHeute) entstehung = { am: heute, variante: varianteHeute };
    }
  }
  return {
    erreicht: entstehung !== null,
    variante: entstehung?.variante ?? null,
    entstandenAm: entstehung?.am ?? null,
    rueckstand,
    mietrueckstand: mietrueckstandHeute,
    monatsmiete,
    posten,
    offeneMieten,
  };
}

const euroText = (betrag: number): string =>
  betrag.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Warum Stufe 3 nicht geht — derselbe Satz im Dialog und in send-mahnung; null, wenn die Kündigung getragen ist */
export function kuendigungsSperrgrund(p: KuendigungsPruefung): string | null {
  if (p.erreicht) return null;
  if (!(p.monatsmiete > 0)) return 'Keine fristlose Kündigung möglich: Am Vertrag ist keine Monatsmiete hinterlegt.';
  if (!(p.mietrueckstand > 0)) return 'Keine fristlose Kündigung möglich: Es ist keine Miete offen.';
  return `Keine fristlose Kündigung möglich: Offen sind ${euroText(p.mietrueckstand)} € Miete. Nötig ist, dass seit dem ` +
    'letzten vollständigen Ausgleich an einem Fälligkeitstermin ein Rückstand aus zwei aufeinanderfolgenden Monaten von ' +
    `zusammen mehr als einer Monatsmiete (${euroText(p.monatsmiete)} €) oder über mehr als zwei Monate von mindestens zwei ` +
    `Monatsmieten (${euroText(2 * p.monatsmiete)} €) bestand, § 543 Abs. 2 Satz 1 Nr. 3, § 569 Abs. 3 Nr. 1 BGB. ` +
    'Betriebskostennachzahlungen, Gebühren und sonstige Forderungen zählen dafür nicht.';
}

/**
 * Mietanteil des Rückstands am Stichtag (Summe der offenen Monatsmieten nach der Monatszuordnung), wie Mahndialog und
 * send-mahnung ihn über pruefeKuendigungsrueckstand bilden.
 */
export function mietanteilAmStichtag(
  mietvertrag: unknown,
  forderungen: readonly KontoForderung[],
  zahlungen: readonly KontoZahlung[],
  stichtag: Date = new Date()
): number {
  return pruefeKuendigungsrueckstand(mietvertrag as SollVertrag, forderungen, zahlungen, stichtag).mietrueckstand;
}

/**
 * Mietrückstand in Monatsmieten (Kaltmiete + Betriebskosten), auf eine Nachkommastelle abgerundet: 1,95 ist
 * noch keine zwei Monatsmieten (Review: gerundet stand dort „2“). Unter 0,1 und ohne Miete: null.
 */
export function rueckstandInMonatsmieten(mietrueckstandBetrag: number, monatsmiete: number): number | null {
  if (!(mietrueckstandBetrag > 0) || !(monatsmiete > 0)) return null;
  const anzahl = Math.floor((mietrueckstandBetrag / monatsmiete) * 10 + 1e-9) / 10;
  return anzahl >= 0.1 ? anzahl : null;
}

/** „2026-09“ → „September 2026“ */
export const monatText = (monat: string): string => {
  const [jahr, m] = monat.split('-').map(Number);
  return new Date(jahr, m - 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
};
