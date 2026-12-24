/**
 * Zähler, Ablesungen und Verbrauch — eine Fassung für App und MCP-Server (seit 23.12.2026, Migration 20261223180000).
 *
 * Ein Zähler ist ein Gerät mit eigener ID (Tabelle `zaehler`), seine Nummer nur eine Eigenschaft. Eine Ablesung gehört
 * immer zu einem Zähler. Daraus folgen die Regeln hier:
 * - Verbrauch gibt es nur zwischen zwei Ständen desselben Zählers. Über einen Zählerwechsel hinweg zählt die Summe je
 *   Zähler, und zwar nur, wenn Ausbau- und Einbaustand vorliegen. Fehlt etwas, ist der Verbrauch unbekannt (`null` mit
 *   Grund), nie geschätzt und nie 0.
 * - Einzugs- und Auszugsstand eines Vertrags sind Ablesungen mit Vertrag und Anlass. Ein späterer Stand ersetzt sie nie.
 *
 * Datumsarten (Kundenfall Einzug: Mietbeginn 15.03., Übergabe 17.04., Vertrag 18.04.): `datum` einer Ablesung ist der
 * Tag, an dem abgelesen wurde. Mietbeginn (`mietvertrag.start_datum`), Vertragsdatum und Erfassungstag (`erstellt_am`)
 * sind andere Tage und dürfen nie als Ablesedatum einspringen.
 */

export type ZaehlerStatus = "eingebaut" | "ausgebaut";
export type AblesungAnlass = "einzug" | "auszug" | "ausbau" | "einbau";

export interface Zaehler {
  id: string;
  einheit_id: string | null;
  immobilie_id: string | null;
  zaehler_typ: string;
  nummer: string | null;
  status: ZaehlerStatus;
  /** yyyy-MM-dd; null = nicht bekannt */
  eingebaut_am: string | null;
  ausgebaut_am: string | null;
}

export interface Zaehlerablesung {
  id: string;
  zaehler_id: string;
  zaehler_typ: string;
  stand: number | string | null;
  /** yyyy-MM-dd */
  datum: string;
  quelle: string | null;
  mietvertrag_id: string | null;
  erstellt_am?: string | null;
  protokoll_pfad?: string | null;
}

/**
 * Leerzeichen (auch geschützte und unsichtbare) und Groß-/Kleinschreibung zählen beim Vergleichen nicht. Führende
 * Nullen, Bindestriche und Punkte zählen: Sie können verschiedene Zähler unterscheiden. Dieselbe Regel in SQL:
 * `zaehlernummer_norm` — ein Test vergleicht beide.
 */
export function normalisiereZaehlernummer(nummer: string | null | undefined): string | null {
  const text = (nummer ?? "").replace(/[\s\u00A0\u2007\u202F\u200B-\u200D\u2060\uFEFF]+/g, "");
  return text.replace(/[a-zäöü]/g, (b) => b.toUpperCase()) || null;
}

export const gleicheZaehlernummer = (a: string | null | undefined, b: string | null | undefined): boolean =>
  normalisiereZaehlernummer(a) !== null && normalisiereZaehlernummer(a) === normalisiereZaehlernummer(b);

/** Sucht in Zählernummern so, wie sie verglichen werden: „3147 7484“ findet „07DWZ0331477484“. */
export const zaehlernummerEnthaelt = (nummer: string | null | undefined, suche: string): boolean => {
  const teil = normalisiereZaehlernummer(suche);
  return teil !== null && (normalisiereZaehlernummer(nummer) ?? "").includes(teil);
};

const ziffernEnde = (nummer: string | null | undefined): string => (nummer ?? "").replace(/\D/g, "").slice(-8);

export type NummernDeutung =
  /** nichts eingegeben oder unverändert */
  | { art: "gleich" }
  /** derselbe Zähler, nur anders geschrieben */
  | { art: "schreibweise" }
  /** Nummer eines anderen, hier schon erfassten Zählers */
  | { art: "bekannt"; zaehler: Zaehler }
  /** neu; `aehnlich`, wenn die letzten acht Ziffern gleich sind (dann eher eine Berichtigung als ein Wechsel) */
  | { art: "neu"; aehnlich: boolean };

