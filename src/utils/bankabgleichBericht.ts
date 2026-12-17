/**
 * Prüfmodus des Bankimports (17.12.2026): historische Bankdateien gegen den Bestand abgleichen, ohne zu schreiben.
 *
 * Anlass: Beim erneuten Import älterer Kontoauszüge galten am 14.12.2026 hunderte Buchungen als neu. Ob sie damals
 * fehlten oder nur anders geschrieben im Bestand standen, ließ sich nicht sehen. Der Prüfmodus beantwortet das je
 * Datei: fehlt, vorhanden, in anderer Schreibweise vorhanden, nicht eindeutig, möglicherweise doppelt im Bestand.
 *
 * Der Abgleich selbst ist derselbe wie beim Import (`_shared/bankabgleich.ts`, `gleicheAb`) — App-Dialog und
 * Skript (`scripts/bankabgleich-pruefen.ts`) rufen beide diese Funktionen.
 */
import {
  bestandsZeitraum,
  gleicheAb,
  type AbgleichBuchung,
  type AufteilungsBuchung,
  type BestandsBuchung,
} from "../../supabase/functions/_shared/bankabgleich.ts";

export type BerichtArt =
  | "fehlt"
  | "vorhanden"
  | "vorhanden_abweichend"
  | "nicht_eindeutig"
  | "moeglicherweise_doppelt"
  | "nur_im_bestand";

export const BERICHT_ARTEN: ReadonlyArray<{ art: BerichtArt; label: string; erklaerung: string }> = [
  { art: "fehlt", label: "Fehlt im Bestand", erklaerung: "In der Datei, im Bestand keine Buchung mit diesem Betrag in Frage." },
  { art: "nicht_eindeutig", label: "Nicht eindeutig", erklaerung: "Gleicher Betrag, aber anderer Tag, andere Schreibweise oder mehrere Kandidaten — von Hand prüfen." },
  { art: "moeglicherweise_doppelt", label: "Möglicherweise doppelt", erklaerung: "Im Bestand steht eine zweite gleichartige Buchung am selben Tag, der keine Dateizeile gegenübersteht." },
  { art: "vorhanden_abweichend", label: "Vorhanden, anders geschrieben", erklaerung: "Im Bestand, mit anderem Text oder anderer IBAN (z. B. ältere Exporte)." },
  { art: "vorhanden", label: "Vorhanden", erklaerung: "Im Bestand wie in der Datei." },
  { art: "nur_im_bestand", label: "Nur im Bestand", erklaerung: "Im Zeitraum der Datei gebucht, aber nicht in ihr — oft ein anderes Konto oder eine andere Datei." },
];

/** Bestandsbuchung mit den Feldern, die der Bericht zur Einordnung zeigt. */
export interface BerichtBestand extends BestandsBuchung {
  kategorie?: string | null;
  mietvertrag_id?: string | null;
  immobilie_id?: string | null;
  import_datum?: string | null;
  csv_upload_id?: string | null;
}

export interface PruefDatei {
  name: string;
  zeilen: AbgleichBuchung[];
  /** Datenzeile je Eintrag von `zeilen` (kontoauszugLesen.zeilenNummern); fehlt sie, zählt die Position ab 1. */
  zeilenNummern?: ReadonlyArray<number>;
  /** Nicht lesbare Zeilen (kontoauszugLesen) — sie fehlen sonst unbemerkt im Bericht. */
  nichtLesbar?: ReadonlyArray<{ zeile: number; grund: string }>;
}

export interface BerichtZeile {
  datei: string;
  /** Zeile in der Datei (1 = erste Buchung nach dem Kopf); leer bei „nur im Bestand“. */
  zeile: number | null;
  art: BerichtArt | "nicht_lesbar";
  buchungsdatum: string;
  betrag: number | null;
  empfaengername: string;
  verwendungszweck: string;
  iban: string;
  grund: string;
  /** Gegenüberstehende Bestandsbuchung bzw. Kandidaten (bei „nicht eindeutig“). */
  bestand_ids: string[];
  bestand_kategorie: string;
  bestand_bezug: "vertrag" | "objekt" | "";
  randtag: boolean;
}

