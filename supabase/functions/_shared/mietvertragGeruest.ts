// Das Gerüst des Mietvertrags (06.12.2026, Kundenwunsch: „Man soll über den Connector die Mietvertragsvorlage mit den
// ganzen Texten etc. so erstellen, wie man möchte“).
//
// Bis dahin standen die Klauseln als Code in src/utils/mietvertrag/wohnraumKlauseln.ts. Jetzt liegt der Vertragstext
// als Gerüst versioniert in der Tabelle mietvertrag_gerueste; der Generator druckt genau das aktive Gerüst. Ein Gerüst
// besteht aus Paragraphen mit Absätzen. Ein Absatz ist Text mit Platzhaltern ({{kaltmiete}}) und bedingten Stellen
// ({{#lastschrift}}…{{/lastschrift}}, {{^lastschrift}}…{{/lastschrift}}) oder ein fester Block (Kostentabelle). Absätze
// und Paragraphen können an eine Bedingung geknüpft sein (wenn). Nummern vergibt das Rendern: Paragraphen fortlaufend
// „§ 1“, nummerierte Absätze je Paragraph „1.“, „2.“ — fällt etwas weg, entsteht keine Lücke.
//
// Welche Platzhalter, Bedingungen und Blöcke es gibt, steht im Katalog unten; die Werte rechnet die App aus den
// Vertragsdaten (src/utils/mietvertrag/geruestKontext.ts). Unbekannte Namen weist pruefeGeruest ab, und ein Platzhalter
// ohne Wert bricht das Rendern ab, statt „undefined“ zu drucken. Ohne Importe, damit App, Vitest und der MCP-Server
// (Deno) dieselbe Datei laden.

export const GERUEST_FORMAT = 1;

/** Fett-Auszeichnung im Text, wie vertragsLayout.ts sie setzt (dort aus dieser Datei übernommen) */
export const FETT_AN = '\ue000';
export const FETT_AUS = '\ue001';

/** Bedingung: Name, „!Name“ (nicht), { alle: [...] } oder { eine: [...] } */
export type Bedingung = string | { alle: Bedingung[] } | { eine: Bedingung[] };

export interface GeruestAbsatz {
  id: string;
  /** Text mit Platzhaltern; **fett** wird fett gedruckt */
  text?: string;
  /** Statt Text ein fester Block aus dem Katalog */
  block?: string;
  /** Bekommt die nächste Ziffer des Paragraphen („1.“, „2.“) */
  nummeriert?: boolean;
  wenn?: Bedingung;
  /** Ohne Blocksatz, z. B. für Aufzählungen und Beträge */
  linksbuendig?: boolean;
  /** Ohne Abstand zum nächsten Absatz */
  eng?: boolean;
  /** Ganzer Absatz fett */
  fett?: boolean;
}

export interface GeruestParagraph {
  id: string;
  titel: string;
  wenn?: Bedingung;
  absaetze: GeruestAbsatz[];
}

export interface Vertragsgeruest {
  format: number;
  /** Überschrift der ersten Seite, z. B. „Mietvertrag“ */
  titel: string;
  /** Satz nach den Vertragsparteien, z. B. „wird folgender Mietvertrag vereinbart:“ */
  einleitung: string;
  paragraphen: GeruestParagraph[];
}

// ─── Katalog ───────────────────────────────────────────────────────────────────

export interface PlatzhalterEintrag {
  beschreibung: string;
  beispiel: string;
  /** Der Wert fehlt, wenn diese Bedingung nicht gilt — dann nur unter ihr verwenden */
  nurWenn?: string;
}