/** Was eine eingegebene Nummer an einem Platz bedeuten kann. Entscheiden muss bei `neu` der Mensch. */
export function deuteZaehlernummer(eingabe: string | null | undefined, eingebaut: Zaehler | null, amPlatz: readonly Zaehler[]): NummernDeutung {
  const text = (eingabe ?? "").trim();
  if (!text || text === (eingebaut?.nummer ?? "")) return { art: "gleich" };
  if (gleicheZaehlernummer(text, eingebaut?.nummer)) return { art: "schreibweise" };
  const anderer = amPlatz.find((z) => z.id !== eingebaut?.id && gleicheZaehlernummer(text, z.nummer));
  if (anderer) return { art: "bekannt", zaehler: anderer };
  const ende = ziffernEnde(text);
  return { art: "neu", aehnlich: ende.length >= 6 && ende === ziffernEnde(eingebaut?.nummer) };
}

/** Anlass aus der gespeicherten Quelle, wie `zaehlerablesung_anlass` in der Datenbank */
export function ablesungAnlass(quelle: string | null | undefined): AblesungAnlass | null {
  switch ((quelle ?? "").toLowerCase()) {
    case "einzug":
    case "übergabe (einzug)":
      return "einzug";
    case "auszug":
    case "übergabe (auszug)":
      return "auszug";
    case "zählerwechsel (ausbau)":
      return "ausbau";
    case "zählerwechsel (einbau)":
      return "einbau";
    default:
      return null;
  }
}

/** Woher eine Ablesung stammt, für die Anzeige */
export function ablesungHerkunft(quelle: string | null | undefined): string {
  switch ((quelle ?? "").toLowerCase()) {
    case "übergabe (einzug)":
      return "Übergabeprotokoll Einzug";
    case "übergabe (auszug)":
      return "Übergabeprotokoll Auszug";
    case "einzug":
      return "Einzugsstand";
    case "auszug":
      return "Auszugsstand";
    case "zählerwechsel (ausbau)":
      return "Ausbaustand";
    case "zählerwechsel (einbau)":
      return "Einbaustand";
    case "manuell":
    case "":
      return "Ablesung";
    default:
      return quelle ?? "";
  }
}

const zahl = (stand: number | string | null | undefined): number | null => {
  if (stand === null || stand === undefined || stand === "") return null;
  const n = Number(stand);
  return Number.isFinite(n) ? n : null;
};
/** Zähler zeigen höchstens drei Nachkommastellen; ohne Runden zeigte 12,5 − 0,05 im Rechner 12,449999… */
const gerundet = (n: number): number => Math.round((n + Number.EPSILON) * 1000) / 1000;
const tage = (von: string, bis: string): number => Math.round((Date.parse(`${bis}T00:00:00Z`) - Date.parse(`${von}T00:00:00Z`)) / 86_400_000);

/** Am Wechseltag gilt der ausdrücklich erfasste Einbau- bzw. Ausbaustand, nicht der kleinste oder größte des Tages */
const tagesrang = (a: Zaehlerablesung): number => ({ einbau: -1, ausbau: 1 } as Record<string, number>)[ablesungAnlass(a.quelle) ?? ""] ?? 0;
/** Zeitlich, am selben Tag nach Stand: Ein Zähler läuft nur vorwärts */
const zeitlich = (a: Zaehlerablesung, b: Zaehlerablesung): number =>
  a.datum.localeCompare(b.datum) || tagesrang(a) - tagesrang(b) || (zahl(a.stand) ?? 0) - (zahl(b.stand) ?? 0) || (a.erstellt_am ?? "").localeCompare(b.erstellt_am ?? "");

const mitStand = (ablesungen: readonly Zaehlerablesung[], zaehlerId: string): Zaehlerablesung[] =>
  ablesungen.filter((a) => a.zaehler_id === zaehlerId && zahl(a.stand) !== null).sort(zeitlich);

