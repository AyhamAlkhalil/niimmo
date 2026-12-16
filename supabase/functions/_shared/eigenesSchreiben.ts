// Eigene Schreiben aus einer Vorlage (16.12.2026): Vorlagen der Art „eigen“ legt Claude selbst an — etwa die
// Vermieterbescheinigung, die der Kunde am 16.12.2026 in LibreOffice geschrieben hat, weil es keinen Weg dafür gab.
// Ein eigenes Schreiben steht auf dem Briefbogen der Kundenvorlage, geht an die Mieter eines Vertrags (oder an eine
// freie Anschrift) und füllt die Platzhalter aus dem Vertrag und aus den eigenen Feldern der Vorlage.
// Ohne Bibliotheksimporte.

import { beginneBrief, type BriefMittel, type Unterzeichner } from './briefbogen.ts';
import { FIRMA } from './firma.ts';
import { mietartFuerFrist } from './kuendigungsfristen.ts';
import { mietobjekt } from './kuendigungsbestaetigung.ts';
import {
  feldwerte,
  rendereVorlage,
  setzeBrieftext,
  VorlagenFehler,
  type GerendertesSchreiben,
  type Schreibvorlage,
  type VorlagenKatalog,
  type VorlagenKontext,
} from './schreibvorlage.ts';

export const EIGEN_KATALOG: VorlagenKatalog = {
  art: 'eigen',
  titel: 'Eigenes Schreiben',
  eigeneFelder: true,
  platzhalter: {
    briefdatum: { beschreibung: 'Datum des Schreibens', beispiel: '16.12.2026' },
    briefanrede: { beschreibung: 'Anrede der Empfänger mit Komma („Sehr geehrte Frau Muster,“; ohne Person „Sehr geehrte Damen und Herren,“)', beispiel: 'Sehr geehrte Frau Mustermann,' },
    empfaenger_name: { beschreibung: 'Name der Empfänger wie in der Anschrift', beispiel: 'Erika Mustermann' },
    vermieter_firma: { beschreibung: 'Firmenname des Vermieters', beispiel: FIRMA.name },
    vermieter_anschrift: { beschreibung: 'Anschrift des Vermieters', beispiel: `${FIRMA.strasse}, ${FIRMA.plzOrt}` },
    unterzeichner: { beschreibung: 'Name dessen, der unterschreibt', beispiel: 'Denis Mikyas' },
    unterzeichner_funktion: { beschreibung: 'Funktion dessen, der unterschreibt', beispiel: 'Geschäftsführer' },
    mieter_namen: { beschreibung: 'Namen aller Mieter des Vertrags, mit „und“ verbunden', beispiel: 'Erika Mustermann und Max Mustermann', nurWenn: 'mit_vertrag' },
    objekt_name: { beschreibung: 'Name des Objekts in der Verwaltung', beispiel: 'Objekt 2 Celle', nurWenn: 'mit_vertrag' },
    objekt_adresse: { beschreibung: 'Anschrift der Mietsache', beispiel: 'Burger Landstraße 18, 29227 Celle', nurWenn: 'mit_vertrag' },
    einheit: { beschreibung: 'Mietsache: Art, Lage, Zimmer, Fläche', beispiel: 'Wohnung, 1. OG links, 3 Zimmer, 74 m²', nurWenn: 'mit_vertrag' },
    mietobjekt: { beschreibung: 'Mietsache mit Artikel im Akkusativ („die Wohnung“)', beispiel: 'die Wohnung', nurWenn: 'mit_vertrag' },
    mietobjekt_art: { beschreibung: 'Mietsache ohne Artikel („Wohnung“, „Gewerbeeinheit“)', beispiel: 'Wohnung', nurWenn: 'mit_vertrag' },
    etage: { beschreibung: 'Lage im Haus', beispiel: '1. OG links', nurWenn: 'etage' },
    wohnflaeche: { beschreibung: 'Fläche der Mietsache', beispiel: '74 m²', nurWenn: 'wohnflaeche' },
    zimmer: { beschreibung: 'Zahl der Zimmer', beispiel: '3', nurWenn: 'zimmer' },
    mietbeginn: { beschreibung: 'Beginn des Mietverhältnisses (fehlt er am Vertrag, entsteht kein Schreiben)', beispiel: '01.10.2024', nurWenn: 'mit_vertrag' },
    vertragsende: { beschreibung: 'Ende des Mietverhältnisses (gekündigt oder beendet)', beispiel: '31.03.2027', nurWenn: 'vertragsende' },
    kaltmiete: { beschreibung: 'Monatliche Nettokaltmiete', beispiel: '650,00 €', nurWenn: 'mit_vertrag' },
    betriebskosten: { beschreibung: 'Monatliche Betriebskostenvorauszahlung', beispiel: '180,00 €', nurWenn: 'mit_vertrag' },
    gesamtmiete: { beschreibung: 'Kaltmiete plus Betriebskosten', beispiel: '830,00 €', nurWenn: 'mit_vertrag' },
  },
  bedingungen: {
    mit_vertrag: { beschreibung: 'Das Schreiben ist für einen Mietvertrag erstellt', beispiel: true },
    mehrere_mieter: { beschreibung: 'Mehr als ein Mieter am Vertrag', beispiel: false, impliziert: ['mit_vertrag'] },
    wohnraum: { beschreibung: 'Die Mietsache ist Wohnraum', beispiel: true, impliziert: ['mit_vertrag'] },
    gewerbe: { beschreibung: 'Die Mietsache ist Gewerbe, Lager oder Büro', beispiel: false, impliziert: ['mit_vertrag'] },
    laufend: { beschreibung: 'Der Vertrag läuft (kein Ende erreicht)', beispiel: true, impliziert: ['mit_vertrag'] },
    vertragsende: { beschreibung: 'Ein Vertragsende ist eingetragen', beispiel: false, impliziert: ['mit_vertrag'] },
    etage: { beschreibung: 'Die Lage im Haus ist eingetragen', beispiel: true, impliziert: ['mit_vertrag'] },
    wohnflaeche: { beschreibung: 'Die Fläche ist eingetragen', beispiel: true, impliziert: ['mit_vertrag'] },
    zimmer: { beschreibung: 'Die Zahl der Zimmer ist eingetragen', beispiel: true, impliziert: ['mit_vertrag'] },
  },
  bloecke: {},
  texte: {},
  einstellungen: {
    vertrag_noetig: { beschreibung: 'Das Schreiben entsteht immer für einen Mietvertrag (an dessen Mieter)', vorgabe: true },
  },
};