export interface DateiBericht {
  datei: string;
  zeitraum: { von: string; bis: string } | null;
  zeilen_datei: number;
  zaehler: Record<BerichtArt | "nicht_lesbar", number>;
}

export interface PruefBericht {
  dateien: DateiBericht[];
  zeilen: BerichtZeile[];
  gesamt: Record<BerichtArt | "nicht_lesbar", number>;
}

function leererZaehler(): Record<BerichtArt | "nicht_lesbar", number> {
  return { fehlt: 0, vorhanden: 0, vorhanden_abweichend: 0, nicht_eindeutig: 0, moeglicherweise_doppelt: 0, nur_im_bestand: 0, nicht_lesbar: 0 };
}

/** Zeitraum, für den der Bestand geladen werden muss: alle Dateien samt Toleranz. */
export function pruefZeitraum(dateien: ReadonlyArray<PruefDatei>, toleranzTage = 5): { von: string; bis: string } | null {
  return bestandsZeitraum(dateien.flatMap((d) => d.zeilen), toleranzTage);
}

function bezugVon(b: BerichtBestand | undefined): BerichtZeile["bestand_bezug"] {
  if (!b) return "";
  if (b.mietvertrag_id) return "vertrag";
  if (b.immobilie_id) return "objekt";
  return "";
}

/**
 * Gleicht jede Datei für sich gegen den Bestand ab (wie ein Import, aber ohne zu schreiben).
 *
 * Bestandsbuchungen ohne Gegenüber werden über alle Dateien zusammengeführt: Was eine andere Datei abdeckt
 * (anderes Konto, überlappender Zeitraum), ist nicht „nur im Bestand“; jede Buchung erscheint höchstens einmal.
 */
export function pruefeDateien(
  dateien: ReadonlyArray<PruefDatei>,
  bestand: ReadonlyArray<BerichtBestand>,
  aufteilungen: ReadonlyArray<AufteilungsBuchung> | null,
  optionen: { toleranzTage?: number } = {}
): PruefBericht {
  const bestandNachId = new Map(bestand.map((b) => [b.id, b]));
  const zeilen: BerichtZeile[] = [];
  const dateiBerichte: DateiBericht[] = [];
  const gedeckt = new Set<string>();
  // Je Datei die Position, nicht der Name: Zwei Exporte zweier Konten heißen oft gleich (Review 17.12.2026)
  const befunde = new Map<string, { dateiIndex: number; art: "doppelt" | "nur_im_bestand"; randtag: boolean }>();

  for (const [dateiIndex, datei] of dateien.entries()) {
    const ergebnis = gleicheAb(datei.zeilen, bestand, aufteilungen ?? [], { toleranzTage: optionen.toleranzTage });
    const zaehler = leererZaehler();

    for (const z of ergebnis.zeilen) {
      const roh = datei.zeilen[z.index];
      const art: BerichtArt =
        z.status === "neu" ? "fehlt" : z.status === "unsicher" ? "nicht_eindeutig" : z.status;
      const ids = z.bestandId ? [z.bestandId] : z.kandidaten;
      for (const id of ids) gedeckt.add(id);
      const erster = ids[0] ? bestandNachId.get(ids[0]) : undefined;
      zaehler[art]++;
      zeilen.push({
        datei: datei.name,
        zeile: datei.zeilenNummern?.[z.index] ?? z.index + 1,
        art,
        buchungsdatum: roh.buchungsdatum,
        betrag: Number(roh.betrag),
        empfaengername: roh.empfaengername ?? "",
        verwendungszweck: roh.verwendungszweck ?? "",
        iban: roh.iban ?? "",
        grund: z.grund,
        bestand_ids: ids,
        bestand_kategorie: erster?.kategorie ?? "",
        bestand_bezug: bezugVon(erster),
        randtag: false,
      });
    }

    for (const b of ergebnis.bestand) {
      const bisher = befunde.get(b.id);
      // „doppelt“ wiegt schwerer als „nur im Bestand“
      if (!bisher || (bisher.art === "nur_im_bestand" && b.art === "doppelt")) {
        befunde.set(b.id, { dateiIndex, art: b.art, randtag: b.randtag });
      }
    }

    for (const n of datei.nichtLesbar ?? []) {
      zaehler.nicht_lesbar++;
      zeilen.push({
        datei: datei.name,
        zeile: n.zeile,
        art: "nicht_lesbar",
        buchungsdatum: "",
        betrag: null,
        empfaengername: "",
        verwendungszweck: "",
        iban: "",
        grund: n.grund,
        bestand_ids: [],
        bestand_kategorie: "",
        bestand_bezug: "",
        randtag: false,
      });
    }

    dateiBerichte.push({
      datei: datei.name,
      zeitraum: ergebnis.zeitraum,
      zeilen_datei: datei.zeilen.length + (datei.nichtLesbar?.length ?? 0),
      zaehler,
    });
  }

  // Bestandsbefunde, die keine andere Datei abdeckt, der Datei zurechnen, die sie gefunden hat
  for (const [id, befund] of befunde) {
    if (gedeckt.has(id)) continue;
    const b = bestandNachId.get(id);
    if (!b) continue;
    const art: BerichtArt = befund.art === "doppelt" ? "moeglicherweise_doppelt" : "nur_im_bestand";
    const dateiBericht = dateiBerichte[befund.dateiIndex];
    dateiBericht.zaehler[art]++;
    zeilen.push({
      datei: dateiBericht.datei,
      zeile: null,
      art,
      buchungsdatum: b.buchungsdatum,
      betrag: Number(b.betrag),
      empfaengername: b.empfaengername ?? "",
      verwendungszweck: b.verwendungszweck ?? "",
      iban: b.iban ?? "",
      grund:
        art === "moeglicherweise_doppelt"
          ? "Gleichartige Buchung am selben Tag schon einer Dateizeile zugeordnet"
          : "Im Zeitraum der Datei gebucht, in keiner geprüften Datei" + (befund.randtag ? " (Randtag der Datei)" : ""),
      bestand_ids: [id],
      bestand_kategorie: b.kategorie ?? "",
      bestand_bezug: bezugVon(b),
      randtag: befund.randtag,
    });
  }

  const gesamt = leererZaehler();
  for (const d of dateiBerichte) for (const k of Object.keys(gesamt) as Array<keyof typeof gesamt>) gesamt[k] += d.zaehler[k];
  return { dateien: dateiBerichte, zeilen, gesamt };
}

