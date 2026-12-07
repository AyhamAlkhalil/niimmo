/**
 * Gesetzliche Kündigungsfristen: frühestes Ende eines Mietverhältnisses aus dem Zugang der ordentlichen Kündigung.
 *
 * Bis zum 30.11.2026 bestätigte die Kündigungsbestätigung jedes eingetragene Ende: Zugang 10.11.2026, Wunsch des
 * Mieters 31.12.2026 → „endet damit zum 31.12.2026“, gesetzlich frühestens 28.02.2027. Die schriftliche Bestätigung
 * kann als Aufhebungsvertrag gelten, zwei Monatsmieten wären weg (Abnahmeprüfung 30.11.2026, Befund 1.2). Der
 * Kündigungsverzicht am Vertrag wurde im Kündigungsweg nirgends gelesen.
 *
 * App (`src/utils/kuendigungsfristen.ts`) und MCP-Server (`mcp/werkzeuge/vertraege.ts`) rechnen mit dieser Datei.
 * Ohne Importe halten, damit Vitest und Deno sie gleichermaßen laden.
 *
 * Regeln:
 * - Wohnraum, § 573c Abs. 1 S. 1 BGB: Zugang spätestens am dritten Werktag eines Kalendermonats → Ablauf des
 *   übernächsten Monats. Der Samstag zählt hier als Werktag (BGH, Urteil vom 27.04.2005, VIII ZR 206/04).
 *   Vermieter: + 3 Monate nach fünf, + 6 Monate nach acht Jahren seit der Überlassung (§ 573c Abs. 1 S. 2 BGB),
 *   gerechnet bis zum Zugang der Kündigung.
 * - Geschäftsräume, § 580a Abs. 2 BGB: Zugang spätestens am dritten Werktag eines Kalendervierteljahres → Ablauf
 *   des nächsten Kalendervierteljahres; für beide Seiten gleich.
 * - Garage, Stellplatz (eigenständig vermietet), § 580a Abs. 1 Nr. 3 BGB: wie der Mieter beim Wohnraum, ohne
 *   Verlängerung für den Vermieter.
 * - Außerordentliche Kündigung mit gesetzlicher Frist (§ 573d Abs. 2, § 580a Abs. 4 BGB): Grundfrist, ohne
 *   Verlängerung und ohne Kündigungsverzicht.
 * - Werktage: Montag bis Samstag ohne die gesetzlichen Feiertage in Niedersachsen (alle Objekte liegen dort, der
 *   Sitz in Sehnde ebenso). Den Samstag auch beim Gewerbe mitzuzählen ist die vorsichtige Wahl: Das Zeitfenster wird
 *   kürzer, das errechnete Ende nie früher als das gesetzliche.
 * - Fällt der dritte Werktag selbst auf einen Samstag (Review 30.11.2026): Ob § 193 BGB den letzten Tag der Karenzfrist
 *   dann auf den nächsten Werktag schiebt, hat der BGH offen gelassen (VIII ZR 206/04: Samstag zählt „jedenfalls dann“,
 *   wenn er nicht der letzte Tag ist). Kündigt der MIETER, verschieben wir ihn nach § 193 BGB auf den nächsten Tag, der
 *   weder Samstag, Sonntag noch Feiertag ist — sonst bestätigte die App einen Monat zu spät, und es entstünde eine nicht
 *   geschuldete Monatsmiete (Beispiel: Zugang Montag 05.07.2027, dritter Werktag Samstag 03.07. → 30.09.2027 statt
 *   31.10.2027). Kündigt der VERMIETER, bleibt es beim Samstag: Seine Kündigung muss auch nach der strengen Lesart
 *   rechtzeitig sein.
 *
 * Kündigungsverzicht (`mietvertrag.kuendigungsverzicht_bis`), Klausel der Vorlage (wohnraumKlauseln.ts, § 2 Nr. 3):
 * „Beide Parteien verzichten wechselseitig bis zum … auf ihr Recht zur ordentlichen Kündigung.“ Gemeint ist die
 * Mindestlaufzeit: Aus „mindestens jedoch 12 Monate“ ab 01.06.2025 wird der Verzicht bis 31.05.2026
 * (mietvertrag/entwurf.ts), und die Vier-Jahres-Grenze in pflichtpruefung.ts misst bis zu diesem Tag — wie der BGH
 * bis zum Zeitpunkt, zu dem das Mietverhältnis erstmals enden kann (VIII ZR 27/04, VIII ZR 86/10). Die Klausel sagt
 * aber nicht ausdrücklich „erstmals zum Ablauf“. Unklarheiten gehen zulasten des Vermieters als Verwender
 * (§ 305c Abs. 2 BGB). Deshalb:
 * - Kündigt der Mieter, endet das Mietverhältnis frühestens zum ersten Kündigungstermin ab dem Verzichtsende
 *   (die für ihn günstige Lesart).
 * - Kündigt der Vermieter, muss die Kündigung erst nach dem Verzichtsende zugehen (die für ihn strenge Lesart).
 *   Eine während des Verzichts erklärte Kündigung wäre sonst womöglich unwirksam, nicht nur später wirksam.
 */

