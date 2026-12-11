// Kündigung durch den Vermieter — Prüfung und Vertragsfelder (11.12.2026 aus TerminationDialog.tsx und
// utils/contractUtils.ts hierher gezogen): Der MCP-Server spricht dieselbe Kündigung aus wie der Dialog und sperrt nach
// denselben Regeln. Ohne Bibliotheksimporte, damit Vitest und Deno die Datei laden.
import { raeumungVorKuendigung } from './kuendigungsbestaetigung.ts';
import {
  datumText,
  fruehestesVertragsende,
  istIsoTag,
  pruefeVertragsende,
  type EndePruefung,
  type FristErgebnis,
  type FristKuendigungsart,
  type Mietart,
} from './kuendigungsfristen.ts';

export type VermieterKuendigungsTyp = 'ordentlich' | 'ausserordentlich_fristlos' | 'ausserordentlich_mit_frist';

export const VERMIETER_KUENDIGUNGSTYPEN: VermieterKuendigungsTyp[] = ['ordentlich', 'ausserordentlich_mit_frist', 'ausserordentlich_fristlos'];

/** Stichworte der Auswahl im Dialog; „Sonstiges“ nennt der Brief nicht (kuendigungsgruendeEinleitung) */
export const KUENDIGUNGSGRUENDE = ['Zahlungsverzug', 'Eigenbedarf', 'Vertragsverletzung', 'Wirtschaftliche Verwertung', 'Sonstiges'] as const;

/** Mindestlänge der ausgeführten Gründe: ein Satz, nicht nur ein Stichwort (§ 573 Abs. 3 BGB) */
export const MIN_BEGRUENDUNG = 30;

/** Was die Kündigungsfrist vom Vertrag braucht (kuendigungsfristen.ts) */
export interface FristVertrag {
  mietart: Mietart;
  ueberlassenAm: string | null;
  verzichtBis: string | null;
}

/**
 * Vertragsende einer Kuendigung durch den Vermieter (TerminationDialog). Bei der fristlosen Kuendigung
 * endet das Mietverhaeltnis mit der Raeumungsfrist, nicht am Kuendigungstag: Bis zum 27.10.2026 bekamen
 * beide Felder den Kuendigungstag, der Nachtlauf beendete den Vertrag am Folgetag, und die
 * Nutzungsentschaedigung bis zur Raeumung (§ 546a BGB) fiel aus der Sollstellung -- wie bei Mahnstufe 3
 * (fristloseKuendigungFelder). Ordentlich und mit Frist: das Datum, zu dem gekuendigt wird.
 */
export const vertragsendeDerKuendigung = (
  typ: string | null | undefined,
  kuendigungsdatum: string,
  raeumungBis?: string | null
): string =>
  typ === 'ausserordentlich_fristlos' && raeumungBis && raeumungBis.slice(0, 10) > kuendigungsdatum.slice(0, 10)
    ? raeumungBis.slice(0, 10)
    : kuendigungsdatum;

/**
 * Felder am Vertrag nach dem Aussprechen. Fristlos (30.11.2026, wie send-mahnung seit Abnahmeprüfung 1.5): nur Status
 * und Räumungsfrist. ende_datum und kuendigungsdatum bleiben, bis die Rückgabe als Vertragsende eingetragen ist — bis
 * dahin schuldet der Mieter Nutzungsentschädigung in Höhe der Miete (§ 546a BGB), und die Sollstellung läuft weiter.
 * Mit Frist: ende_datum ist die führende Quelle des Vertragsendes (getVertragsende), kuendigungsdatum zieht mit.
 */