/** Zähler eines Platzes in der Reihenfolge ihres Einbaus; der eingebaute steht zuletzt */
export function zaehlerReihenfolge(amPlatz: readonly Zaehler[], ablesungen: readonly Zaehlerablesung[]): Zaehler[] {
  const beginn = (z: Zaehler) => z.eingebaut_am ?? mitStand(ablesungen, z.id)[0]?.datum ?? z.ausgebaut_am ?? "";
  // Ohne Einbautag und Ablesungen fällt der Beginn auf den Ausbautag, also auf den Einbautag des Nachfolgers. Dann gilt:
  // wer früher ausgebaut wurde, war früher da; am selben Tag der mit unbekanntem Einbau (QA 23.12.2026, vorher entschied die ID)
  return [...amPlatz].sort(
    (a, b) =>
      Number(a.status === "eingebaut") - Number(b.status === "eingebaut") ||
      beginn(a).localeCompare(beginn(b)) ||
      (a.ausgebaut_am ?? "").localeCompare(b.ausgebaut_am ?? "") ||
      Number(a.eingebaut_am !== null) - Number(b.eingebaut_am !== null) ||
      a.id.localeCompare(b.id)
  );
}

/**
 * Welche Zähler am Tag eingebaut gewesen sein können: einer (eindeutig), zwei am Wechseltag, keiner, wenn der Tag in einer
 * unbelegten Lücke liegt. Wie `zaehler_am_tag` in der Datenbank, nur mit allen Kandidaten für die Auswahl.
 */
export function zaehlerAmTag(amPlatz: readonly Zaehler[], ablesungen: readonly Zaehlerablesung[], datum: string): Zaehler[] {
  const reihe = zaehlerReihenfolge(amPlatz, ablesungen);
  if (reihe.length <= 1) return reihe;
  return reihe.filter((z, i) => {
    const eigene = mitStand(ablesungen, z.id);
    // Ohne eigene Angabe beginnt er frühestens mit dem Ausbau des Vorgängers
    const von = z.eingebaut_am ?? (i === 0 ? "" : eigene[0]?.datum ?? reihe[i - 1].ausgebaut_am ?? "");
    const bis = z.status === "eingebaut" ? "9999-12-31" : z.ausgebaut_am ?? eigene.at(-1)?.datum ?? "";
    return datum >= von && datum <= bis;
  });
}

export type VerbrauchGrund =
  /** Ein Stand ist kleiner als ein früherer desselben Zählers: Tippfehler, Rücksetzung, Überlauf oder falscher Zähler */
  | { art: "ruecklaeufig"; von: Zaehlerablesung; bis: Zaehlerablesung }
  /** Zählerwechsel ohne Ausbau- oder Einbaustand am Wechseltag */
  | { art: "wechsel_unvollstaendig"; alt: Zaehler; neu: Zaehler; letzter: Zaehlerablesung | null; erster: Zaehlerablesung | null }
  /** Ablesungen des alten Zählers nach denen des neuen: Zuordnung prüfen */
  | { art: "widerspruch"; alt: Zaehler; neu: Zaehler }
  | { art: "ende_vor_beginn" };

export interface VerbrauchAbschnitt {
  zaehler: Zaehler;
  von: Zaehlerablesung;
  bis: Zaehlerablesung;
  verbrauch: number;
}

export interface Verbrauch {
  /** null = nicht belegbar, siehe `gruende` */
  verbrauch: number | null;
  /** Belegte Teilmenge, wenn nur ein Wechsel unvollständig ist */
  mindestens: number | null;
  abschnitte: VerbrauchAbschnitt[];
  gruende: VerbrauchGrund[];
}

/**
 * Verbrauch zwischen zwei Ablesungen desselben Platzes, auch über beliebig viele Zählerwechsel. Einheiten und
 * Umrechnungen (m³ → kWh) sind nicht Sache dieser Funktion.
 */