export type Mietart = 'wohnraum' | 'geschaeftsraum' | 'garage_stellplatz';
export type Kuendigender = 'mieter' | 'vermieter';
/** Fristlos gibt es keine Frist; dafür gilt diese Datei nicht. */
export type FristKuendigungsart = 'ordentlich' | 'ausserordentlich_mit_frist';

const ISO_TAG = /^\d{4}-\d{2}-\d{2}$/;

/** JJJJ-MM-TT, das es im Kalender gibt */
export function istIsoTag(wert: unknown): wert is string {
  if (typeof wert !== 'string' || !ISO_TAG.test(wert)) return false;
  const [j, m, t] = wert.split('-').map(Number);
  const d = new Date(Date.UTC(j, m - 1, t));
  return d.getUTCFullYear() === j && d.getUTCMonth() === m - 1 && d.getUTCDate() === t;
}

function zwei(n: number): string {
  return String(n).padStart(2, '0');
}

function iso(j: number, m: number, t: number): string {
  // Über Date.UTC normalisiert (Monat 13 → Januar des Folgejahres, Tag 0 → Vormonatsletzter)
  const d = new Date(Date.UTC(j, m - 1, t));
  return `${d.getUTCFullYear()}-${zwei(d.getUTCMonth() + 1)}-${zwei(d.getUTCDate())}`;
}

function teile(tag: string): [number, number, number] {
  const [j, m, t] = tag.slice(0, 10).split('-').map(Number);
  return [j, m, t];
}

/** TT.MM.JJJJ */
export function datumText(tag: string): string {
  const [j, m, t] = teile(tag);
  return `${zwei(t)}.${zwei(m)}.${j}`;
}

/** Letzter Tag des Monats; `monat` darf über 12 hinausgehen (13 = Januar des Folgejahres). */
export function monatsende(jahr: number, monat: number): string {
  return iso(jahr, monat + 1, 0);
}

export function tagPlusTage(tag: string, tage: number): string {
  const [j, m, t] = teile(tag);
  return iso(j, m, t + tage);
}

/** Gleicher Kalendertag n Jahre später; den 29.02. gibt es nicht jedes Jahr → 28.02. */
function plusJahre(tag: string, jahre: number): string {
  const [j, m, t] = teile(tag);
  const letzter = Number(monatsende(j + jahre, m).slice(8, 10));
  return iso(j + jahre, m, Math.min(t, letzter));
}

/** Ostersonntag nach der Gaußschen Osterformel (gregorianisch, Meeus/Jones/Butcher). */
export function ostersonntag(jahr: number): string {
  const a = jahr % 19;
  const b = Math.floor(jahr / 100);
  const c = jahr % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monat = Math.floor((h + l - 7 * m + 114) / 31);
  const tag = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(jahr, monat, tag);
}

const feiertagsCache = new Map<number, Set<string>>();

/**
 * Gesetzliche Feiertage in Niedersachsen (NFeiertagsG), Reformationstag seit 2018. Ostersonntag und Pfingstsonntag
 * fallen ohnehin auf einen Sonntag.
 */