export function vertragsfelderDerKuendigung(
  typ: VermieterKuendigungsTyp,
  vertragsende: string,
  jetzt: Date = new Date(),
): { status: 'gekuendigt'; raeumungsfrist_bis?: string; kuendigungsdatum?: string; ende_datum?: string; aktualisiert_am: string } {
  return typ === 'ausserordentlich_fristlos'
    ? { status: 'gekuendigt', raeumungsfrist_bis: vertragsende, aktualisiert_am: jetzt.toISOString() }
    : { status: 'gekuendigt', kuendigungsdatum: vertragsende, ende_datum: vertragsende, aktualisiert_am: jetzt.toISOString() };
}

export interface VermieterKuendigungEingabe {
  typ: VermieterKuendigungsTyp;
  /** Stichwort aus KUENDIGUNGSGRUENDE */
  grund: string;
  begruendung: string;
  /** Tag, zu dem gekündigt wird (JJJJ-MM-TT); fristlos der Tag der Kündigung */
  kuendigungsdatum: string;
  /** Räumung bis (fristlos) bzw. Rückgabe; leer = Kündigungsdatum */
  auszugsdatum: string;
  /** Voraussichtlicher Zugang beim Mieter — ab ihm läuft die Frist */
  zugang: string;
  /** Nur Nicht-Wohnraum: Der Vertrag sieht eine andere Frist vor (§ 580a BGB ist abdingbar), ausdrücklich bestätigt */
  abweichendeFrist: boolean;
}

export interface VermieterKuendigungPruefung {
  /** Erste Sperre in der Reihenfolge des Dialogs; null = es darf gekündigt werden */
  sperre: string | null;
  /** Frühestes Ende ab dem Zugang (nur mit Frist) */
  frist: FristErgebnis | null;
  pruefung: EndePruefung | null;
}

/** Fristart der Kündigung durch uns */
export function fristArtDerVermieterkuendigung(typ: VermieterKuendigungsTyp): FristKuendigungsart {
  return typ === 'ausserordentlich_mit_frist' ? 'ausserordentlich_mit_frist' : 'ordentlich';
}

/**
 * Die Sperre der Fristen und Gründe — im Dialog `manuellSperre` (Abnahmeprüfung 30.11.2026, Befunde 1.2 und 1.8):
 * Vertragsdaten, Gründe bei Wohnraum, Zugang, gesetzliche Frist samt Kündigungsverzicht. Datum, Räumungsfrist und
 * Zahlungsverzug prüft vermieterKuendigungPruefen davor; der Dialog zeigt sie an ihren Feldern.
 */