export const PLATZHALTER: Record<string, PlatzhalterEintrag> = {
  vermieter_firma: { beschreibung: 'Firmenname des Vermieters', beispiel: 'NiImmo Wohnungsbau GmbH' },
  vermieter_anschrift: { beschreibung: 'Anschrift des Vermieters (Straße Nr., PLZ Ort)', beispiel: 'Musterweg 2, 30159 Hannover' },
  mieter_namen: { beschreibung: 'Namen aller Mieter, mit „und“ verbunden', beispiel: 'Erika Mustermann und Max Mustermann' },
  objekt_adresse: { beschreibung: 'Anschrift des Hauses (Straße Nr., PLZ Ort, ggf. Ortsteil)', beispiel: 'Hauptstraße 1, 30159 Hannover' },
  objekt_ort: { beschreibung: 'Ort des Hauses', beispiel: 'Hannover' },
  einheit_bezeichnung: { beschreibung: 'Bezeichnung der Wohnung', beispiel: 'Wohnung 3' },
  einheit_lage: { beschreibung: 'Lage im Haus', beispiel: '1. OG links' },
  raumaufstellung: { beschreibung: 'Räume der Wohnung', beispiel: '3 Zimmer, Küche, Bad, Flur, Balkon' },
  nebenraeume: { beschreibung: 'Mitvermietete Nebenräume', beispiel: 'Kellerraum Nr. 3', nurWenn: 'nebenraeume' },
  nebenobjekte: { beschreibung: 'Zusätzlich mitvermietete Stellplätze/Garagen mit Lage', beispiel: 'Garage 2 (Hof)', nurWenn: 'nebenobjekte' },
  gemeinschaftseinrichtungen: { beschreibung: 'Gemeinschaftseinrichtungen zur Mitbenutzung', beispiel: 'Waschkeller, Trockenraum', nurWenn: 'gemeinschaftseinrichtungen' },
  schluessel: { beschreibung: 'Ausgehändigte Schlüssel mit Anzahl', beispiel: '2 Haustürschlüssel, 2 Wohnungsschlüssel' },
  personenzahl: { beschreibung: 'Zahl der Bewohner mit „Person/Personen“', beispiel: '2 Personen' },
  mietbeginn: { beschreibung: 'Beginn des Mietverhältnisses', beispiel: '01.01.2027' },
  vertragsende: { beschreibung: 'Ende der Befristung', beispiel: '31.12.2029', nurWenn: 'befristet' },
  befristungsgrund: { beschreibung: 'Grund der Befristung (§ 575 BGB) mit Erläuterung', beispiel: 'Der Vermieter will die Räume nach Ablauf der Mietzeit als Wohnung für sich nutzen (§ 575 Abs. 1 Nr. 1 BGB)', nurWenn: 'befristet' },
  kuendigungsverzicht_bis: { beschreibung: 'Ende des Kündigungsverzichts', beispiel: '31.12.2028', nurWenn: 'kuendigungsverzicht' },
  kaltmiete: { beschreibung: 'Monatliche Nettokaltmiete', beispiel: '850,00 €' },
  kaltmiete_in_worten: { beschreibung: 'Nettokaltmiete in Worten', beispiel: 'achthundertfünfzig Euro' },
  betriebskosten_art: { beschreibung: '„Betriebskostenpauschale“ oder „Vorauszahlung auf die Betriebskosten“', beispiel: 'Vorauszahlung auf die Betriebskosten' },
  betriebskosten: { beschreibung: 'Monatliche Betriebskosten (Vorauszahlung oder Pauschale)', beispiel: '180,00 €' },
  abrechnungszeitraum: { beschreibung: 'Abrechnungszeitraum der Betriebskosten', beispiel: 'das Kalenderjahr' },
  waerme_und_wasser: { beschreibung: '„Wärme und Warmwasser“, bei dezentralem Warmwasser „Wärme“', beispiel: 'Wärme und Warmwasser' },
  heizkosten_vorauszahlung: { beschreibung: 'Monatliche Heizkostenvorauszahlung', beispiel: '90,00 €', nurWenn: 'heizkosten_vorauszahlung' },
  heizkosten_verbrauchsanteil: { beschreibung: 'Verbrauchsabhängiger Anteil der Heizkosten in Prozent', beispiel: '70' },
  gesamtmiete: { beschreibung: 'Summe der monatlichen Zahlungen', beispiel: '1.120,00 €' },
  mietkonto: { beschreibung: 'Konto für die Miete: Inhaber, IBAN (fett), BIC, Kreditinstitut', beispiel: 'NiImmo Wohnungsbau GmbH, **IBAN DE12 3456 7890 1234 5678 90**, BIC ABCDEFGH, Musterbank' },
  faelligkeit_werktag: { beschreibung: 'Werktag, bis zu dem die Miete zu zahlen ist (Zahl)', beispiel: '3' },
  lastschrift_angaben: { beschreibung: 'Kontoinhaber, IBAN, BIC und Mandatsreferenz der Lastschrift', beispiel: 'Kontoinhaber: Erika Mustermann, IBAN DE98 7654 3210 9876 5432 10', nurWenn: 'lastschrift' },
  index_basis_monat: { beschreibung: 'Indexmonat bei Vertragsschluss', beispiel: 'September 2026', nurWenn: 'index_basis_bekannt' },
  index_basis_wert: { beschreibung: 'VPI bei Vertragsschluss (Punkte)', beispiel: '126,6', nurWenn: 'index_basis_bekannt' },
  kaution_betrag: { beschreibung: 'Höhe der Mietsicherheit', beispiel: '2.550,00 €' },
  kaution_art: { beschreibung: 'Form der Sicherheit, z. B. „als Barkaution“', beispiel: 'als Barkaution' },
  kautionskonto: { beschreibung: 'Kautionskonto: Inhaber, IBAN (fett), BIC, Kreditinstitut', beispiel: 'NiImmo Wohnungsbau GmbH, **IBAN DE11 2222 3333 4444 5555 66**, Musterbank', nurWenn: 'kautionskonto' },
  kleinreparatur_einzelgrenze: { beschreibung: 'Höchstbetrag je Kleinreparatur', beispiel: '100,00 €' },
  kleinreparatur_jahresgrenze_prozent: { beschreibung: 'Jahresgrenze der Kleinreparaturen in Prozent der Jahresnettokaltmiete', beispiel: '8' },
  uebergabezustand: { beschreibung: '„renoviert“, „teilrenoviert“ oder „unrenoviert“', beispiel: 'renoviert' },
  vertragsdatum: { beschreibung: 'Datum des Vertrags', beispiel: '15.12.2026', nurWenn: 'vertragsdatum' },
  unterschrift_ort: { beschreibung: 'Ort der Unterschrift', beispiel: 'Hannover', nurWenn: 'unterschrift_ort' },
};

export const BEDINGUNGEN: Record<string, { beschreibung: string; beispiel: boolean }> = {
  nebenraeume: { beschreibung: 'Nebenräume sind mitvermietet', beispiel: true },
  einbaukueche: { beschreibung: 'Eine Einbauküche ist mitvermietet', beispiel: false },
  nebenobjekte: { beschreibung: 'Stellplätze oder Garagen sind zusätzlich mitvermietet', beispiel: false },
  gemeinschaftseinrichtungen: { beschreibung: 'Gemeinschaftseinrichtungen zur Mitbenutzung sind angegeben', beispiel: true },
  schliessanlage_zentral: { beschreibung: 'Die Schlüssel gehören zu einer Zentralschließanlage', beispiel: true },
  schliessanlage_einzel: { beschreibung: 'Die Schlüssel gehören zu einer Einzelschließanlage', beispiel: false },
  befristet: { beschreibung: 'Der Vertrag ist befristet (mit Ende und Grund)', beispiel: false },
  kuendigungsverzicht: { beschreibung: 'Ein beiderseitiger Kündigungsverzicht ist vereinbart', beispiel: false },
  betriebskosten_inklusiv: { beschreibung: 'Betriebskosten sind mit der Miete abgegolten', beispiel: false },
  betriebskosten_pauschale: { beschreibung: 'Betriebskosten als Pauschale statt Vorauszahlung', beispiel: false },
  verbrauch_umgelegt: { beschreibung: 'Mindestens eine Betriebskostenart wird nach Verbrauch verteilt', beispiel: false },
  heizkosten_vorauszahlung: { beschreibung: 'Eine Heizkostenvorauszahlung ist vereinbart', beispiel: true },
  etagenheizung: { beschreibung: 'Das Haus hat Etagenheizungen', beispiel: false },
  warmwasser_dezentral: { beschreibung: 'Warmwasser wird dezentral bereitet', beispiel: false },
  lastschrift: { beschreibung: 'Der Mieter erteilt ein SEPA-Lastschriftmandat', beispiel: false },
  staffelmiete: { beschreibung: 'Staffelmiete mit Staffelplan', beispiel: false },
  indexmiete: { beschreibung: 'Indexmiete', beispiel: true },
  vergleichsmiete: { beschreibung: 'Weder Staffel- noch Indexmiete (Erhöhung bis zur Vergleichsmiete)', beispiel: false },
  index_basis_bekannt: { beschreibung: 'Indexmonat und -wert bei Vertragsschluss sind bekannt', beispiel: true },
  angespannter_markt: { beschreibung: 'Der Ort liegt in einem Gebiet mit angespanntem Wohnungsmarkt', beispiel: true },
  kaution_keine: { beschreibung: 'Keine Mietsicherheit vereinbart', beispiel: false },
  kautionskonto: { beschreibung: 'Barkaution mit hinterlegtem Kautionskonto', beispiel: true },
  mehrere_mieter: { beschreibung: 'Mehr als ein Mieter', beispiel: true },
  schoenheitsreparaturen: { beschreibung: 'Der Mieter übernimmt die Schönheitsreparaturen', beispiel: true },
  uebergabe_renoviert: { beschreibung: 'Die Wohnung wird renoviert übergeben', beispiel: true },
  zusatzvereinbarungen: { beschreibung: 'Individuelle Vereinbarungen sind eingetragen', beispiel: false },
  vertragsdatum: { beschreibung: 'Ein Vertragsdatum ist eingetragen', beispiel: true },
  unterschrift_ort: { beschreibung: 'Ein Ort der Unterschrift ist eingetragen', beispiel: true },
};