export function feiertageNiedersachsen(jahr: number): Set<string> {
  const vorhanden = feiertagsCache.get(jahr);
  if (vorhanden) return vorhanden;
  const ostern = ostersonntag(jahr);
  const tage = new Set<string>([
    `${jahr}-01-01`,
    tagPlusTage(ostern, -2), // Karfreitag
    tagPlusTage(ostern, 1), // Ostermontag
    `${jahr}-05-01`,
    tagPlusTage(ostern, 39), // Christi Himmelfahrt
    tagPlusTage(ostern, 50), // Pfingstmontag
    `${jahr}-10-03`,
    `${jahr}-12-25`,
    `${jahr}-12-26`,
  ]);
  if (jahr >= 2018) tage.add(`${jahr}-10-31`);
  feiertagsCache.set(jahr, tage);
  return tage;
}

/** Werktag im Sinne der Kündigungsfristen: Montag bis Samstag, kein gesetzlicher Feiertag (Niedersachsen). */
export function istWerktag(tag: string): boolean {
  const [j, m, t] = teile(tag);
  if (new Date(Date.UTC(j, m - 1, t)).getUTCDay() === 0) return false;
  return !feiertageNiedersachsen(j).has(tag.slice(0, 10));
}

/** Der dritte Werktag eines Kalendermonats (Samstag zählt mit). */
export function dritterWerktag(jahr: number, monat: number): string {
  let gezaehlt = 0;
  for (let t = 1; t <= 31; t++) {
    const tag = iso(jahr, monat, t);
    if (istWerktag(tag) && ++gezaehlt === 3) return tag;
  }
  // In einem Monat gibt es immer mindestens drei Werktage; nur der Vollständigkeit halber
  throw new Error('Kein dritter Werktag gefunden');
}

/** Samstag, Sonntag oder gesetzlicher Feiertag — kein Werktag im Sinne des § 193 BGB */
function istRuhetag(tag: string): boolean {
  const [j, m, t] = teile(tag);
  const wochentag = new Date(Date.UTC(j, m - 1, t)).getUTCDay();
  return wochentag === 0 || wochentag === 6 || feiertageNiedersachsen(j).has(tag.slice(0, 10));
}

/**
 * Letzter Tag der Karenzfrist: der dritte Werktag, für den Mieter nach § 193 BGB verschoben, wenn er auf einen
 * Samstag fällt (siehe Kopf). Sonntag und Feiertag sind nie der dritte Werktag.
 */
export function karenzEnde(jahr: number, monat: number, kuendigender: Kuendigender): { tag: string; verschoben: boolean } {
  const dritter = dritterWerktag(jahr, monat);
  if (kuendigender !== 'mieter' || !istRuhetag(dritter)) return { tag: dritter, verschoben: false };
  let tag = dritter;
  while (istRuhetag(tag)) tag = tagPlusTage(tag, 1);
  return { tag, verschoben: true };
}

/**
 * Kann eine Frist abweichen, die der Nutzer ausdrücklich bestätigt (Review 30.11.2026)? Bei Geschäftsräumen, Garagen
 * und Stellplätzen ist § 580a BGB abdingbar — der Vertrag kann eine andere Frist vorsehen. Bei der Sonderkündigung mit
 * gesetzlicher Frist (§ 561, § 540 Abs. 1 S. 2 BGB) kann das Gesetz selbst abweichen (§ 561: ohne Karenz zum Ablauf des
 * übernächsten Monats). Beim Wohnraum ordentlich nicht: Dort bleibt nur das Einvernehmen.
 */
export function abweichendeFristMoeglich(mietart: Mietart, art: FristKuendigungsart = 'ordentlich'): boolean {
  return mietart !== 'wohnraum' || art === 'ausserordentlich_mit_frist';
}

/** Darf ein ordentlich gekündigtes Mietverhältnis an diesem Tag enden? Monatsende, bei Geschäftsräumen Quartalsende. */
export function istKuendigungstermin(tag: string, mietart: Mietart): boolean {
  const [j, m] = teile(tag);
  if (tag.slice(0, 10) !== monatsende(j, m)) return false;
  return mietart !== 'geschaeftsraum' || m % 3 === 0;
}

/** Der erste Kündigungstermin an oder nach `tag`. */
export function naechsterKuendigungstermin(tag: string, mietart: Mietart): string {
  const [j, m] = teile(tag);
  const monat = mietart === 'geschaeftsraum' ? Math.ceil(m / 3) * 3 : m;
  return monatsende(j, monat);
}