export function verbrauchZwischen(
  start: Zaehlerablesung,
  ende: Zaehlerablesung,
  amPlatz: readonly Zaehler[],
  ablesungen: readonly Zaehlerablesung[]
): Verbrauch {
  const gruende: VerbrauchGrund[] = [];
  const abschnitte: VerbrauchAbschnitt[] = [];
  const reihe = zaehlerReihenfolge(amPlatz, ablesungen);
  const i = reihe.findIndex((z) => z.id === start.zaehler_id);
  const j = reihe.findIndex((z) => z.id === ende.zaehler_id);
  if (i < 0 || j < 0 || j < i || ende.datum < start.datum) return { verbrauch: null, mindestens: null, abschnitte, gruende: [{ art: "ende_vor_beginn" }] };

  for (let k = i; k <= j; k++) {
    const zaehler = reihe[k];
    const eigene = mitStand(ablesungen, zaehler.id);
    const von = k === i ? start : eigene[0] ?? null;
    const bis = k === j ? ende : eigene.at(-1) ?? null;

    if (k > i) {
      const alt = reihe[k - 1];
      const letzter = k - 1 === i && !mitStand(ablesungen, alt.id).length ? start : mitStand(ablesungen, alt.id).at(-1) ?? null;
      if (letzter && von && von.datum < letzter.datum) gruende.push({ art: "widerspruch", alt, neu: zaehler });
      // Ein Tag Abstand gilt als lückenlos: Der Ausbaustand wird oft am Vortag notiert
      else if (!letzter || !von || tage(letzter.datum, von.datum) > 1) gruende.push({ art: "wechsel_unvollstaendig", alt, neu: zaehler, letzter, erster: von });
    }
    if (!von || !bis) continue;

    // Alle Stände dazwischen müssen steigen; sonst ist auch die Differenz der Enden nicht belegt
    const strecke = [von, ...eigene.filter((a) => a.id !== von.id && a.id !== bis.id && a.datum > von.datum && a.datum < bis.datum), ...(bis.id === von.id ? [] : [bis])];
    for (let n = 1; n < strecke.length; n++) {
      if (zahl(strecke[n].stand)! < zahl(strecke[n - 1].stand)!) gruende.push({ art: "ruecklaeufig", von: strecke[n - 1], bis: strecke[n] });
    }
    abschnitte.push({ zaehler, von, bis, verbrauch: gerundet(zahl(bis.stand)! - zahl(von.stand)!) });
  }

  const summe = gerundet(abschnitte.reduce((s, a) => s + a.verbrauch, 0));
  if (gruende.length === 0) return { verbrauch: summe, mindestens: summe, abschnitte, gruende };
  return { verbrauch: null, mindestens: gruende.every((g) => g.art === "wechsel_unvollstaendig") ? summe : null, abschnitte, gruende };
}

/** Jüngste Ablesung eines Zählers bis zum Tag (einschließlich) */
export function juengsteAblesung(zaehlerId: string, ablesungen: readonly Zaehlerablesung[], bis: string): Zaehlerablesung | null {
  // Mehrere am selben Tag: die zuletzt erfasste, wie `zaehlerstand_aktuell_nachziehen`
  return (
    ablesungen
      .filter((a) => a.zaehler_id === zaehlerId && zahl(a.stand) !== null && a.datum <= bis)
      .sort((a, b) => b.datum.localeCompare(a.datum) || (b.erstellt_am ?? "").localeCompare(a.erstellt_am ?? "") || b.id.localeCompare(a.id))[0] ?? null
  );
}

/** Ein- oder Auszugsstand eines Vertrags und wie gut er belegt ist */
export type Vertragsstand =
  | { art: "ablesung"; stand: number; ablesung: Zaehlerablesung }
  /** Steht nur am Vertrag: Ablesetag und Zähler sind nicht bekannt (Übergaben und Vertragsanlagen bis Oktober 2026) */
  | { art: "ohne_ablesung"; stand: number }
  | { art: "fehlt" };

/**
 * Eine 0, die nur am Vertrag steht, gilt nicht als Stand: Bis zum 26.10.2026 schrieb die Vertragsbearbeitung für jedes
 * leere Feld eine 0.
 */
