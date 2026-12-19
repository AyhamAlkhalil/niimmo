// Seit 06.12.2026 in _shared (vorher src/utils/kuendigungPdfGenerator.ts): Der MCP-Server erzeugt dasselbe Schreiben unter Deno. jsPDF und
// die Bilder kommen als BriefMittel von außen; die App reicht sie in src/utils/kuendigungPdfGenerator.ts herein. Ohne Bibliotheksimporte.
import { beginneBrief, type BriefMittel, type Unterzeichner } from './briefbogen.ts';
import type { Mietart } from './kuendigungsfristen.ts';
import { anredeFuerSchreiben, anschriftZeile, type BestaetigungsDaten } from './kuendigungsbestaetigung.ts';
import {
  BESTAETIGUNG_KATALOG,
  bestaetigungKontext,
  KUENDIGUNG_KATALOG,
  kuendigungKontext,
  type KuendigungKontextDaten,
} from './kuendigungVorlage.ts';
import {
  blockTitel,
  type GerendertesSchreiben,
  rendereVorlage,
  type SchreibenSatz,
  type Schreibvorlage,
  setzeBrieftext,
  standardtext,
} from './schreibvorlage.ts';

export type KuendigungsTyp = 'ordentlich' | 'ausserordentlich_fristlos' | 'ausserordentlich_mit_frist';

export interface KuendigungPdfData {
  // Empfaenger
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
  /** Für {{mietobjekt}} der Vorlage (19.12.2026); ohne Angabe Wohnung */
  vertragsart?: string | null;
  einheitentyp?: string | null;

  // Kuendigung
  kuendigungsdatum: string;
  /** Stichwort aus der Auswahl, z. B. „Eigenbedarf“ */
  kuendigungsgrund: string;
  /**
   * Die konkreten Gründe als Text. Bei Wohnraum Pflicht (§ 573 Abs. 3, § 569 Abs. 4 BGB): Bis zum 30.11.2026 stand
   * im Schreiben nur das Stichwort, und der Vertrag wurde trotzdem gekündigt (Abnahmeprüfung 30.11.2026, Befund 1.8).
   */
  begruendung?: string;
  /** Für die Fundstelle im Begründungsabsatz; ohne Angabe Wohnraum */
  mietart?: Mietart;
  kuendigungstyp: KuendigungsTyp;
  datum: string;

  // Fristen
  auszugsdatum: string;

  // Freitext
  freitext?: string;

  // Bemerkungen
  bemerkungen?: string;

  /** Rückfragenblock und Unterschrift; im Dialog vorbelegt mit dem Angemeldeten (31.10.2026) */
  unterzeichner: Unterzeichner;
}

/** Die Bestätigung trägt dieselbe Person wie Rückfragenblock und Unterschrift. */
export type KuendigungsbestaetigungPdfData = BestaetigungsDaten & { unterzeichner: Unterzeichner };

/** Die Kündigung nach der Vorlage, mit Platzhaltern gefüllt (auch für die Vorschau im Chat) */
export function kuendigungSchreiben(data: KuendigungKontextDaten, vorlage: Schreibvorlage): GerendertesSchreiben {
  return rendereVorlage(vorlage, kuendigungKontext(data), KUENDIGUNG_KATALOG);
}

/** Layout nach der Briefvorlage des Kunden wie die Mahnung (31.10.2026), Wortlaut nach der Schreibvorlage (seit 19.12.2026). */
export function kuendigungSetzen(data: KuendigungPdfData, mittel: BriefMittel, satz: SchreibenSatz): Blob {
  const s = kuendigungSchreiben(data, satz.vorlage);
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
    // Auch mit eigenem Brieftext stehen die Gründe im Schreiben (§ 573 Abs. 3 BGB) — sie kommen aus ihrem eigenen Feld
    begruendung: (b, titel) => {
      blockTitel(b, titel);
      b.freitext((data.begruendung ?? '').trim());
    },
    bemerkungen: (b, titel) => b.freitext([titel, (data.bemerkungen ?? '').trim()].filter(Boolean).join(' ')),
  });
  return brief.fertig();
}

/** Die Bestätigung nach der Vorlage, mit Platzhaltern gefüllt (auch für die Vorschau im Chat) */
export function bestaetigungSchreiben(data: BestaetigungsDaten, vorlage: Schreibvorlage): GerendertesSchreiben {
  return rendereVorlage(vorlage, bestaetigungKontext(data), BESTAETIGUNG_KATALOG);
}

/** Bestätigung einer Kündigung durch den Mieter; Layout wie das Kündigungsschreiben, Wortlaut nach der Schreibvorlage. */
export function kuendigungsbestaetigungSetzen(data: KuendigungsbestaetigungPdfData, mittel: BriefMittel, satz: SchreibenSatz): Blob {
  const s = bestaetigungSchreiben(data, satz.vorlage);
  const [jahr, monat, tag] = data.datum.slice(0, 10).split('-');
  const brief = beginneBrief(mittel.neuesPdf(), mittel.bilder, {
    // Jede Person mit ihrer Anrede auf einer eigenen Zeile
    name: data.mieter.map(anschriftZeile),
    zeilen: data.anschriftZeilen?.length ? data.anschriftZeilen : [data.strasse, data.plzOrt],
    datum: `${tag}.${monat}.${jahr}`,
    betreff: s.betreff,
    unterzeichner: data.unterzeichner,
  });
  setzeBrieftext(brief, s, {
    freitext: (b, titel) => {
      blockTitel(b, titel);
      for (const absatz of freitextAbsaetze(data.freitext)) b.absatz(absatz);
    },
    bemerkungen: (b, titel) => b.absatz([titel, (data.bemerkungen ?? '').trim()].filter(Boolean).join(' ')),
  });
  return brief.fertig();
}

/** Absätze eines eigenen Textes: durch Leerzeilen getrennt, einzelne Umbrüche werden Leerzeichen */
function freitextAbsaetze(text: string | undefined): string[] {
  return (text ?? '')
    .split(/\n\s*\n/)
    .map((a) => a.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);
}

/** Vorbelegung von „Text anpassen“ im Dialog der Bestätigung, Absätze durch Leerzeilen getrennt */
export function bestaetigungStandardtext(data: BestaetigungsDaten, vorlage: Schreibvorlage): string {
  return standardtext(vorlage, bestaetigungKontext({ ...data, freitext: undefined, bemerkungen: undefined }), BESTAETIGUNG_KATALOG, {}).join('\n\n');
}