/**
 * Mietart für die Frist. Wie mietobjekt() in kuendigungsbestaetigung.ts: `vertragsart` steht live bei allen
 * Verträgen auf dem Vorgabewert 'wohnraum' (Stand 30.11.2026: auch bei 18 Gewerbe-, 12 Garagen- und 11
 * Stellplatzverträgen) — maßgeblich ist deshalb der Einheitentyp, eine bewusst gesetzte Vertragsart geht vor.
 * Ein Lager gilt als Geschäftsraum: Wofür es gemietet ist, weiß die Datenbank nicht, und die Quartalsfrist ist die
 * längere — ein zu frühes Ende wird so nie bestätigt. „Sonstiges“ gilt als Wohnraum (strengste Regeln für den
 * Vermieter, für den Mieter dieselbe Frist wie bei einem sonstigen Raum).
 */
export function mietartFuerFrist(vertragsart: string | null | undefined, einheitentyp: string | null | undefined): Mietart {
  if (vertragsart === 'gewerbe') return 'geschaeftsraum';
  if (vertragsart === 'stellplatz') return 'garage_stellplatz';
  if (einheitentyp === 'Gewerbe' || einheitentyp === 'Büro' || einheitentyp === 'Lager') return 'geschaeftsraum';
  if (einheitentyp === 'Garage' || einheitentyp === 'Stellplatz') return 'garage_stellplatz';
  return 'wohnraum';
}

export const RECHTSGRUNDLAGE: Record<Mietart, string> = {
  wohnraum: '§ 573c Abs. 1 BGB',
  geschaeftsraum: '§ 580a Abs. 2 BGB',
  garage_stellplatz: '§ 580a Abs. 1 Nr. 3 BGB',
};

export interface FristEingabe {
  mietart: Mietart;
  kuendigender: Kuendigender;
  /** Zugang der Kündigung beim Empfänger, JJJJ-MM-TT */
  zugang: string;
  /** Vorgabe 'ordentlich' */
  art?: FristKuendigungsart;
  /** Überlassung der Mietsache (Übergabe, sonst Mietbeginn) — nur für den Vermieter beim Wohnraum nötig */
  ueberlassenAm?: string | null;
  /** mietvertrag.kuendigungsverzicht_bis */
  verzichtBis?: string | null;
}

export interface FristErgebnis {
  /** Frühestes Vertragsende, ein Kündigungstermin */
  fruehestesEnde: string;
  /** Der Zugang reichte für den nächsten Termin (spätestens am dritten Werktag) */
  rechtzeitig: boolean;
  /** Letzter Tag der Karenzfrist: dritter Werktag des maßgeblichen Monats (bei Geschäftsräumen des Quartalsbeginns) */
  karenzBis: string;
  /** Der dritte Werktag war ein Samstag und ist für den Mieter nach § 193 BGB verschoben */
  karenzVerschoben: boolean;
  /** Verlängerung für den Vermieter nach Überlassungsdauer (§ 573c Abs. 1 S. 2 BGB) */
  verlaengerungMonate: 0 | 3 | 6;
  /** Der Vermieter kündigt Wohnraum, aber Mietbeginn und Übergabe fehlen — die Verlängerung ist nicht prüfbar */
  ueberlassungUnbekannt: boolean;
  /** Kündigungsverzicht hat das Ende verschoben (Mieter) bzw. sperrt die Erklärung (Vermieter) */
  verzicht: { bis: string; wirkung: 'ende_verschoben' | 'erklaerung_gesperrt' } | null;
  rechtsgrundlage: string;
  /** Ein Satz für Oberfläche und MCP, z. B. „Zugang am 10.11.2026 nach dem dritten Werktag (04.11.2026): …“ */
  erlaeuterung: string;
}

function verlaengerung(e: FristEingabe, zugang: string): { monate: 0 | 3 | 6; unbekannt: boolean } {
  if (e.kuendigender !== 'vermieter' || e.mietart !== 'wohnraum' || (e.art ?? 'ordentlich') !== 'ordentlich') {
    return { monate: 0, unbekannt: false };
  }
  if (!istIsoTag(e.ueberlassenAm)) return { monate: 0, unbekannt: true };
  // Überlassungsdauer bis zum Zugang der Kündigung (herrschende Meinung)
  if (zugang >= plusJahre(e.ueberlassenAm, 8)) return { monate: 6, unbekannt: false };
  if (zugang >= plusJahre(e.ueberlassenAm, 5)) return { monate: 3, unbekannt: false };
  return { monate: 0, unbekannt: false };
}