export function vermieterFristSperre(
  e: VermieterKuendigungEingabe,
  vertrag: FristVertrag | null,
  heute: string,
): VermieterKuendigungPruefung {
  const mitFrist = e.typ !== 'ausserordentlich_fristlos';
  const art = fristArtDerVermieterkuendigung(e.typ);
  // Kündigung durch uns: frühestes Ende ab dem voraussichtlichen Zugang, beim Wohnraum verlängert nach Überlassungsdauer
  const fristEingabe = vertrag
    ? { mietart: vertrag.mietart, kuendigender: 'vermieter' as const, zugang: e.zugang, art, ueberlassenAm: vertrag.ueberlassenAm, verzichtBis: vertrag.verzichtBis }
    : null;
  const frist = fristEingabe && mitFrist && istIsoTag(e.zugang) && e.zugang >= heute ? fruehestesVertragsende(fristEingabe) : null;
  const pruefung = frist && fristEingabe && istIsoTag(e.kuendigungsdatum) ? pruefeVertragsende(e.kuendigungsdatum, fristEingabe) : null;
  const ergebnis = (sperre: string | null): VermieterKuendigungPruefung => ({ sperre, frist, pruefung });

  if (!vertrag) {
    return ergebnis('Die Vertragsdaten sind nicht geladen — Kündigungsfrist und Mietart lassen sich nicht prüfen. Bitte den Dialog neu öffnen.');
  }
  // Bei Wohnraum müssen die Gründe im Schreiben stehen (§ 573 Abs. 3 BGB; fristlos § 569 Abs. 4 BGB), sonst ist die
  // Kündigung unwirksam. Bis zum 30.11.2026 genügte ein Stichwort oder gar nichts, und der Vertrag wurde gekündigt.
  if (vertrag.mietart === 'wohnraum' && (!e.grund || e.begruendung.trim().length < MIN_BEGRUENDUNG)) {
    return ergebnis(
      'Bei Wohnraum müssen die Gründe im Schreiben stehen (§ 573 Abs. 3 BGB, fristlos § 569 Abs. 4 BGB). Bitte den Grund ' +
        'wählen und konkret ausführen — welche Tatsachen, wer, seit wann. Ohne ausgeführte Gründe ist die Kündigung unwirksam.',
    );
  }
  if (mitFrist && !istIsoTag(e.zugang)) {
    return ergebnis('Bitte angeben, wann das Schreiben dem Mieter voraussichtlich zugeht — davon hängt die Kündigungsfrist ab.');
  }
  if (mitFrist && e.zugang < heute) return ergebnis('Der Zugang beim Mieter liegt vor dem heutigen Tag — das Schreiben entsteht erst jetzt.');
  // Bei Gewerbe, Garage, Stellplatz ist § 580a BGB abdingbar: keine harte Sperre, sondern ausdrücklich bestätigte
  // abweichende Frist (Review 30.11.2026). Beim Wohnraum gilt § 573c zwingend zugunsten des Mieters.
  const abweichbar = vertrag.mietart !== 'wohnraum';
  if ((pruefung?.gesperrt || pruefung?.vorzeitig) && abweichbar && e.abweichendeFrist) return ergebnis(null);
  if (pruefung?.gesperrt) return ergebnis(pruefung.meldung);
  if (pruefung?.vorzeitig) {
    return ergebnis(`${pruefung.meldung} Bitte als Kündigungsdatum frühestens den ${datumText(pruefung.wirksamesEnde)} wählen.`);
  }
  return ergebnis(null);
}

/** Fristlos wegen Zahlungsverzug nur über die Mahnung (Stufe 3) — im Dialog `zahlungsverzugFristlos` */
export const ZAHLUNGSVERZUG_NUR_MAHNUNG =
  'Fristlos wegen Zahlungsverzug nur über die Mahnung (Stufe 3): Dort stehen Rückstand und offene Monate im Schreiben ' +
  '(§ 569 Abs. 4 BGB), und die Schwelle des § 543 Abs. 2 Nr. 3 BGB wird geprüft.';

/**
 * Alle Sperren der Kündigung durch uns, in der Reihenfolge des Dialogs (handleManualTermination und der Knopf
 * „Kündigung aussprechen“): Datum, Räumungsfrist, Zahlungsverzug fristlos, dann vermieterFristSperre.
 */
export function vermieterKuendigungPruefen(
  e: VermieterKuendigungEingabe,
  vertrag: FristVertrag | null,
  heute: string,
): VermieterKuendigungPruefung {
  const fristTeil = vermieterFristSperre(e, vertrag, heute);
  const vorab = !e.kuendigungsdatum
    ? 'Bitte Kündigungsdatum angeben.'
    : !istIsoTag(e.kuendigungsdatum)
      ? 'Das Kündigungsdatum ist kein gültiges Datum.'
      : e.auszugsdatum && !istIsoTag(e.auszugsdatum)
        ? 'Das Räumungs- bzw. Auszugsdatum ist kein gültiges Datum.'
        : raeumungVorKuendigung(e.typ, e.kuendigungsdatum, e.auszugsdatum)
          // Prüfung 29.10.2026: Bis dahin ließ sich ein Schreiben ohne Betrag und ohne Prüfung erzeugen
          ?? (e.typ === 'ausserordentlich_fristlos' && e.grund === 'Zahlungsverzug' ? ZAHLUNGSVERZUG_NUR_MAHNUNG : null);
  return vorab ? { ...fristTeil, sperre: vorab } : fristTeil;
}