export function vertragsstand(
  vertragId: string,
  typ: string,
  anlass: "einzug" | "auszug",
  wertAmVertrag: number | string | null | undefined,
  ablesungen: readonly Zaehlerablesung[]
): Vertragsstand {
  const ablesung = ablesungen
    .filter((a) => a.mietvertrag_id === vertragId && a.zaehler_typ === typ && zahl(a.stand) !== null && ablesungAnlass(a.quelle) === anlass)
    .sort((a, b) => Number(!!b.protokoll_pfad) - Number(!!a.protokoll_pfad) || (b.erstellt_am ?? "").localeCompare(a.erstellt_am ?? "") || b.id.localeCompare(a.id))[0];
  if (ablesung) return { art: "ablesung", stand: zahl(ablesung.stand)!, ablesung };
  const wert = zahl(wertAmVertrag);
  return wert ? { art: "ohne_ablesung", stand: wert } : { art: "fehlt" };
}

export type VertragsverbrauchGrund =
  | VerbrauchGrund
  | { art: "einzug_fehlt" }
  | { art: "auszug_fehlt" }
  | { art: "keine_spaetere_ablesung" }
  /** Der Stand steht nur am Vertrag, und an dem Platz gab es mehrere Zähler */
  | { art: "zaehler_unbekannt"; anlass: "einzug" | "auszug" };

export interface Vertragsverbrauch {
  verbrauch: number | null;
  mindestens: number | null;
  /** Ein beteiligter Stand hat kein Ablesedatum — der Zeitraum ist nicht belegt, die Menge schon */
  ohneDatum: boolean;
  einzug: Vertragsstand;
  /** Bis zu welchem Stand gerechnet wurde */
  bis: Zaehlerablesung | null;
  /** Zahl der Zählerwechsel im Zeitraum */
  wechsel: number;
  gruende: VertragsverbrauchGrund[];
}

/**
 * Verbrauch eines Mietverhältnisses: vom Einzugsstand bis zum Auszugsstand, bei laufendem Vertrag bis zur jüngsten
 * Ablesung. `beendet` heißt: Das Mietverhältnis ist vorbei — dann endet die Rechnung am Auszugsstand und nie bei einer
 * späteren Ablesung, die schon dem Leerstand oder dem Nachmieter gehört.
 */