export const BLOECKE: Record<string, { beschreibung: string; beispiel: string[] }> = {
  betriebskostentabelle: {
    beschreibung: 'Tabelle der Betriebskosten (§ 2 BetrKV) mit Verteilerschlüssel und Betrag, darunter die Summe',
    beispiel: ['[Tabelle] 2.1 Grundsteuer · Wohnfläche · umgelegt', '[Tabelle] 2.2 Wasserversorgung · Personen · umgelegt', '[Tabelle] Summe der monatlichen Vorauszahlung 180,00'],
  },
  zahlungstabelle: {
    beschreibung: 'Aufstellung der monatlichen Zahlungen (Kaltmiete, Vorauszahlungen, Summe)',
    beispiel: ['[Tabelle] Nettokaltmiete 850,00 €', '[Tabelle] Vorauszahlung auf die Betriebskosten 180,00 €', '[Tabelle] Summe der monatlichen Zahlungen 1.030,00 €'],
  },
  staffelplan: { beschreibung: 'Die Stufen der Staffelmiete, je Zeile „ab Datum: Betrag“', beispiel: ['ab 01.01.2028:  875,00 €', 'ab 01.01.2029:  900,00 €'] },
  zusatzvereinbarungen: { beschreibung: 'Die individuellen Vereinbarungen, je Zeile ein Absatz', beispiel: ['Der Mieter darf den Gartenanteil hinter dem Haus nutzen.'] },
};

// ─── Bedingungen ───────────────────────────────────────────────────────────────

const NAME = /^!?[a-z][a-z0-9_]{0,49}$/;

/** Die Namen einer Bedingung (ohne „!“) */
function namenIn(b: Bedingung, ziel: Set<string> = new Set()): Set<string> {
  // Auch für ungeprüfte Werte (null, {}, Listen): pruefeGeruest meldet sie, hier wird nur nichts gesammelt
  if (typeof b === 'string') ziel.add(b.replace(/^!/, ''));
  else if (b && typeof b === 'object') {
    const liste = (b as { alle?: unknown }).alle ?? (b as { eine?: unknown }).eine;
    if (Array.isArray(liste)) for (const x of liste) namenIn(x as Bedingung, ziel);
  }
  return ziel;
}

/** Was sicher gilt, wenn die Bedingung gilt: einzelne Namen und alle Glieder einer „alle“-Liste */
function sicherGeltend(b: Bedingung | undefined, ziel: Set<string>): void {
  if (typeof b === 'string') ziel.add(b);
  else if (b && typeof b === 'object' && Array.isArray((b as { alle?: unknown }).alle)) {
    for (const x of (b as { alle: Bedingung[] }).alle) sicherGeltend(x, ziel);
  }
}

/** Nur eigene Einträge — „constructor“ & Co. aus Object.prototype sind keine Namen (QA 06.12.2026) */
function hat(obj: object, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, name);
}

export function giltBedingung(b: Bedingung | undefined, bedingungen: Record<string, boolean>): boolean {
  if (b === undefined) return true;
  if (typeof b === 'string') {
    const nicht = b.startsWith('!');
    const name = nicht ? b.slice(1) : b;
    if (!hat(bedingungen, name)) throw new GeruestFehler(`Die Bedingung „${name}“ ist für diesen Vertrag nicht bekannt.`);
    return nicht ? !bedingungen[name] : !!bedingungen[name];
  }
  return 'alle' in b ? b.alle.every((x) => giltBedingung(x, bedingungen)) : b.eine.some((x) => giltBedingung(x, bedingungen));
}

export class GeruestFehler extends Error {
  constructor(meldung: string) {
    super(meldung);
    this.name = 'GeruestFehler';
  }
}

// ─── Text: Platzhalter, bedingte Stellen, fett ───────────────────────────────────

type Stueck =
  | { art: 'text'; text: string }
  | { art: 'platzhalter'; name: string }
  | { art: 'abschnitt'; name: string; nicht: boolean; inhalt: Stueck[] };