/** Ende nach Zugang ohne Kündigungsverzicht */
function endeNachZugang(
  mietart: Mietart,
  kuendigender: Kuendigender,
  zugang: string,
  zusatzMonate: number,
): { ende: string; rechtzeitig: boolean; karenzBis: string; karenzVerschoben: boolean } {
  const [j, m] = teile(zugang);
  if (mietart === 'geschaeftsraum') {
    const quartalsbeginn = Math.floor((m - 1) / 3) * 3 + 1;
    const karenz = karenzEnde(j, quartalsbeginn, kuendigender);
    const rechtzeitig = m === quartalsbeginn && zugang <= karenz.tag;
    // Rechtzeitig im ersten Quartalsmonat → Ablauf des nächsten Quartals, sonst des übernächsten
    return { ende: monatsende(j, quartalsbeginn + (rechtzeitig ? 5 : 8)), rechtzeitig, karenzBis: karenz.tag, karenzVerschoben: karenz.verschoben };
  }
  const karenz = karenzEnde(j, m, kuendigender);
  const rechtzeitig = zugang <= karenz.tag;
  return {
    ende: monatsende(j, m + (rechtzeitig ? 2 : 3) + zusatzMonate),
    rechtzeitig,
    karenzBis: karenz.tag,
    karenzVerschoben: karenz.verschoben,
  };
}

/**
 * Frühestes Vertragsende einer Kündigung mit gesetzlicher Frist. Wirft bei einem ungültigen Zugangsdatum —
 * die Aufrufer prüfen vorher.
 */
export function fruehestesVertragsende(e: FristEingabe): FristErgebnis {
  if (!istIsoTag(e.zugang)) throw new Error('Zugang der Kündigung fehlt oder ist kein gültiges Datum.');
  const art = e.art ?? 'ordentlich';
  const verzichtBis = art === 'ordentlich' && istIsoTag(e.verzichtBis) ? e.verzichtBis : null;
  const rechtsgrundlage = art === 'ausserordentlich_mit_frist'
    ? (e.mietart === 'wohnraum' ? '§ 573d Abs. 2 BGB' : `§ 580a Abs. 4 i. V. m. ${RECHTSGRUNDLAGE[e.mietart]}`)
    : RECHTSGRUNDLAGE[e.mietart];

  // Vermieter während des Verzichts: gerechnet wird mit dem ersten Zugang danach
  const gesperrt = e.kuendigender === 'vermieter' && verzichtBis !== null && e.zugang <= verzichtBis;
  const zugang = gesperrt ? tagPlusTage(verzichtBis as string, 1) : e.zugang;
  const verl = verlaengerung(e, zugang);
  const nachZugang = endeNachZugang(e.mietart, e.kuendigender, zugang, verl.monate);

  let fruehestesEnde = nachZugang.ende;
  let verzicht: FristErgebnis['verzicht'] = null;
  if (gesperrt) {
    verzicht = { bis: verzichtBis as string, wirkung: 'erklaerung_gesperrt' };
  } else if (e.kuendigender === 'mieter' && verzichtBis && fruehestesEnde < verzichtBis) {
    fruehestesEnde = naechsterKuendigungstermin(verzichtBis, e.mietart);
    verzicht = { bis: verzichtBis, wirkung: 'ende_verschoben' };
  }

  const zeitraum = e.mietart === 'geschaeftsraum' ? 'Kalendervierteljahres' : 'Monats';
  const saetze: string[] = [
    `Zugang am ${datumText(e.zugang)} ${nachZugang.rechtzeitig && !gesperrt ? 'bis' : 'nach'} dem dritten Werktag des ${zeitraum} ` +
      `(${datumText(nachZugang.karenzBis)}${nachZugang.karenzVerschoben ? ', vom Samstag verschoben nach § 193 BGB' : ''})`,
  ];
  if (gesperrt) {
    saetze[0] = `Kündigungsverzicht bis ${datumText(verzichtBis as string)}: Die Kündigung darf erst danach zugehen, frühestens am ${datumText(zugang)}`;
  }
  if (verl.monate > 0) saetze.push(`Frist um ${verl.monate} Monate verlängert (Überlassung seit ${datumText(e.ueberlassenAm as string)}, § 573c Abs. 1 S. 2 BGB)`);
  if (verzicht?.wirkung === 'ende_verschoben') saetze.push(`Kündigungsverzicht bis ${datumText(verzicht.bis)} laut Mietvertrag`);
  const erlaeuterung = `${saetze.join('; ')} → frühestens zum ${datumText(fruehestesEnde)} (${rechtsgrundlage}).`;

  return {
    fruehestesEnde,
    rechtzeitig: nachZugang.rechtzeitig,
    karenzBis: nachZugang.karenzBis,
    karenzVerschoben: nachZugang.karenzVerschoben,
    verlaengerungMonate: verl.monate,
    ueberlassungUnbekannt: verl.unbekannt,
    verzicht,
    rechtsgrundlage,
    erlaeuterung,
  };
}

