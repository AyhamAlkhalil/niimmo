// Seit 06.12.2026 in _shared (vorher src/utils/mahnungPdfGenerator.ts): Der MCP-Server erzeugt dasselbe Schreiben unter Deno. jsPDF und
// die Bilder kommen als BriefMittel von außen; die App reicht sie in src/utils/mahnungPdfGenerator.ts herein. Ohne Bibliotheksimporte.
import { beginneBrief, type BriefMittel, type Unterzeichner } from './briefbogen.ts';
import { anredeFuerSchreiben } from './kuendigungsbestaetigung.ts';
import { MAHNUNG_KATALOG, mahnungKontext, type MahnungKontextDaten, postenZeilen, zinsZeilen } from './mahnungVorlage.ts';
import {
  blockTitel,
  type GerendertesSchreiben,
  rendereVorlage,
  type SchreibenSatz,
  type Schreibvorlage,
  setzeBrieftext,
  standardtext,
} from './schreibvorlage.ts';

export { monatsmietenText, rueckstandsUmfang } from './mahnungVorlage.ts';

export interface MahnungPdfData {
  // Empfänger
  anrede: string;
  mieterName: string;
  mieterNachname: string;
  /** Alle Mieter des Vertrags; ohne Angabe gilt nur mieterNachname. */
  mieter?: Array<{ vorname: string; nachname: string }>;
  mieterAdresse: string;
  mieterPlzOrt: string;
  /**
   * Anschrift unter dem Namen, je Zeile (seit 17.12.2026, auch für Anschriften im Ausland mit mehr als zwei Zeilen).
   * Gesetzt geht sie vor mieterAdresse/mieterPlzOrt.
   */
  anschriftZeilen?: string[];
  
  // Vertrag
  einheitBezeichnung: string;
  immobilieAdresse: string;
  vertragStart: string;
  /** Für {{mietobjekt}} und wohnraum/gewerbe der Vorlage (19.12.2026); ohne Angabe Wohnung */
  vertragsart?: string | null;
  einheitentyp?: string | null;
  
  // Mahnung
  mahnstufe: number;
  datum: string;
  
  // Forderungen
  offeneForderungen: Array<{
    monat: string;
    betrag: number;
  }>;
  gesamtRueckstand: number;
  anzahlMonatsmieten: number;
  /**
   * Davon offene Monatsmieten (pruefeKuendigungsrueckstand, 30.11.2026). Ohne Angabe gilt der ganze Rückstand als
   * Miete. Ist er kleiner, nennt das Schreiben die übrigen Forderungen (BKA, Gebühren, Sonstige) eigens.
   */
  mietrueckstand?: number;
  /** Stufe 3: Variante des § 543 Abs. 2 Satz 1 Nr. 3 BGB, die die Kündigung trägt (kuendigungsVariante) */
  kuendigungsgrund?: 'a' | 'b';
  /** Stufe 3: Fälligkeitstermin (TT.MM.JJJJ), an dem das Kündigungsrecht entstand (pruefeKuendigungsrueckstand) */
  kuendigungsgrundAm?: string;
  
  // Kosten
  verzugszinsenDetails: Array<{
    monat: string;
    betrag: number;
    laufend?: boolean;
  }>;
  verzugszinsenGesamt: number;
  mahnkostenProSchreiben: number;
  anzahlMahnschreiben: number;
  mahnkostenGesamt: number;
  
  // Zahlungsfrist
  zahlungsfristDatum: string;
  /** Länge der Frist in Tagen, wie im Dialog eingetragen (Vorgabe 7). */
  zahlungsfristTage?: number;
  raeumungsfristDatum?: string;
  uebergabeDatum?: string;

  // Freitext
  freitext?: string;

  /** Rückfragenblock und Unterschrift; im Dialog vorbelegt mit dem Angemeldeten (30.10.2026) */
  unterzeichner: Unterzeichner;
}

/** Der Brief nach der Vorlage, mit Platzhaltern gefüllt (auch für die Vorschau im Chat) */
export function mahnungSchreiben(data: MahnungKontextDaten, vorlage: Schreibvorlage): GerendertesSchreiben {
  return rendereVorlage(vorlage, mahnungKontext(data), MAHNUNG_KATALOG);
}

/** Das Mahnschreiben als PDF, Wortlaut nach der Vorlage (seit 19.12.2026, vorher fest im Code) */
export function mahnungSetzen(data: MahnungPdfData, mittel: BriefMittel, satz: SchreibenSatz): Blob {
  const s = mahnungSchreiben(data, satz.vorlage);
  const brief = beginneBrief(mittel.neuesPdf(), mittel.bilder, {
    anschrift: anredeFuerSchreiben(data.anrede, data.mieter ?? [{ vorname: '', nachname: data.mieterNachname }]).anschrift,
    name: data.mieterName,
    zeilen: data.anschriftZeilen?.length ? data.anschriftZeilen : [data.mieterAdresse, data.mieterPlzOrt],
    datum: data.datum,
    betreff: s.betreff,
    unterzeichner: data.unterzeichner,
  });
  setzeBrieftext(brief, s, {
    freitext: (b, titel) => {
      blockTitel(b, titel);
      b.freitext(data.freitext ?? '');
    },
    offene_posten: (b, titel) => {
      blockTitel(b, titel);
      b.aufzaehlung(postenZeilen(data));
    },
    verzugszinsen: (b, titel) => {
      blockTitel(b, titel);
      b.aufzaehlung(zinsZeilen(data));
    },
  });
  return brief.fertig();
}

/** Vorbelegung von „Text anpassen“ im Dialog: der Teil des Schreibens, den ein eigener Text ersetzt */
export function mahnungStandardtext(data: MahnungKontextDaten, vorlage: Schreibvorlage): string {
  return standardtext(vorlage, mahnungKontext({ ...data, freitext: undefined }), MAHNUNG_KATALOG, {
    offene_posten: postenZeilen(data),
    verzugszinsen: zinsZeilen(data),
  }).join('\n');
}