const MARKE = /\{\{\s*([#^/]?)\s*([a-z][a-z0-9_]*)\s*\}\}/g;

/** Zerlegt einen Absatztext; wirft bei offenen oder falsch geschlossenen Abschnitten und unbekannter Syntax */
export function zerlegeText(text: string): Stueck[] {
  const wurzel: Stueck[] = [];
  const stapel: { name: string; inhalt: Stueck[] }[] = [];
  const aktuell = () => (stapel.length ? stapel[stapel.length - 1].inhalt : wurzel);
  let pos = 0;
  for (const m of text.matchAll(MARKE)) {
    if (m.index! > pos) aktuell().push({ art: 'text', text: text.slice(pos, m.index) });
    pos = m.index! + m[0].length;
    const [, zeichen, name] = m;
    if (zeichen === '#' || zeichen === '^') {
      const abschnitt: Stueck = { art: 'abschnitt', name, nicht: zeichen === '^', inhalt: [] };
      aktuell().push(abschnitt);
      stapel.push({ name, inhalt: abschnitt.inhalt });
    } else if (zeichen === '/') {
      const offen = stapel.pop();
      if (!offen) throw new GeruestFehler(`„{{/${name}}}“ schließt nichts, was geöffnet wurde.`);
      if (offen.name !== name) throw new GeruestFehler(`„{{/${name}}}“ schließt „{{#${offen.name}}}“ — die Namen müssen gleich sein.`);
    } else {
      aktuell().push({ art: 'platzhalter', name });
    }
  }
  if (pos < text.length) aktuell().push({ art: 'text', text: text.slice(pos) });
  if (stapel.length) throw new GeruestFehler(`„{{#${stapel[stapel.length - 1].name}}}“ wird nicht mit „{{/${stapel[stapel.length - 1].name}}}“ geschlossen.`);
  // Reste wie „{{ Kaltmiete }}“ oder „{{#}}“ sind Tippfehler, keine Absicht
  const rest = text.replace(MARKE, '');
  if (/\{\{|\}\}/.test(rest)) throw new GeruestFehler('Ungültige Klammern „{{ }}“: Platzhalter schreiben sich klein mit Unterstrich, z. B. {{kaltmiete}}.');
  return wurzel;
}

function fettUmsetzen(text: string): string {
  // **…** → Auszeichnung des Layouts; eine ungerade Zahl von ** prüft pruefeGeruest vorher
  let an = false;
  return text.replace(/\*\*/g, () => ((an = !an) ? FETT_AN : FETT_AUS));
}

/**
 * Wechselstelle für Fett, solange der Absatz zusammengesetzt wird. Erst der fertige Absatz entscheidet, was an und was
 * aus ist — sonst begänne jedes Textstück zwischen zwei Platzhaltern von vorn, und „**{{kaltmiete}}**“ würde falsch
 * (Test 06.12.2026). Werte werden roh eingesetzt; ein „**“ in einem Wert bleibt Text.
 */
const FETT_WECHSEL = '\ue002';

function fettAufloesen(text: string): string {
  let an = false;
  const gesetzt = text.replace(/\ue002/g, () => ((an = !an) ? FETT_AN : FETT_AUS));
  // Werte bringen eigenes Fett mit (Konten, fett()); in **{{mietkonto}}** läge es doppelt. Nur die äußere Klammer
  // zählt, und am Absatzende ist Fett immer zu (QA 06.12.2026)
  let tiefe = 0;
  let aus = '';
  for (const z of gesetzt) {
    if (z === FETT_AN) {
      if (tiefe++ === 0) aus += z;
    } else if (z === FETT_AUS) {
      if (tiefe > 0 && --tiefe === 0) aus += z;
    } else aus += z;
  }
  return tiefe > 0 ? aus + FETT_AUS : aus;
}

/** „**“ muss je Ebene paarweise stehen — sonst bliebe Fett offen, wenn ein Abschnitt wegfällt */
function fettUngepaart(stuecke: Stueck[]): boolean {
  let zahl = 0;
  for (const s of stuecke) {
    if (s.art === 'text') zahl += s.text.match(/\*\*/g)?.length ?? 0;
    else if (s.art === 'abschnitt' && fettUngepaart(s.inhalt)) return true;
  }
  return zahl % 2 === 1;
}

function setzeText(stuecke: Stueck[], kontext: { werte: Record<string, string | undefined>; bedingungen: Record<string, boolean> }): string {
  let aus = '';
  for (const s of stuecke) {
    if (s.art === 'text') aus += s.text.split('**').join(FETT_WECHSEL);
    else if (s.art === 'platzhalter') {
      const wert = hat(kontext.werte, s.name) ? kontext.werte[s.name] : undefined;
      if (wert === undefined || wert === null) {
        const eintrag = hat(PLATZHALTER, s.name) ? PLATZHALTER[s.name] : undefined;
        throw new GeruestFehler(
          eintrag
            ? `Der Platzhalter {{${s.name}}} hat für diesen Vertrag keinen Wert${eintrag.nurWenn ? ` (nur bei „${eintrag.nurWenn}“)` : ''}.`
            : `Den Platzhalter {{${s.name}}} gibt es nicht.`,
        );
      }
      aus += wert;
    } else if (giltBedingung(s.nicht ? `!${s.name}` : s.name, kontext.bedingungen)) {
      aus += setzeText(s.inhalt, kontext);
    }
  }
  return aus;
}

// ─── Rendern ───────────────────────────────────────────────────────────────────

export interface GerenderterAbsatz {
  nummer?: string;
  text: string;
  linksbuendig?: boolean;
  eng?: boolean;
  bold?: boolean;
}

export interface GerenderterParagraph<B> {
  nummer: string;
  titel: string;
  absaetze: Array<GerenderterAbsatz | B>;
}

export interface GeruestKontext<B> {
  werte: Record<string, string | undefined>;
  bedingungen: Record<string, boolean>;
  /** Je Block die fertigen Absätze (Tabellen, Zeilen) */
  bloecke: Record<string, B[]>;
}

/** Das Gerüst für einen Vertrag: Bedingungen auswerten, Platzhalter füllen, Nummern vergeben */
export function rendereGeruest<B>(g: Vertragsgeruest, kontext: GeruestKontext<B>): GerenderterParagraph<B>[] {
  const aus: GerenderterParagraph<B>[] = [];
  for (const p of g.paragraphen) {
    if (!giltBedingung(p.wenn, kontext.bedingungen)) continue;
    const absaetze: Array<GerenderterAbsatz | B> = [];
    let ziffer = 0;
    for (const a of p.absaetze) {
      if (!giltBedingung(a.wenn, kontext.bedingungen)) continue;
      if (a.block) {
        const block = hat(kontext.bloecke, a.block) ? kontext.bloecke[a.block] : undefined;
        if (!block) throw new GeruestFehler(`Den Block „${a.block}“ gibt es für diesen Vertrag nicht.`);
        absaetze.push(...block);
        continue;
      }
      const r: GerenderterAbsatz = { text: fettAufloesen(setzeText(zerlegeText(a.text ?? ''), kontext)) };
      // Ein Absatz, dessen Text ganz unter nicht geltenden Abschnitten stand, fällt weg — samt Ziffer (Review 06.12.2026)
      if (!r.text.replace(/[\ue000\ue001]/g, '').trim()) continue;
      if (a.nummeriert) r.nummer = `${++ziffer}.`;
      if (a.linksbuendig) r.linksbuendig = true;
      if (a.eng) r.eng = true;
      if (a.fett) r.bold = true;
      // Nummer zuerst, wie die Absätze bisher geschrieben waren
      absaetze.push(r.nummer ? { nummer: r.nummer, ...r } : r);
    }
    // Ohne Inhalt kein „§ n“ ohne Text, und die folgenden Nummern rücken nicht auf
    if (absaetze.length === 0) continue;
    aus.push({ nummer: `§ ${aus.length + 1}`, titel: p.titel, absaetze });
  }
  return aus;
}

// ─── Prüfen ────────────────────────────────────────────────────────────────────

export const ID_MUSTER = /^[a-z][a-z0-9_]{0,59}$/;
const MAX_ZEICHEN = 400_000;

export interface GeruestPruefung {
  fehler: string[];
  hinweise: string[];
}

function pruefeBedingung(b: unknown, wo: string, fehler: string[]): void {
  if (typeof b === 'string') {
    if (!NAME.test(b)) fehler.push(`${wo}: „${b}“ ist kein Bedingungsname.`);
    else if (!hat(BEDINGUNGEN, b.replace(/^!/, ''))) fehler.push(`${wo}: Die Bedingung „${b.replace(/^!/, '')}“ gibt es nicht.`);
    return;
  }
  if (b && typeof b === 'object' && !Array.isArray(b)) {
    const schluessel = Object.keys(b);
    const liste = (b as Record<string, unknown>)[schluessel[0]];
    if (schluessel.length === 1 && (schluessel[0] === 'alle' || schluessel[0] === 'eine') && Array.isArray(liste) && liste.length > 0) {
      liste.forEach((x) => pruefeBedingung(x, wo, fehler));
      return;
    }
  }
  fehler.push(`${wo}: Bedingung muss ein Name, „!Name“, { "alle": [...] } oder { "eine": [...] } sein.`);
}

/** Platzhalter und Abschnitte im Text, mit den Bedingungen, unter denen sie stehen */
function platzhalterMitUmfeld(stuecke: Stueck[], umfeld: Set<string>, ziel: { name: string; umfeld: Set<string> }[], abschnitte: string[]): void {
  for (const s of stuecke) {
    if (s.art === 'platzhalter') ziel.push({ name: s.name, umfeld });
    else if (s.art === 'abschnitt') {
      abschnitte.push(s.name);
      const innen = new Set(umfeld);
      innen.add(s.nicht ? `!${s.name}` : s.name);
      platzhalterMitUmfeld(s.inhalt, innen, ziel, abschnitte);
    }
  }
}

/**
 * Prüft ein Gerüst vollständig. Fehler verhindern das Speichern und Aktivieren; Hinweise nicht.
 * `wert` ist ungeprüft (aus der Datenbank oder von Claude).
 */
export function pruefeGeruest(wert: unknown): GeruestPruefung {
  const fehler: string[] = [];
  const hinweise: string[] = [];
  if (!wert || typeof wert !== 'object' || Array.isArray(wert)) return { fehler: ['Das Gerüst muss ein Objekt sein.'], hinweise };
  const g = wert as Record<string, unknown>;
  if (JSON.stringify(g).length > MAX_ZEICHEN) fehler.push(`Das Gerüst ist zu groß (höchstens ${MAX_ZEICHEN.toLocaleString('de-DE')} Zeichen).`);
  const erlaubt = new Set(['format', 'titel', 'einleitung', 'paragraphen']);
  for (const k of Object.keys(g)) if (!erlaubt.has(k)) fehler.push(`Unbekanntes Feld „${k}“ im Gerüst.`);
  if (g.format !== GERUEST_FORMAT) fehler.push(`format muss ${GERUEST_FORMAT} sein.`);
  if (typeof g.titel !== 'string' || !g.titel.trim() || g.titel.length > 100) fehler.push('titel: 1 bis 100 Zeichen.');
  if (typeof g.einleitung !== 'string' || g.einleitung.length > 300) fehler.push('einleitung: Text mit höchstens 300 Zeichen.');
  if (!Array.isArray(g.paragraphen) || g.paragraphen.length === 0) return { fehler: [...fehler, 'paragraphen: mindestens ein Paragraph.'], hinweise };
  if (g.paragraphen.length > 100) fehler.push('Höchstens 100 Paragraphen.');

  const ids = new Set<string>();
  const benutzteBloecke = new Set<string>();
  const neueId = (id: unknown, wo: string) => {
    if (typeof id !== 'string' || !ID_MUSTER.test(id)) fehler.push(`${wo}: id muss klein mit Ziffern/Unterstrich sein (z. B. „mietzeit_ende“).`);
    else if (ids.has(id)) fehler.push(`${wo}: Die id „${id}“ kommt doppelt vor.`);
    else ids.add(id);
  };

  g.paragraphen.forEach((pRoh: unknown, i: number) => {
    const wo = `Paragraph ${i + 1}`;
    if (!pRoh || typeof pRoh !== 'object' || Array.isArray(pRoh)) {
      fehler.push(`${wo}: muss ein Objekt sein.`);
      return;
    }
    const p = pRoh as Record<string, unknown>;
    for (const k of Object.keys(p)) if (!['id', 'titel', 'wenn', 'absaetze'].includes(k)) fehler.push(`${wo}: unbekanntes Feld „${k}“.`);
    neueId(p.id, wo);
    const pWo = typeof p.id === 'string' ? `Paragraph „${p.id}“` : wo;
    if (typeof p.titel !== 'string' || !p.titel.trim() || p.titel.length > 200) fehler.push(`${pWo}: titel 1 bis 200 Zeichen.`);
    if (p.wenn !== undefined) pruefeBedingung(p.wenn, pWo, fehler);
    if (!Array.isArray(p.absaetze) || p.absaetze.length === 0) {
      fehler.push(`${pWo}: mindestens ein Absatz.`);
      return;
    }
    if (p.absaetze.length > 80) fehler.push(`${pWo}: höchstens 80 Absätze.`);
    const pUmfeld = new Set<string>();
    sicherGeltend(p.wenn as Bedingung | undefined, pUmfeld);

    p.absaetze.forEach((aRoh: unknown, j: number) => {
      const aWo0 = `${pWo}, Absatz ${j + 1}`;
      if (!aRoh || typeof aRoh !== 'object' || Array.isArray(aRoh)) {
        fehler.push(`${aWo0}: muss ein Objekt sein.`);
        return;
      }
      const a = aRoh as Record<string, unknown>;
      for (const k of Object.keys(a)) {
        if (!['id', 'text', 'block', 'nummeriert', 'wenn', 'linksbuendig', 'eng', 'fett'].includes(k)) fehler.push(`${aWo0}: unbekanntes Feld „${k}“.`);
      }
      neueId(a.id, aWo0);
      const aWo = typeof a.id === 'string' ? `Absatz „${a.id}“` : aWo0;
      for (const k of ['nummeriert', 'linksbuendig', 'eng', 'fett']) {
        if (a[k] !== undefined && typeof a[k] !== 'boolean') fehler.push(`${aWo}: ${k} muss true oder false sein.`);
      }
      if (a.wenn !== undefined) pruefeBedingung(a.wenn, aWo, fehler);
      if ((a.text === undefined) === (a.block === undefined)) {
        fehler.push(`${aWo}: entweder text oder block angeben.`);
        return;
      }
      if (a.block !== undefined) {
        if (typeof a.block !== 'string' || !hat(BLOECKE, a.block)) fehler.push(`${aWo}: Den Block „${String(a.block)}“ gibt es nicht (${Object.keys(BLOECKE).join(', ')}).`);
        else benutzteBloecke.add(a.block);
        if (a.nummeriert || a.fett) fehler.push(`${aWo}: Ein Block wird nicht nummeriert und nicht fett gesetzt.`);
        return;
      }
      if (typeof a.text !== 'string' || !a.text.trim()) {
        fehler.push(`${aWo}: Der Text ist leer.`);
        return;
      }
      if (a.text.length > 8000) fehler.push(`${aWo}: höchstens 8.000 Zeichen.`);
      if (a.text.includes(FETT_AN) || a.text.includes(FETT_AUS) || a.text.includes(FETT_WECHSEL)) fehler.push(`${aWo}: enthält unzulässige Steuerzeichen.`);
      if ((a.text.match(/\*\*/g)?.length ?? 0) % 2 === 1) fehler.push(`${aWo}: „**“ für Fettdruck muss paarweise stehen.`);
      let stuecke: Stueck[];
      try {
        stuecke = zerlegeText(a.text);
      } catch (e) {
        fehler.push(`${aWo}: ${(e as Error).message}`);
        return;
      }
      if (fettUngepaart(stuecke)) {
        fehler.push(`${aWo}: Ein „**“-Paar für Fettdruck reicht über den Rand eines {{#…}}-Abschnitts — Anfang und Ende gehören in denselben Abschnitt.`);
      }
      const umfeld = new Set(pUmfeld);
      sicherGeltend(a.wenn as Bedingung | undefined, umfeld);
      const platzhalter: { name: string; umfeld: Set<string> }[] = [];
      const abschnitte: string[] = [];
      platzhalterMitUmfeld(stuecke, umfeld, platzhalter, abschnitte);
      for (const name of abschnitte) {
        if (!hat(BEDINGUNGEN, name)) fehler.push(`${aWo}: Die Bedingung „${name}“ in {{#${name}}} gibt es nicht.`);
      }
      for (const { name, umfeld: u } of platzhalter) {
        const eintrag = hat(PLATZHALTER, name) ? PLATZHALTER[name] : undefined;
        if (!eintrag) {
          fehler.push(`${aWo}: Den Platzhalter {{${name}}} gibt es nicht.`);
          continue;
        }
        // Ohne die Bedingung fehlte der Wert bei manchen Verträgen — das Rendern bräche dann ab
        if (eintrag.nurWenn && !u.has(eintrag.nurWenn)) {
          fehler.push(`${aWo}: {{${name}}} hat nur einen Wert, wenn „${eintrag.nurWenn}“ gilt — den Absatz mit "wenn": "${eintrag.nurWenn}" versehen oder die Stelle in {{#${eintrag.nurWenn}}}…{{/${eintrag.nurWenn}}} setzen.`);
        }
      }
    });
  });

  if (!benutzteBloecke.has('betriebskostentabelle')) hinweise.push('Die Betriebskostentabelle fehlt — ohne benannte Betriebskosten kann nichts umgelegt werden (§ 556 Abs. 1 BGB).');
  if (!benutzteBloecke.has('zusatzvereinbarungen')) hinweise.push('Der Block „zusatzvereinbarungen“ fehlt — im Generator eingetragene individuelle Vereinbarungen würden nicht gedruckt.');
  return { fehler, hinweise };
}

/** Prüft und wirft bei Fehlern — vor dem Rendern eines Gerüsts aus der Datenbank */
export function alsGeruest(wert: unknown): Vertragsgeruest {
  const { fehler } = pruefeGeruest(wert);
  if (fehler.length > 0) throw new GeruestFehler(`Das Vertragsgerüst ist fehlerhaft: ${fehler.slice(0, 3).join(' ')}${fehler.length > 3 ? ` (und ${fehler.length - 3} weitere)` : ''}`);
  return wert as Vertragsgeruest;
}

// ─── Ändern ────────────────────────────────────────────────────────────────────

export type GeruestAenderung =
  | { aktion: 'kopf_setzen'; titel?: string; einleitung?: string }
  | { aktion: 'paragraph_einfuegen'; nach?: string | null; paragraph: GeruestParagraph }
  | { aktion: 'paragraph_aendern'; id: string; titel?: string; wenn?: Bedingung | null }
  | { aktion: 'paragraph_entfernen'; id: string }
  | { aktion: 'paragraph_verschieben'; id: string; nach: string | null }
  | { aktion: 'absatz_einfuegen'; paragraph: string; nach?: string | null; absatz: GeruestAbsatz }
  | { aktion: 'absatz_aendern'; id: string; text?: string; wenn?: Bedingung | null; nummeriert?: boolean; linksbuendig?: boolean; eng?: boolean; fett?: boolean }
  | { aktion: 'absatz_entfernen'; id: string }
  | { aktion: 'absatz_verschieben'; id: string; paragraph?: string; nach: string | null }
  | { aktion: 'text_ersetzen'; suchen: string; ersetzen: string; absatz?: string };

function findeParagraph(g: Vertragsgeruest, id: string): number {
  const i = g.paragraphen.findIndex((p) => p.id === id);
  if (i < 0) throw new GeruestFehler(`Den Paragraphen „${id}“ gibt es nicht.`);
  return i;
}

function findeAbsatz(g: Vertragsgeruest, id: string): { p: GeruestParagraph; i: number } {
  for (const p of g.paragraphen) {
    const i = p.absaetze.findIndex((a) => a.id === id);
    if (i >= 0) return { p, i };
  }
  throw new GeruestFehler(`Den Absatz „${id}“ gibt es nicht.`);
}

function setzeOderLoesche<T extends object>(ziel: T, feld: keyof T, wert: unknown): void {
  if (wert === undefined) return;
  if (wert === null || wert === false) delete ziel[feld];
  else (ziel as Record<string, unknown>)[feld as string] = wert;
}

/**
 * Wendet Änderungen der Reihe nach auf eine Kopie an. Wirft bei unbekannten ids; ob das Ergebnis gültig ist, prüft
 * danach pruefeGeruest. Gibt auch zurück, welche Paragraphen und Absätze betroffen waren (für „vorher“).
 */
export function aendereGeruest(g: Vertragsgeruest, aenderungen: readonly GeruestAenderung[]): { geruest: Vertragsgeruest; betroffen: string[]; ersetzungen: number } {
  const neu: Vertragsgeruest = structuredClone(g);
  const betroffen = new Set<string>();
  let ersetzungen = 0;
  aenderungen.forEach((x, n) => {
    const aktion = x && typeof x === 'object' ? (x as { aktion?: unknown }).aktion : undefined;
    const wo = `Änderung ${n + 1}${typeof aktion === 'string' ? ` (${aktion})` : ''}`;
    try {
      if (!x || typeof x !== 'object' || Array.isArray(x)) throw new GeruestFehler('Eine Änderung ist ein Objekt mit „aktion“.');
      switch (x.aktion) {
        case 'kopf_setzen':
          if (x.titel !== undefined) neu.titel = x.titel;
          if (x.einleitung !== undefined) neu.einleitung = x.einleitung;
          betroffen.add('kopf');
          break;
        case 'paragraph_einfuegen': {
          if (!x.paragraph || typeof x.paragraph !== 'object') throw new GeruestFehler('paragraph fehlt ({ id, titel, absaetze }).');
          const pos = x.nach ? findeParagraph(neu, x.nach) + 1 : 0;
          neu.paragraphen.splice(pos, 0, structuredClone(x.paragraph));
          betroffen.add(x.paragraph.id);
          break;
        }
        case 'paragraph_aendern': {
          const p = neu.paragraphen[findeParagraph(neu, x.id)];
          if (x.titel !== undefined) p.titel = x.titel;
          setzeOderLoesche(p, 'wenn', x.wenn);
          betroffen.add(x.id);
          break;
        }
        case 'paragraph_entfernen':
          neu.paragraphen.splice(findeParagraph(neu, x.id), 1);
          betroffen.add(x.id);
          break;
        case 'paragraph_verschieben': {
          if (x.nach === x.id) throw new GeruestFehler('Ein Paragraph lässt sich nicht hinter sich selbst verschieben.');
          const [p] = neu.paragraphen.splice(findeParagraph(neu, x.id), 1);
          const pos = x.nach ? findeParagraph(neu, x.nach) + 1 : 0;
          neu.paragraphen.splice(pos, 0, p);
          betroffen.add(x.id);
          break;
        }
        case 'absatz_einfuegen': {
          if (!x.absatz || typeof x.absatz !== 'object') throw new GeruestFehler('absatz fehlt ({ id, text } oder { id, block }).');
          const p = neu.paragraphen[findeParagraph(neu, x.paragraph)];
          let pos = 0;
          if (x.nach) {
            pos = p.absaetze.findIndex((a) => a.id === x.nach) + 1;
            if (pos === 0) throw new GeruestFehler(`Den Absatz „${x.nach}“ gibt es in „${x.paragraph}“ nicht.`);
          }
          p.absaetze.splice(pos, 0, structuredClone(x.absatz));
          betroffen.add(x.absatz.id);
          break;
        }
        case 'absatz_aendern': {
          const { p, i } = findeAbsatz(neu, x.id);
          const a = p.absaetze[i];
          if (x.text !== undefined) {
            if (a.block) throw new GeruestFehler(`„${x.id}“ ist ein Block; sein Inhalt kommt aus den Vertragsdaten.`);
            a.text = x.text;
          }
          setzeOderLoesche(a, 'wenn', x.wenn);
          for (const k of ['nummeriert', 'linksbuendig', 'eng', 'fett'] as const) setzeOderLoesche(a, k, x[k]);
          betroffen.add(x.id);
          break;
        }
        case 'absatz_entfernen': {
          const { p, i } = findeAbsatz(neu, x.id);
          p.absaetze.splice(i, 1);
          betroffen.add(x.id);
          break;
        }
        case 'absatz_verschieben': {
          if (x.nach === x.id) throw new GeruestFehler('Ein Absatz lässt sich nicht hinter sich selbst verschieben.');
          const { p, i } = findeAbsatz(neu, x.id);
          const [a] = p.absaetze.splice(i, 1);
          const ziel = x.paragraph ? neu.paragraphen[findeParagraph(neu, x.paragraph)] : p;
          let pos = 0;
          if (x.nach) {
            pos = ziel.absaetze.findIndex((b) => b.id === x.nach) + 1;
            if (pos === 0) throw new GeruestFehler(`Den Absatz „${x.nach}“ gibt es in „${ziel.id}“ nicht.`);
          }
          ziel.absaetze.splice(pos, 0, a);
          betroffen.add(x.id);
          break;
        }
        case 'text_ersetzen': {
          if (typeof x.suchen !== 'string' || !x.suchen) throw new GeruestFehler('suchen ist leer.');
          if (typeof x.ersetzen !== 'string') throw new GeruestFehler('ersetzen fehlt (leerer Text "" löscht die Stelle).');
          let treffer = 0;
          for (const p of neu.paragraphen) {
            for (const a of p.absaetze) {
              if (a.text === undefined || (x.absatz && a.id !== x.absatz)) continue;
              const teile = a.text.split(x.suchen);
              if (teile.length > 1) {
                treffer += teile.length - 1;
                a.text = teile.join(x.ersetzen);
                betroffen.add(a.id);
              }
            }
          }
          if (x.absatz) findeAbsatz(neu, x.absatz);
          if (treffer === 0) throw new GeruestFehler(`„${x.suchen}“ kommt ${x.absatz ? `in „${x.absatz}“ ` : ''}nicht vor.`);
          ersetzungen += treffer;
          break;
        }
        default:
          throw new GeruestFehler(`Unbekannte Aktion „${(x as { aktion: string }).aktion}“.`);
      }
    } catch (e) {
      throw new GeruestFehler(`${wo}: ${(e as Error).message}`);
    }
  });
  return { geruest: neu, betroffen: [...betroffen], ersetzungen };
}

/** Die Teile (Kopf, Paragraphen, Absätze) eines Gerüsts mit den genannten ids — für „vorher“ im Protokoll */
export function teileDesGeruests(g: Vertragsgeruest, ids: readonly string[]): Record<string, unknown> {
  const aus: Record<string, unknown> = {};
  for (const id of ids) {
    if (id === 'kopf') aus.kopf = { titel: g.titel, einleitung: g.einleitung };
    const p = g.paragraphen.find((x) => x.id === id);
    if (p) {
      aus[id] = { titel: p.titel, wenn: p.wenn, absaetze: p.absaetze.map((a) => a.id) };
      continue;
    }
    for (const q of g.paragraphen) {
      const a = q.absaetze.find((x) => x.id === id);
      if (a) aus[id] = { ...a, paragraph: q.id };
    }
  }
  return aus;
}

// ─── Vorschau und Vergleich ──────────────────────────────────────────────────────

/** Beispielwerte für eine Vorschau ohne echten Vertrag; einzelne Bedingungen lassen sich umschalten */
export function beispielKontext(bedingungen: Record<string, boolean> = {}): GeruestKontext<GerenderterAbsatz> {
  const b: Record<string, boolean> = Object.fromEntries(Object.entries(BEDINGUNGEN).map(([k, v]) => [k, v.beispiel]));
  Object.assign(b, bedingungen);
  const werte: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(PLATZHALTER)) {
    werte[k] = v.nurWenn && !b[v.nurWenn] ? undefined : fettUmsetzen(v.beispiel);
  }
  const bloecke = Object.fromEntries(Object.entries(BLOECKE).map(([k, v]) => [k, v.beispiel.map((text) => ({ text, linksbuendig: true }))]));
  return { werte, bedingungen: b, bloecke };
}

/** Lesbarer Text eines gerenderten Gerüsts; Fett wird wieder zu ** */
export function alsLesetext(g: Vertragsgeruest, paragraphen: GerenderterParagraph<GerenderterAbsatz>[]): string {
  const fett = (t: string) => t.split(FETT_AN).join('**').split(FETT_AUS).join('**');
  const zeilen = [g.titel, '', `[Vertragsparteien] ${g.einleitung}`, ''];
  for (const p of paragraphen) {
    zeilen.push(`${p.nummer} ${p.titel}`);
    for (const a of p.absaetze) zeilen.push(`${a.nummer ? `${a.nummer} ` : ''}${fett(a.text)}`);
    zeilen.push('');
  }
  return zeilen.join('\n').trimEnd();
}

export interface GeruestUnterschied {
  art: 'neu' | 'entfernt' | 'geaendert' | 'verschoben';
  id: string;
  paragraph?: string;
  vorher?: unknown;
  nachher?: unknown;
}

/** JSON mit sortierten Schlüsseln — jsonb gibt Objekte in anderer Reihenfolge zurück, als sie geschrieben wurden */
function gleich(a: unknown, b: unknown): boolean {
  const sortiert = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(sortiert)
      : x && typeof x === 'object'
        ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sortiert((x as Record<string, unknown>)[k])]))
        : x;
  return JSON.stringify(sortiert(a)) === JSON.stringify(sortiert(b));
}

