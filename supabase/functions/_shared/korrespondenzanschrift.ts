/**
 * Korrespondenzanschrift der Mieter (17.12.2026): wohin ein Schreiben geht, im Unterschied zur Mietsache.
 *
 * Anlass: Für ausgezogene Mieter ließ sich bei der Betriebskostenabrechnung keine neue Anschrift hinterlegen. Es gab nur
 * den Freitext mietvertrag.neue_anschrift (sichtbar nur bei Status „beendet“/„gekündigt“), und nur die Abrechnung las
 * ihn; Mahnung, Kündigung, Bestätigung und eigene Schreiben gingen immer an die Mietsache.
 *
 * Drei Anschriften, fachlich getrennt:
 *   - Mietsache: Lage der gemieteten Einheit (Objekt), bleibt am Vertrag, wird nie überschrieben;
 *   - Anschrift bei Vertragsschluss: mieter.strasse/plz/ort, steht im Mietvertrag, bleibt, wie sie war;
 *   - Korrespondenzanschrift: Tabelle mieter_korrespondenzanschriften, je Mieter mit Gültigkeitsbeginn. Eine neue
 *     Anschrift ist eine neue Zeile — frühere bleiben stehen.
 *
 * Ein Schreiben bekommt die Korrespondenzanschrift, die am Briefdatum gilt; ohne sie die Mietsache. Ist der Vertrag am
 * Briefdatum beendet und keine neue Anschrift bekannt, ist das „fehlt“: Das Schreiben geht an die Mietsache als letzte
 * bekannte Anschrift, und die Oberfläche sagt es deutlich. Ausgestellte Schreiben bleiben, wie sie sind (abgelegte PDFs).
 *
 * Ohne Importe: App (Vite) und Edge Functions (Deno) laden dieselbe Datei.
 */

export const ANSCHRIFT_ANLAESSE = ['auszug', 'nachtrag', 'altbestand'] as const;
export type AnschriftAnlass = (typeof ANSCHRIFT_ANLAESSE)[number];

export const ANLASS_TEXT: Record<AnschriftAnlass, string> = {
  auszug: 'beim Auszug erfasst',
  nachtrag: 'nachgetragen',
  altbestand: 'aus „Neue Anschrift“ am Vertrag übernommen',
};

/** Eine Postanschrift ohne Empfängernamen */
export interface Postanschrift {
  /** c/o, Postfach-Zusatz, Wohnungsnummer */
  zusatz?: string | null;
  /** Straße und Hausnummer in der Schreibweise des Landes, oder „Postfach 12 34“ */
  strasse: string;
  plz?: string | null;
  ort: string;
  /** Bundesstaat, Provinz, County — nur im Ausland */
  region?: string | null;
  /** ISO 3166-1 alpha-2 */
  land: string;
}

/** Eine Zeile aus mieter_korrespondenzanschriften */
export interface Korrespondenzanschrift extends Postanschrift {
  id?: string;
  mieter_id: string;
  /** JJJJ-MM-TT */
  gueltig_ab: string;
  anlass?: string | null;
  mietvertrag_id?: string | null;
  bemerkung?: string | null;
  kanal?: string | null;
  created_at?: string | null;
}

/** Spalten, die jede Abfrage der Tabelle liest */
export const KORRESPONDENZ_SPALTEN =
  'id, mieter_id, gueltig_ab, zusatz, strasse, plz, ort, region, land, anlass, mietvertrag_id, bemerkung, kanal, created_at';

/** Tabelle in der Datenbank */
export const KORRESPONDENZ_TABELLE = 'mieter_korrespondenzanschriften';

// ---------- Länder ----------

/** ISO 3166-1 alpha-2 (249 Codes) und XK (Kosovo, von der Deutschen Post angenommen) */
const LAENDER_CODES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO ' +
  'JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR ' +
  'MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO ' +
  'RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV ' +
  'TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
).split(' ');
const LAENDER = new Set(LAENDER_CODES);

/** Deutsche Namen, falls Intl.DisplayNames fehlt (sehr alte Browser); sonst kommt der Name aus Intl */
const LAND_ERSATZNAME: Record<string, string> = {
  DE: 'Deutschland', AT: 'Österreich', CH: 'Schweiz', NL: 'Niederlande', BE: 'Belgien', LU: 'Luxemburg', FR: 'Frankreich',
  DK: 'Dänemark', PL: 'Polen', CZ: 'Tschechien', IT: 'Italien', ES: 'Spanien', PT: 'Portugal', GB: 'Vereinigtes Königreich',
  US: 'Vereinigte Staaten', TR: 'Türkei', XK: 'Kosovo',
};