export function vertragsverbrauch(e: {
  vertragId: string;
  typ: string;
  beendet: boolean;
  einzugAmVertrag: number | string | null | undefined;
  auszugAmVertrag: number | string | null | undefined;
  /** alle Zähler und Ablesungen der Einheit; gefiltert wird hier */
  zaehler: readonly Zaehler[];
  ablesungen: readonly Zaehlerablesung[];
  /** yyyy-MM-dd */
  heute: string;
  /** Vertraglicher Mietbeginn: Ohne Ablesetag des Einzugs zählt eine Ablesung bis dahin nicht als späterer Stand */
  mietbeginn: string | null | undefined;
}): Vertragsverbrauch {
  const amPlatz = e.zaehler.filter((z) => z.zaehler_typ === e.typ);
  const ablesungen = e.ablesungen.filter((a) => a.zaehler_typ === e.typ);
  const einzug = vertragsstand(e.vertragId, e.typ, "einzug", e.einzugAmVertrag, ablesungen);
  const auszug = vertragsstand(e.vertragId, e.typ, "auszug", e.auszugAmVertrag, ablesungen);
  const leer = (grund: VertragsverbrauchGrund, bis: Zaehlerablesung | null = null): Vertragsverbrauch => ({
    verbrauch: null, mindestens: null, ohneDatum: false, einzug, bis, wechsel: 0, gruende: [grund],
  });

  if (einzug.art === "fehlt") return leer({ art: "einzug_fehlt" });
  const eingebaut = amPlatz.find((z) => z.status === "eingebaut") ?? null;
  const mitAuszug = auszug.art !== "fehlt";
  if (e.beendet && !mitAuszug) return leer({ art: "auszug_fehlt" });
  const bis = auszug.art === "ablesung" ? auszug.ablesung : mitAuszug ? null : eingebaut ? juengsteAblesung(eingebaut.id, ablesungen, e.heute) : null;

  const reihe = zaehlerReihenfolge(amPlatz, ablesungen);
  const stelle = (zaehlerId: string) => reihe.findIndex((z) => z.id === zaehlerId);

  if (einzug.art === "ablesung" && bis) {
    if (bis.id === einzug.ablesung.id || (!mitAuszug && (bis.datum < einzug.ablesung.datum || (bis.datum === einzug.ablesung.datum && bis.zaehler_id === einzug.ablesung.zaehler_id)))) {
      return leer({ art: "keine_spaetere_ablesung" }, bis);
    }
    const r = verbrauchZwischen(einzug.ablesung, bis, amPlatz, ablesungen);
    return { verbrauch: r.verbrauch, mindestens: r.mindestens, ohneDatum: false, einzug, bis, wechsel: Math.max(0, stelle(bis.zaehler_id) - stelle(einzug.ablesung.zaehler_id)), gruende: r.gruende };
  }

  // Nach einem Wechsel hat der eingebaute Zähler noch gar keinen Stand: belegt ist nur der Teil am Vorgänger
  if (einzug.art === "ablesung" && !mitAuszug && eingebaut && stelle(einzug.ablesung.zaehler_id) < stelle(eingebaut.id)) {
    const abgelesen = reihe
      .slice(stelle(einzug.ablesung.zaehler_id), -1)
      .map((z) => ({ zaehler: z, letzter: mitStand(ablesungen, z.id).filter((a) => a.datum <= e.heute).at(-1) ?? null }))
      .filter((x) => x.letzter !== null)
      .at(-1);
    if (abgelesen?.letzter) {
      const r = verbrauchZwischen(einzug.ablesung, abgelesen.letzter, amPlatz, ablesungen);
      return {
        verbrauch: null, mindestens: r.mindestens || null, ohneDatum: false, einzug, bis: null,
        wechsel: stelle(eingebaut.id) - stelle(einzug.ablesung.zaehler_id),
        gruende: [...r.gruende, { art: "wechsel_unvollstaendig", alt: abgelesen.zaehler, neu: eingebaut, letzter: abgelesen.letzter, erster: null }],
      };
    }
  }

  // Mindestens ein Stand ohne Ablesung: rechnen lässt sich das nur, wenn es hier immer derselbe Zähler war
  const endstand = bis ? zahl(bis.stand) : auszug.art === "ohne_ablesung" ? auszug.stand : null;
  if (endstand === null) return leer({ art: "keine_spaetere_ablesung" });
  // Der Auszugsstand des Vormieters oder eine Ablesung bis zum Mietbeginn liegt nicht nach dem Einzug
  if (!mitAuszug && bis && ((bis.mietvertrag_id && bis.mietvertrag_id !== e.vertragId) || (e.mietbeginn && bis.datum <= e.mietbeginn))) {
    return leer({ art: "keine_spaetere_ablesung" }, bis);
  }
  if (amPlatz.length > 1) return leer({ art: "zaehler_unbekannt", anlass: einzug.art === "ohne_ablesung" ? "einzug" : "auszug" }, bis);
  if (endstand < einzug.stand) return leer({ art: "ende_vor_beginn" }, bis);
  const menge = gerundet(endstand - einzug.stand);
  return { verbrauch: menge, mindestens: menge, ohneDatum: true, einzug, bis, wechsel: 0, gruende: [] };
}

export interface WechselEingabe {
  neueNummer: string;
  /** yyyy-MM-dd */
  datum: string;
  ausbaustand: number | null;
  einbaustand: number | null;
}

export interface WechselPruefung {
  /** sperren das Speichern */
  fehler: string[];
  /** müssen bestätigt werden, weil sie den Verbrauch unbelegt lassen oder nach Tippfehler aussehen */
  hinweise: string[];
}

const deutsch = (iso: string): string => iso.split("-").reverse().join(".");
const standText = (n: number): string => n.toLocaleString("de-DE", { maximumFractionDigits: 3 });