/** Was sich zwischen zwei Gerüsten geändert hat — Paragraphen und Absätze nach id */
export function vergleicheGerueste(alt: Vertragsgeruest, neu: Vertragsgeruest): GeruestUnterschied[] {
  const aus: GeruestUnterschied[] = [];
  if (alt.titel !== neu.titel || alt.einleitung !== neu.einleitung) {
    aus.push({ art: 'geaendert', id: 'kopf', vorher: { titel: alt.titel, einleitung: alt.einleitung }, nachher: { titel: neu.titel, einleitung: neu.einleitung } });
  }
  const absaetze = (g: Vertragsgeruest) => new Map(g.paragraphen.flatMap((p) => p.absaetze.map((a, i) => [a.id, { a, p: p.id, i }] as const)));
  const pAlt = new Map(alt.paragraphen.map((p, i) => [p.id, { p, i }]));
  const pNeu = new Map(neu.paragraphen.map((p, i) => [p.id, { p, i }]));
  const reihenfolge = (ids: string[], andere: Map<string, unknown>) => ids.filter((id) => andere.has(id));
  const altOrdnung = reihenfolge(alt.paragraphen.map((p) => p.id), pNeu);
  const neuOrdnung = reihenfolge(neu.paragraphen.map((p) => p.id), pAlt);
  for (const [id, { p }] of pAlt) if (!pNeu.has(id)) aus.push({ art: 'entfernt', id, vorher: { titel: p.titel } });
  for (const [id, { p }] of pNeu) {
    const v = pAlt.get(id);
    if (!v) aus.push({ art: 'neu', id, nachher: { titel: p.titel, absaetze: p.absaetze.length } });
    else if (v.p.titel !== p.titel || !gleich(v.p.wenn, p.wenn)) {
      aus.push({ art: 'geaendert', id, vorher: { titel: v.p.titel, wenn: v.p.wenn }, nachher: { titel: p.titel, wenn: p.wenn } });
    } else if (altOrdnung.indexOf(id) !== neuOrdnung.indexOf(id)) aus.push({ art: 'verschoben', id });
  }
  const aAlt = absaetze(alt);
  const aNeu = absaetze(neu);
  for (const [id, { a, p }] of aAlt) if (!aNeu.has(id)) aus.push({ art: 'entfernt', id, paragraph: p, vorher: a });
  for (const [id, { a, p }] of aNeu) {
    const v = aAlt.get(id);
    if (!v) aus.push({ art: 'neu', id, paragraph: p, nachher: a });
    else if (!gleich(v.a, a)) aus.push({ art: 'geaendert', id, paragraph: p, vorher: v.a, nachher: a });
    else if (v.p !== p) aus.push({ art: 'verschoben', id, paragraph: p });
  }
  return aus;
}

/** Bedingungen, Platzhalter und Blöcke, die ein Gerüst benutzt */
export function benutzteBausteine(g: Vertragsgeruest): { platzhalter: string[]; bedingungen: string[]; bloecke: string[] } {
  const platzhalter = new Set<string>();
  const bedingungen = new Set<string>();
  const bloecke = new Set<string>();
  for (const p of g.paragraphen) {
    if (p.wenn) namenIn(p.wenn, bedingungen);
    for (const a of p.absaetze) {
      if (a.wenn) namenIn(a.wenn, bedingungen);
      if (a.block) bloecke.add(a.block);
      if (a.text) {
        const ziel: { name: string; umfeld: Set<string> }[] = [];
        const abschnitte: string[] = [];
        platzhalterMitUmfeld(zerlegeText(a.text), new Set(), ziel, abschnitte);
        ziel.forEach((x) => platzhalter.add(x.name));
        abschnitte.forEach((x) => bedingungen.add(x));
      }
    }
  }
  return { platzhalter: [...platzhalter].sort(), bedingungen: [...bedingungen].sort(), bloecke: [...bloecke].sort() };
}