let anzeigeNamen: { of(code: string): string | undefined } | null | undefined;
function intlName(code: string): string | undefined {
  if (anzeigeNamen === undefined) {
    try {
      anzeigeNamen = new Intl.DisplayNames(['de'], { type: 'region', fallback: 'none' });
    } catch {
      anzeigeNamen = null;
    }
  }
  try {
    return anzeigeNamen?.of(code) ?? undefined;
  } catch {
    return undefined;
  }
}

export function istLandCode(code: string | null | undefined): boolean {
  return !!code && LAENDER.has(code.trim().toUpperCase());
}

/** „Österreich“; unbekannte Codes bleiben, wie sie sind */
export function landName(code: string): string {
  const c = code.trim().toUpperCase();
  // Intl kennt auch „ZZ“ (Unbekannte Region) — nur Codes der Liste übersetzen (QA 17.12.2026)
  if (!LAENDER.has(c)) return c;
  return intlName(c) ?? LAND_ERSATZNAME[c] ?? c;
}

/** Alle Länder für die Auswahl, Deutschland zuerst, dann die Nachbarn, dann alphabetisch nach deutschem Namen */
export function laenderAuswahl(): Array<{ code: string; name: string }> {
  const vorn = ['DE', 'AT', 'CH', 'NL', 'BE', 'LU', 'FR', 'DK', 'PL', 'CZ'];
  const rest = LAENDER_CODES.filter((c) => !vorn.includes(c))
    .map((code) => ({ code, name: landName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return [...vorn.map((code) => ({ code, name: landName(code) })), ...rest];
}

/**
 * Wie die Zeile mit Postleitzahl und Ort im Land steht (Angaben des Weltpostvereins, auf die gängigen Fälle verdichtet):
 *   plz_ort         „10115 Berlin“ — Deutschland, fast ganz Europa, die meisten Länder;
 *   ort_region_plz  „NEW YORK NY 10001“ — USA, Kanada, Australien;
 *   ort_plz_zeilen  Ort, County und Postleitzahl je in einer eigenen Zeile — Vereinigtes Königreich, Irland.
 */
type Zeilenform = 'plz_ort' | 'ort_region_plz' | 'ort_plz_zeilen';
const ZEILENFORM: Record<string, Zeilenform> = {
  US: 'ort_region_plz', CA: 'ort_region_plz', AU: 'ort_region_plz',
  GB: 'ort_plz_zeilen', IE: 'ort_plz_zeilen', IM: 'ort_plz_zeilen', JE: 'ort_plz_zeilen', GG: 'ort_plz_zeilen',
};

/** Postleitzahl je Land, wo sie Pflicht ist und ihr Aufbau feststeht; anderswo frei (höchstens 12 Zeichen) */
const PLZ_MUSTER: Record<string, { muster: RegExp; beispiel: string }> = {
  DE: { muster: /^\d{5}$/, beispiel: '30159' },
  AT: { muster: /^\d{4}$/, beispiel: '1010' },
  CH: { muster: /^\d{4}$/, beispiel: '8001' },
  LI: { muster: /^\d{4}$/, beispiel: '9490' },
  BE: { muster: /^\d{4}$/, beispiel: '1000' },
  LU: { muster: /^\d{4}$/, beispiel: '1009' },
  DK: { muster: /^\d{4}$/, beispiel: '1050' },
  NO: { muster: /^\d{4}$/, beispiel: '0150' },
  HU: { muster: /^\d{4}$/, beispiel: '1051' },
  SI: { muster: /^\d{4}$/, beispiel: '1000' },
  NL: { muster: /^\d{4} ?[A-Z]{2}$/, beispiel: '1012 AB' },
  PL: { muster: /^\d{2}-\d{3}$/, beispiel: '00-950' },
  PT: { muster: /^\d{4}-\d{3}$/, beispiel: '1000-001' },
  FR: { muster: /^\d{5}$/, beispiel: '75001' },
  IT: { muster: /^\d{5}$/, beispiel: '00184' },
  ES: { muster: /^\d{5}$/, beispiel: '28001' },
  FI: { muster: /^\d{5}$/, beispiel: '00100' },
  HR: { muster: /^\d{5}$/, beispiel: '10000' },
  EE: { muster: /^\d{5}$/, beispiel: '10111' },
  GR: { muster: /^\d{3} ?\d{2}$/, beispiel: '105 57' },
  TR: { muster: /^\d{5}$/, beispiel: '34000' },
  SE: { muster: /^\d{3} ?\d{2}$/, beispiel: '111 22' },
  CZ: { muster: /^\d{3} ?\d{2}$/, beispiel: '110 00' },
  SK: { muster: /^\d{3} ?\d{2}$/, beispiel: '811 01' },
  GB: { muster: /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/, beispiel: 'SW1A 1AA' },
  US: { muster: /^\d{5}(-\d{4})?$/, beispiel: '10001' },
  CA: { muster: /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/, beispiel: 'K1A 0B1' },
  AU: { muster: /^\d{4}$/, beispiel: '2000' },
};

/** Länder, in denen der Bundesstaat bzw. die Provinz in die Anschrift gehört */
const REGION_PFLICHT = new Set(['US', 'CA', 'AU']);

export function regionNoetig(land: string): boolean {
  return REGION_PFLICHT.has(land.trim().toUpperCase());
}

export function plzBeispiel(land: string): string | null {
  return PLZ_MUSTER[land.trim().toUpperCase()]?.beispiel ?? null;
}

// ---------- Prüfen und Formatieren ----------

const leer = (w: string | null | undefined): boolean => !w || !w.trim();
const eineZeile = (w: string | null | undefined): string => (w ?? '').replace(/\s+/g, ' ').trim();

/** Schreibweise wie die Datenbank sie speichert (Trigger mieter_korrespondenzanschriften_regeln) */
export function normalisiereAnschrift<T extends Postanschrift>(a: T): T {
  const land = eineZeile(a.land || 'DE').toUpperCase();
  const plzRoh = eineZeile(a.plz);
  // Wo die Postleitzahl Buchstaben trägt, steht sie in Großbuchstaben (GB, NL, CA)
  const plz = PLZ_MUSTER[land] && /[a-z]/.test(plzRoh) ? plzRoh.toUpperCase() : plzRoh;
  return {
    ...a,
    zusatz: eineZeile(a.zusatz) || null,
    strasse: eineZeile(a.strasse),
    plz: plz || null,
    ort: eineZeile(a.ort),
    region: eineZeile(a.region) || null,
    land,
  };
}

/** Fehler einer Eingabe, in Sätzen für den Nutzer; leer = in Ordnung. Prüft die normalisierte Fassung. */
export function pruefeAnschrift(eingabe: Postanschrift): string[] {
  const a = normalisiereAnschrift(eingabe);
  const fehler: string[] = [];
  if (!istLandCode(a.land)) fehler.push('Bitte ein Land aus der Liste wählen.');
  if (leer(a.strasse)) fehler.push('Straße und Hausnummer (oder Postfach) fehlen.');
  if (leer(a.ort)) fehler.push('Der Ort fehlt.');
  const muster = PLZ_MUSTER[a.land];
  if (muster) {
    if (leer(a.plz)) fehler.push(`Die Postleitzahl fehlt (z. B. ${muster.beispiel}).`);
    else if (!muster.muster.test(a.plz!)) fehler.push(`Die Postleitzahl passt nicht zu ${landName(a.land)} (z. B. ${muster.beispiel}).`);
  } else if (a.plz && !/^[A-Za-z0-9][A-Za-z0-9 -]{0,11}$/.test(a.plz)) {
    fehler.push('Die Postleitzahl darf nur Buchstaben, Ziffern, Leerzeichen und Bindestrich enthalten (höchstens 12 Zeichen).');
  }
  if (regionNoetig(a.land) && leer(a.region)) {
    fehler.push(`Für ${landName(a.land)} gehört der Bundesstaat bzw. die Provinz in die Anschrift (z. B. „NY“).`);
  }
  if (a.strasse.length > 120 || a.ort.length > 120 || (a.zusatz ?? '').length > 120) {
    fehler.push('Eine Zeile der Anschrift ist länger als 120 Zeichen.');
  }
  if ((a.region ?? '').length > 60) fehler.push('Die Region ist länger als 60 Zeichen.');
  return fehler;
}

/**
 * Zeilen unter dem Namen, wie sie auf den Umschlag gehören. Im Ausland steht das Land zuletzt, in Großbuchstaben und
 * auf Deutsch (Versand aus Deutschland); im Inland ohne Land.
 */
export function anschriftZeilen(eingabe: Postanschrift): string[] {
  const a = normalisiereAnschrift(eingabe);
  const zeilen: string[] = [];
  if (a.zusatz) zeilen.push(a.zusatz);
  if (a.strasse) zeilen.push(a.strasse);
  const form = ZEILENFORM[a.land] ?? 'plz_ort';
  if (form === 'ort_region_plz') {
    // Weltpostverein: Ort, Staat und ZIP in einer Zeile, ohne Satzzeichen, in Großbuchstaben
    zeilen.push([a.ort, a.region, a.plz].filter(Boolean).join(' ').toUpperCase());
  } else if (form === 'ort_plz_zeilen') {
    zeilen.push(a.ort.toUpperCase());
    if (a.region) zeilen.push(a.region);
    if (a.plz) zeilen.push(a.plz.toUpperCase());
  } else {
    zeilen.push([a.plz, a.ort].filter(Boolean).join(' '));
    if (a.region && a.land !== 'DE') zeilen.push(a.region);
  }
  if (a.land !== 'DE') zeilen.push(landName(a.land).toUpperCase());
  return zeilen.filter((z) => z.trim());
}

/** Einzeilig für Listen und Hinweise: „Musterweg 1, 30159 Hannover“ */
export function anschriftEinzeilig(a: Postanschrift): string {
  return anschriftZeilen(a).join(', ');
}

/** Liest den Freitext mietvertrag.neue_anschrift (bis 17.12.2026) — nur an Umbrüchen und Kommas getrennt */
export function freitextZeilen(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .split(/[\n,]/)
    .map((z) => z.trim())
    .filter(Boolean);
}

// ---------- Auswahl für ein Schreiben ----------

/** Die am Stichtag geltende Korrespondenzanschrift eines Mieters: die jüngste mit gueltig_ab ≤ Stichtag */
export function geltendeAnschrift(
  anschriften: readonly Korrespondenzanschrift[],
  mieterId: string,
  stichtag: string,
): Korrespondenzanschrift | null {
  let treffer: Korrespondenzanschrift | null = null;
  for (const a of anschriften) {
    if (a.mieter_id !== mieterId || a.gueltig_ab.slice(0, 10) > stichtag) continue;
    if (!treffer || a.gueltig_ab > treffer.gueltig_ab) treffer = a;
  }
  return treffer;
}

/** Die nächste, erst später geltende Anschrift eines Mieters (Nachsendeanschrift ab Auszug) */
export function kuenftigeAnschrift(
  anschriften: readonly Korrespondenzanschrift[],
  mieterId: string,
  stichtag: string,
): Korrespondenzanschrift | null {
  let treffer: Korrespondenzanschrift | null = null;
  for (const a of anschriften) {
    if (a.mieter_id !== mieterId || a.gueltig_ab.slice(0, 10) <= stichtag) continue;
    if (!treffer || a.gueltig_ab < treffer.gueltig_ab) treffer = a;
  }
  return treffer;
}

/**
 * Woher die Anschrift eines Schreibens kommt:
 *   korrespondenz — hinterlegte Korrespondenzanschrift des Mieters;
 *   altbestand    — Freitext „Neue Anschrift“ am Vertrag (Rückfall für Verträge, deren Text die Migration vom
 *                   17.12.2026 nicht eindeutig lesen konnte, oder die eine ältere App-Fassung danach noch beschrieb);
 *   mietsache     — Anschrift der gemieteten Einheit.
 */
export type AnschriftQuelle = 'korrespondenz' | 'altbestand' | 'mietsache';

export interface AnschriftJeMieter {
  mieterId: string;
  name: string;
  zeilen: string[];
  quelle: AnschriftQuelle;
  /** Bei korrespondenz: ab wann sie gilt */
  gueltigAb: string | null;
  anschriftId: string | null;
}

export interface Empfaengeranschrift {
  /** Zeilen unter den Namen im Anschriftfeld */
  zeilen: string[];
  quelle: AnschriftQuelle;
  /** Vertrag am Stichtag beendet (Vertragsende vor dem Stichtag) */
  ausgezogen: boolean;
  /** Ausgezogen, und für keinen Mieter ist eine neue Anschrift bekannt — Zustellung an die Mietsache ist unsicher */
  fehlt: boolean;
  /** Bei korrespondenz: ab wann die verwendete Anschrift gilt */
  gueltigAb: string | null;
  /** Verständliche Sätze für Dialog, Vorschau und Claude; leer, wenn nichts zu beachten ist */
  hinweise: string[];
  jeMieter: AnschriftJeMieter[];
}

export interface EmpfaengerEingabe {
  /**
   * Der Vertrag, an dessen Mieter das Schreiben geht, und sein Beginn. Eine Anschrift, die zu einem anderen Vertrag
   * hinterlegt wurde (mietvertrag_id) und vor dem Beginn dieses Vertrags gilt, ist überholt: Der Mieter ist danach
   * hier eingezogen (Review 17.12.2026 — sonst ginge die Post für die neue Wohnung an die alte Nachsendeanschrift).
   * Gilt sie erst nach dem Beginn (Wohnung gekündigt, Garage läuft weiter), wohnt er dort — dann gilt sie auch hier.
   */
  vertragId?: string | null;
  vertragStart?: string | null;
  /** Die Mieter des Vertrags in Vertragsreihenfolge */
  mieter: ReadonlyArray<{ id: string; name: string }>;
  /** Korrespondenzanschriften dieser Mieter (andere werden ignoriert) */
  anschriften: readonly Korrespondenzanschrift[];
  /** Anschrift der Mietsache (objektAdresseZeilen) */
  mietsache: readonly string[];
  /** getVertragsende des Vertrags, JJJJ-MM-TT */
  vertragsende: string | null;
  /** mietvertrag.neue_anschrift */
  altAnschrift?: string | null;
  /** Briefdatum, JJJJ-MM-TT */
  stichtag: string;
}

/** Anfang des Hinweises „neue Anschrift fehlt“ — der MCP-Server lässt ihn weg, wenn der Nutzer eine angibt */
export const FEHLT_HINWEIS_ANFANG = 'Der Vertrag endete am';

const gleich = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((z, i) => z.trim().toLowerCase() === (b[i] ?? '').trim().toLowerCase());

function datumText(iso: string): string {
  const [j, m, t] = iso.slice(0, 10).split('-');
  return `${t}.${m}.${j}`;
}

/**
 * Die Empfängeranschrift eines Schreibens an die Mieter eines Vertrags.
 *
 * Je Mieter gilt: Korrespondenzanschrift am Stichtag, sonst — erst nach dem Auszug — die alte „Neue Anschrift“ des
 * Vertrags, sonst die Mietsache. Ins Anschriftfeld kommt nach dem Auszug die des ersten Mieters mit hinterlegter
 * Anschrift; solange der Vertrag läuft, die Mietsache, wenn dort noch ein Mieter wohnt (zieht ein Mitmieter aus, geht
 * die Post des Vertrags weiter an die Wohnung). Weicht die eines Mitmieters ab, sagt ein Hinweis es — ein Schreiben hat
 * nur ein Anschriftfeld, die Zustellung an den anderen bleibt eine Entscheidung des Nutzers.
 */
export function ermittleEmpfaengeranschrift(e: EmpfaengerEingabe): Empfaengeranschrift {
  const mietsache = e.mietsache.filter((z) => z.trim());
  const ende = e.vertragsende?.slice(0, 10) ?? null;
  const ausgezogen = !!ende && ende < e.stichtag;
  // Der Freitext stand nur an beendeten Verträgen und meinte die Anschrift nach dem Auszug (Review 17.12.2026: eine
  // Mahnung vor dem Auszug ging sonst schon dorthin)
  const alt = ausgezogen ? freitextZeilen(e.altAnschrift) : [];
  const start = e.vertragStart?.slice(0, 10) ?? null;
  const anschriften = e.anschriften.filter(
    (a) => !e.vertragId || !start || !a.mietvertrag_id || a.mietvertrag_id === e.vertragId || a.gueltig_ab.slice(0, 10) >= start,
  );

  const jeMieter: AnschriftJeMieter[] = e.mieter.map((m) => {
    const k = geltendeAnschrift(anschriften, m.id, e.stichtag);
    if (k) {
      return { mieterId: m.id, name: m.name, zeilen: anschriftZeilen(k), quelle: 'korrespondenz', gueltigAb: k.gueltig_ab.slice(0, 10), anschriftId: k.id ?? null };
    }
    if (alt.length > 0) return { mieterId: m.id, name: m.name, zeilen: alt, quelle: 'altbestand', gueltigAb: null, anschriftId: null };
    return { mieterId: m.id, name: m.name, zeilen: [...mietsache], quelle: 'mietsache', gueltigAb: null, anschriftId: null };
  });

  const gewaehlt =
    (ausgezogen ? undefined : jeMieter.find((j) => j.quelle === 'mietsache')) ??
    jeMieter.find((j) => j.quelle === 'korrespondenz') ??
    jeMieter.find((j) => j.quelle === 'altbestand') ??
    jeMieter[0] ??
    null;
  const quelle: AnschriftQuelle = gewaehlt?.quelle ?? (alt.length > 0 ? 'altbestand' : 'mietsache');
  const zeilen = gewaehlt?.zeilen ?? (alt.length > 0 ? alt : [...mietsache]);
  const fehlt = ausgezogen && quelle === 'mietsache';

  const hinweise: string[] = [];
  if (fehlt) {
    hinweise.push(
      `${FEHLT_HINWEIS_ANFANG} ${datumText(ende!)}. Eine neue Anschrift ist nicht hinterlegt — das Schreiben ist an die ` +
        'Mietsache als letzte bekannte Anschrift adressiert, die Zustellung ist unsicher. Bitte die neue Anschrift beim ' +
        'Mieter hinterlegen.',
    );
  }
  if (quelle === 'altbestand') {
    hinweise.push('Die Anschrift stammt aus dem alten Freitextfeld „Neue Anschrift“ am Vertrag. Bitte als Korrespondenzanschrift beim Mieter hinterlegen.');
  }
  if (zeilen.length === 0) hinweise.push('Für das Schreiben ist keine Anschrift bekannt — auch am Objekt fehlt sie.');
  if (gewaehlt) {
    for (const j of jeMieter) {
      if (j === gewaehlt || gleich(j.zeilen, gewaehlt.zeilen)) continue;
      hinweise.push(
        ausgezogen && j.quelle === 'mietsache'
          ? `Für ${j.name} ist keine neue Anschrift hinterlegt.`
          : `${j.name} hat eine abweichende Anschrift (${j.zeilen.join(', ')}). Das Schreiben ggf. zusätzlich dorthin zustellen.`,
      );
    }
  }
  for (const m of e.mieter) {
    const k = kuenftigeAnschrift(anschriften, m.id, e.stichtag);
    if (k) hinweise.push(`Ab ${datumText(k.gueltig_ab)} gilt für ${m.name} eine neue Anschrift: ${anschriftEinzeilig(k)}.`);
  }

  return {
    zeilen,
    quelle,
    ausgezogen,
    fehlt,
    gueltigAb: gewaehlt?.gueltigAb ?? null,
    hinweise,
    jeMieter,
  };
}

/**
 * Ist eine neue Anschrift der Mieter schon bekannt? Für die Kündigungsbestätigung, die sonst um die neue Anschrift
 * bittet: eine Korrespondenzanschrift, die nach Mietbeginn gilt, oder der alte Freitext am Vertrag.
 */
export function neueAnschriftBekannt(e: {
  anschriften: readonly Korrespondenzanschrift[];
  mieterIds: readonly string[];
  vertragStart: string | null;
  altAnschrift?: string | null;
}): boolean {
  if (freitextZeilen(e.altAnschrift).length > 0) return true;
  const start = e.vertragStart?.slice(0, 10) ?? '';
  return e.anschriften.some((a) => e.mieterIds.includes(a.mieter_id) && a.gueltig_ab.slice(0, 10) > start);
}

/** Kurzer Satz zur Herkunft, für Badges und Vorschauen */
export function quelleText(a: Pick<Empfaengeranschrift, 'quelle' | 'fehlt' | 'gueltigAb'>): string {
  if (a.fehlt) return 'Neue Anschrift fehlt — Mietsache als letzte bekannte Anschrift';
  if (a.quelle === 'korrespondenz') return a.gueltigAb ? `Korrespondenzanschrift (gilt ab ${datumText(a.gueltigAb)})` : 'Korrespondenzanschrift';
  if (a.quelle === 'altbestand') return '„Neue Anschrift“ am Vertrag';
  return 'Anschrift der Mietsache';
}