/** Prüfung vor dem Zählerwechsel; die Datenbank prüft dieselben Sperren noch einmal */
export function pruefeWechsel(e: WechselEingabe, eingebaut: Zaehler, amPlatz: readonly Zaehler[], ablesungen: readonly Zaehlerablesung[], heute: string): WechselPruefung {
  const fehler: string[] = [];
  const hinweise: string[] = [];
  const deutung = deuteZaehlernummer(e.neueNummer, eingebaut, amPlatz);
  if (normalisiereZaehlernummer(e.neueNummer) === null) fehler.push("Nummer des neuen Zählers fehlt.");
  else if (deutung.art === "gleich" || deutung.art === "schreibweise") fehler.push("Das ist die Nummer des eingebauten Zählers. Für eine andere Schreibweise bitte „Nummer berichtigen“ wählen.");
  else if (deutung.art === "neu" && deutung.aehnlich) hinweise.push("Die letzten Ziffern stimmen mit dem jetzigen Zähler überein. Ist es wirklich ein anderer Zähler?");

  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.datum)) fehler.push("Tag des Zählerwechsels fehlt.");
  else if (e.datum > heute) fehler.push("Der Zählerwechsel liegt in der Zukunft.");
  else if (eingebaut.eingebaut_am && e.datum < eingebaut.eingebaut_am) fehler.push(`Der jetzige Zähler wurde erst am ${deutsch(eingebaut.eingebaut_am)} eingebaut.`);

  const davor = mitStand(ablesungen, eingebaut.id).filter((a) => a.datum <= e.datum).at(-1);
  if (e.ausbaustand === null) hinweise.push("Ohne Ausbaustand lässt sich der Verbrauch über den Wechsel nicht berechnen.");
  else if (davor && e.ausbaustand < zahl(davor.stand)!) hinweise.push(`Der Ausbaustand ist kleiner als der Stand vom ${deutsch(davor.datum)} (${standText(zahl(davor.stand)!)}).`);
  if (e.einbaustand === null) hinweise.push("Ohne Einbaustand lässt sich der Verbrauch über den Wechsel nicht berechnen.");
  else if (e.ausbaustand !== null && e.einbaustand > 0 && e.einbaustand === e.ausbaustand) hinweise.push("Ausbau- und Einbaustand sind gleich. Bitte prüfen.");
  return { fehler, hinweise };
}

/** Warum ein Verbrauch fehlt, in einem Satz für Oberfläche und Claude */
export function verbrauchGrundText(grund: VertragsverbrauchGrund): string {
  switch (grund.art) {
    case "einzug_fehlt":
      return "Einzugsstand nicht erfasst";
    case "auszug_fehlt":
      return "Auszugsstand nicht erfasst";
    case "keine_spaetere_ablesung":
      return "Seit dem Einzug noch keine weitere Ablesung";
    case "zaehler_unbekannt":
      return `Zum ${grund.anlass === "einzug" ? "Einzugsstand" : "Auszugsstand"} fehlen Ablesedatum und Zähler, und der Zähler wurde gewechselt`;
    case "ruecklaeufig":
      return `Stand vom ${deutsch(grund.bis.datum)} (${standText(Number(grund.bis.stand))}) ist kleiner als der vom ${deutsch(grund.von.datum)} (${standText(Number(grund.von.stand))})`;
    case "wechsel_unvollstaendig":
      return grund.letzter && grund.erster
        ? `Zählerwechsel zwischen ${deutsch(grund.letzter.datum)} und ${deutsch(grund.erster.datum)}: Ausbau- oder Einbaustand fehlt`
        : `Zählerwechsel ohne Stand (Nr. ${(!grund.letzter ? grund.alt : grund.neu).nummer ?? "unbekannt"})`;
    case "widerspruch":
      return `Ablesungen von Nr. ${grund.alt.nummer ?? "unbekannt"} und Nr. ${grund.neu.nummer ?? "unbekannt"} überschneiden sich`;
    case "ende_vor_beginn":
      return "Der spätere Stand ist kleiner als der Einzugsstand";
  }
}