/** Was ein eigenes Schreiben über den Vertrag wissen muss; null ohne Vertrag (freie Anschrift) */
export interface VertragsangabenFuerSchreiben {
  mieterNamen: string[];
  objektName: string;
  objektAdresse: string;
  einheit: string;
  einheitentyp: string | null;
  etage: string | null;
  qm: number | null;
  zimmer: number | null;
  /** JJJJ-MM-TT */
  mietbeginn: string | null;
  /** JJJJ-MM-TT, aus getVertragsende */
  vertragsende: string | null;
  laufend: boolean;
  kaltmiete: number | null;
  betriebskosten: number | null;
}

export interface EigenesSchreibenDaten {
  /** TT.MM.JJJJ */
  briefdatum: string;
  empfaenger: {
    /** „Frau“ / „Herrn“ über dem Namen */
    anschrift?: string;
    name: string | string[];
    zeilen: string[];
    /** Briefanrede mit Komma */
    gruss: string;
  };
  vertrag: VertragsangabenFuerSchreiben | null;
  /** Werte der eigenen Felder, wie eingegeben */
  felder?: Record<string, unknown>;
}

function datum(iso: string | null): string | undefined {
  return iso ? iso.slice(0, 10).split('-').reverse().join('.') : undefined;
}

/** Ohne eingetragenen Betrag kein Wert — das Schreiben sperrt dann, statt „0,00 €“ zu bescheinigen (QA 16.12.2026) */
function euro(v: number | null | undefined): string | undefined {
  return v == null || !Number.isFinite(v) ? undefined : `${v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}

function namenMitUnd(namen: string[]): string {
  return namen.length <= 1 ? namen.join('') : `${namen.slice(0, -1).join(', ')} und ${namen[namen.length - 1]}`;
}

/** Werte und Bedingungen eines eigenen Schreibens; fehlende Pflichtfelder sperren */
export function eigenerKontext(v: Schreibvorlage, d: EigenesSchreibenDaten, u: Unterzeichner): VorlagenKontext {
  const felder = feldwerte(v, d.felder as Record<string, unknown> | undefined);
  if (felder.fehlt.length > 0) throw new VorlagenFehler(felder.fehlt.join(' '));
  const x = d.vertrag;
  const wohnraum = x ? mietartFuerFrist(null, x.einheitentyp) === 'wohnraum' : false;
  const objekt = x ? mietobjekt(null, x.einheitentyp) : null;
  const flaeche = x?.qm && x.qm > 0 ? `${x.qm.toLocaleString('de-DE', { maximumFractionDigits: 2 })} m²` : undefined;
  const zimmer = x?.zimmer && x.zimmer > 0 ? String(x.zimmer).replace('.', ',') : undefined;
  const etage = x?.etage?.trim() || undefined;
  return {
    werte: {
      briefdatum: d.briefdatum,
      briefanrede: d.empfaenger.gruss,
      empfaenger_name: [d.empfaenger.name].flat().join(', '),
      vermieter_firma: FIRMA.name,
      vermieter_anschrift: `${FIRMA.strasse}, ${FIRMA.plzOrt}`,
      unterzeichner: u.unterschrift,
      unterzeichner_funktion: u.funktion,
      mieter_namen: x ? namenMitUnd(x.mieterNamen) : undefined,
      objekt_name: x ? x.objektName : undefined,
      objekt_adresse: x ? x.objektAdresse : undefined,
      einheit: x ? x.einheit : undefined,
      mietobjekt: objekt?.akkusativ,
      mietobjekt_art: objekt?.akkusativ.replace(/^(die|den|das)\s+/, ''),
      etage,
      wohnflaeche: flaeche,
      zimmer,
      mietbeginn: datum(x?.mietbeginn ?? null),
      vertragsende: datum(x?.vertragsende ?? null),
      kaltmiete: x ? euro(x.kaltmiete) : undefined,
      betriebskosten: x ? euro(x.betriebskosten) : undefined,
      gesamtmiete: x && x.kaltmiete != null && x.betriebskosten != null ? euro(x.kaltmiete + x.betriebskosten) : undefined,
      ...felder.werte,
    },
    bedingungen: {
      mit_vertrag: !!x,
      mehrere_mieter: (x?.mieterNamen.length ?? 0) > 1,
      wohnraum,
      gewerbe: !!x && !wohnraum,
      laufend: !!x?.laufend,
      vertragsende: !!x?.vertragsende,
      etage: !!etage,
      wohnflaeche: !!flaeche,
      zimmer: !!zimmer,
      ...felder.bedingungen,
    },
  };
}

export function eigenesSchreiben(v: Schreibvorlage, d: EigenesSchreibenDaten, u: Unterzeichner): GerendertesSchreiben {
  return rendereVorlage(v, eigenerKontext(v, d, u), EIGEN_KATALOG);
}

/** Setzt ein eigenes Schreiben auf dem Briefbogen */
export function eigenesSchreibenSetzen(
  d: EigenesSchreibenDaten,
  mittel: BriefMittel,
  satz: { vorlage: Schreibvorlage; unterzeichner: Unterzeichner; weitereAnlagen?: string[] },
): Blob {
  const s = eigenesSchreiben(satz.vorlage, d, satz.unterzeichner);
  const brief = beginneBrief(mittel.neuesPdf(), mittel.bilder, {
    anschrift: d.empfaenger.anschrift,
    name: d.empfaenger.name,
    zeilen: d.empfaenger.zeilen,
    datum: d.briefdatum,
    betreff: s.betreff,
    unterzeichner: satz.unterzeichner,
  });
  setzeBrieftext(brief, s, {}, { anlagen: satz.weitereAnlagen });
  return brief.fertig();
}