const ART_LABEL: Record<BerichtArt | "nicht_lesbar", string> = {
  ...(Object.fromEntries(BERICHT_ARTEN.map((a) => [a.art, a.label])) as Record<BerichtArt, string>),
  nicht_lesbar: "Nicht lesbar",
};

export function berichtArtLabel(art: BerichtArt | "nicht_lesbar"): string {
  return ART_LABEL[art];
}

function csvFeld(wert: string): string {
  // Formel-Einschleusung in Excel verhindern (=, +, -, @ am Anfang) und Trenner/Anführungszeichen schützen
  const sicher = /^[=+\-@\t\r]/.test(wert) && !/^-?\d+(,\d+)?$/.test(wert) ? `'${wert}` : wert;
  return /[;"\n\r]/.test(sicher) ? `"${sicher.replace(/"/g, '""')}"` : sicher;
}

/** Differenzbericht als CSV (Semikolon, Dezimalkomma, BOM) — öffnet in Excel ohne Umwandlung. */
export function berichtCsv(zeilen: ReadonlyArray<BerichtZeile>): string {
  const kopf = ["Datei", "Zeile", "Ergebnis", "Buchungstag", "Betrag", "Empfänger/Zahler", "Verwendungszweck", "IBAN", "Grund", "Bestand-ID", "Kategorie im Bestand", "Bezug im Bestand"];
  const reihen = zeilen.map((z) =>
    [
      z.datei,
      z.zeile == null ? "" : String(z.zeile),
      berichtArtLabel(z.art),
      z.buchungsdatum,
      z.betrag == null || Number.isNaN(z.betrag) ? "" : z.betrag.toFixed(2).replace(".", ","),
      z.empfaengername,
      z.verwendungszweck,
      z.iban,
      z.grund,
      z.bestand_ids.join(" "),
      z.bestand_kategorie,
      z.bestand_bezug,
    ]
      .map(csvFeld)
      .join(";")
  );
  return "\uFEFF" + [kopf.map(csvFeld).join(";"), ...reihen].join("\r\n") + "\r\n";
}