export interface EndePruefung extends FristErgebnis {
  /** Das eingetragene bzw. gewünschte Ende */
  ende: string;
  /** Zu diesem Tag wirkt die Kündigung: der erste Kündigungstermin ab dem gewünschten und dem frühesten Ende */
  wirksamesEnde: string;
  /** Das eingetragene Ende liegt vor dem wirksamen — nur einvernehmlich möglich */
  vorzeitig: boolean;
  /** Der Vermieter darf jetzt (noch) nicht kündigen bzw. die Frist ist nicht prüfbar */
  gesperrt: boolean;
  /** Erklärung für den Nutzer, null wenn alles passt */
  meldung: string | null;
}

/** Prüft ein eingetragenes Vertragsende gegen die gesetzliche Frist. */
export function pruefeVertragsende(ende: string, e: FristEingabe): EndePruefung {
  if (!istIsoTag(ende)) throw new Error('Vertragsende fehlt oder ist kein gültiges Datum.');
  const f = fruehestesVertragsende(e);
  const basis = ende < f.fruehestesEnde ? f.fruehestesEnde : ende;
  const wirksamesEnde = naechsterKuendigungstermin(basis, e.mietart);
  const vorzeitig = ende < wirksamesEnde;
  const gesperrt = f.verzicht?.wirkung === 'erklaerung_gesperrt' || f.ueberlassungUnbekannt;

  let meldung: string | null = null;
  if (f.ueberlassungUnbekannt) {
    meldung = 'Am Vertrag fehlen Mietbeginn und Übergabedatum. Die Kündigungsfrist des Vermieters hängt von der ' +
      'Überlassungsdauer ab (§ 573c Abs. 1 S. 2 BGB) — bitte zuerst den Mietbeginn erfassen.';
  } else if (f.verzicht?.wirkung === 'erklaerung_gesperrt') {
    meldung = `Am Vertrag ist ein Kündigungsverzicht bis ${datumText(f.verzicht.bis)} vereinbart. Eine ordentliche Kündigung ` +
      `darf dem Mieter erst danach zugehen; sie wirkt dann frühestens zum ${datumText(f.fruehestesEnde)}.`;
  } else if (ende < f.fruehestesEnde) {
    meldung = `Gesetzlich endet das Mietverhältnis frühestens zum ${datumText(f.fruehestesEnde)}. ${f.erlaeuterung} ` +
      `Das Ende ${datumText(ende)} liegt davor.`;
  } else if (vorzeitig) {
    meldung = `Der ${datumText(ende)} ist kein Kündigungstermin: Eine ordentliche Kündigung wirkt nur zum ` +
      `${e.mietart === 'geschaeftsraum' ? 'Ende eines Kalendervierteljahres' : 'Monatsende'}, hier zum ${datumText(wirksamesEnde)}.`;
  }
  return { ...f, ende, wirksamesEnde, vorzeitig, gesperrt, meldung };
}

// ---------- Aus src/utils/kuendigungsfristen.ts (06.12.2026): Der MCP-Server bestätigt Kündigungen wie der Dialog ----------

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
  return abweichung === 'frist' && abweichendeFristMoeglich(mietart, art);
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
