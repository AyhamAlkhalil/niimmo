// Seit 06.12.2026 in _shared (vorher src/utils/mieterhoehungPdfGenerator.ts): Der MCP-Server erzeugt dasselbe Schreiben unter Deno. jsPDF und
// die Bilder kommen als BriefMittel von außen; die App reicht sie in src/utils/mieterhoehungPdfGenerator.ts herein. Ohne Bibliotheksimporte.
import { beginneBrief, type BriefMittel, type Unterzeichner } from './briefbogen.ts';
import { anredeFuerSchreiben } from './kuendigungsbestaetigung.ts';
import { type BegruendungsArt, MIETERHOEHUNG_KATALOG, mieterhoehungKontext, type MieterhoehungKontextDaten } from './mieterhoehungVorlage.ts';
import { blockTitel, type GerendertesSchreiben, rendereVorlage, type SchreibenSatz, type Schreibvorlage, setzeBrieftext } from './schreibvorlage.ts';

export { type BegruendungsArt, BEGRUENDUNGS_BEZEICHNUNG } from './mieterhoehungVorlage.ts';

export interface MieterhoehungPdfData {
  // Empfänger
  anrede: string;
  mieterName: string;
  mieterNachname: string;
  /** Alle Mieter des Vertrags; ohne Angabe gilt nur mieterName/mieterNachname. */
  mieter?: Array<{ vorname: string; nachname: string }>;
  mieterAdresse: string;
  mieterPlzOrt: string;
  /**
   * Anschrift unter dem Namen, je Zeile (seit 17.12.2026, auch für Anschriften im Ausland mit mehr als zwei Zeilen).
   * Gesetzt geht sie vor mieterAdresse/mieterPlzOrt.
   */
  anschriftZeilen?: string[];
  
  // Objekt
  immobilieName: string;
  immobilieAdresse: string;
  einheitBezeichnung: string;
  
  // Mietdaten
  aktuelleKaltmiete: number;
  aktuelleBetriebskosten: number;
  neueKaltmiete: number;
  neueBetriebskosten: number;
  
  // Datum
  datum: string;
  wirksamDatum: string;

  /**
   * Begründung nach § 558a Abs. 2 BGB. Ohne sie ist das Erhöhungsverlangen
   * formunwirksam — der Generator verweigert dann das PDF.
   */
  begruendungsart: BegruendungsArt;
  /** Der Begründungstext, den der Mieter nachprüfen kann. */
  begruendungText: string;

  /** Rückfragenblock und Unterschrift; im Dialog vorbelegt mit dem Angemeldeten (31.10.2026) */
  unterzeichner: Unterzeichner;
}

/**
 * Ein Erhöhungsverlangen ohne Begründung ist nach § 558a Abs. 1 BGB unwirksam.
 * Wie beim Mietvertrag gilt: Der Generator rät nichts — fehlt die Begründung,
 * entsteht kein PDF, statt ein formunwirksames Schreiben zu erzeugen.
 */
export function pruefeErhoehungsdaten(data: MieterhoehungPdfData): string[] {
  const fehlt: string[] = [];
  if (!data.begruendungsart) {
    fehlt.push('Es ist kein Begründungsmittel nach § 558a Abs. 2 BGB gewählt.');
  }
  if (!data.begruendungText?.trim()) {
    fehlt.push('Die Begründung ist leer. Der Mieter muss sie nachprüfen können.');
  }
  if (!(data.neueKaltmiete > data.aktuelleKaltmiete)) {
    fehlt.push('Die neue Kaltmiete liegt nicht über der bisherigen.');
  }
  if (!data.wirksamDatum) {
    fehlt.push('Es fehlt das Datum, ab dem die erhöhte Miete geschuldet wird.');
  }
  return fehlt;
}

/** Das Verlangen nach der Vorlage, mit Platzhaltern gefüllt (auch für die Vorschau im Chat) */
export function mieterhoehungSchreiben(data: MieterhoehungKontextDaten, vorlage: Schreibvorlage): GerendertesSchreiben {
  return rendereVorlage(vorlage, mieterhoehungKontext(data), MIETERHOEHUNG_KATALOG);
}

/** Layout nach der Briefvorlage des Kunden (31.10.2026), Wortlaut nach der Schreibvorlage (seit 19.12.2026). */
export function mieterhoehungSetzen(data: MieterhoehungPdfData, mittel: BriefMittel, satz: SchreibenSatz): Blob {
  const fehlt = pruefeErhoehungsdaten(data);
  if (fehlt.length > 0) {
    throw new Error(
      'Das Erhöhungsverlangen kann nicht erzeugt werden:\n' + fehlt.map((f) => `• ${f}`).join('\n')
    );
  }
  const s = mieterhoehungSchreiben(data, satz.vorlage);
  const brief = beginneBrief(mittel.neuesPdf(), mittel.bilder, {
    anschrift: erhoehungsAnrede(data.anrede, data.mieter ?? [{ vorname: '', nachname: data.mieterNachname }]).anschrift,
    name: data.mieterName,
    zeilen: data.anschriftZeilen?.length ? data.anschriftZeilen : [data.mieterAdresse, data.mieterPlzOrt],
    datum: data.datum,
    betreff: s.betreff,
    unterzeichner: data.unterzeichner,
  });
  const w = mieterhoehungKontext(data).werte as Record<string, string>;
  setzeBrieftext(brief, s, {
    mietvergleich: (b, titel) =>
      b.tabelle(['', 'Aktuell', 'Neu', 'Differenz'], [
        { zellen: ['Kaltmiete', w.kaltmiete_alt, w.kaltmiete_neu, w.kaltmiete_differenz] },
        { zellen: ['Betriebskosten', w.betriebskosten_alt, w.betriebskosten_neu, w.betriebskosten_differenz] },
        { zellen: ['Gesamtmiete', w.gesamtmiete_alt, w.gesamtmiete_neu, w.gesamtmiete_differenz], fett: true },
        { zellen: ['Erhöhung der Kaltmiete', '', '', w.erhoehung_prozent], fett: true },
      ], { einleitung: titel }),
    begruendung: (b, titel) => {
      blockTitel(b, titel);
      b.freitext(data.begruendungText);
    },
  });
  return brief.fertig();
}

/** Anschriftzeile und Briefanrede (gemeinsam mit dem Kündigungsschreiben). */
export const erhoehungsAnrede = anredeFuerSchreiben;
