/**
 * Welcher Zähler in einer Übergabe gemeint ist (seit 23.12.2026, Migration 20261223180000).
 *
 * Bis dahin schrieb die Übergabe eine geänderte Nummer einfach an die Einheit. Ob die alte Nummer falsch war oder der
 * Zähler gewechselt wurde, blieb offen: Die früheren Ablesungen hingen danach an einer Nummer, die es an der Einheit
 * nicht mehr gab, und der Verbrauch rechnete über zwei Geräte hinweg. Jetzt gilt: Eine andere Schreibweise ist derselbe
 * Zähler, eine bekannte Nummer der bekannte Zähler, und bei einer neuen entscheidet, wer vor dem Zähler steht.
 */
import { deuteZaehlernummer, pruefeWechsel, zaehlerAmTag, type Zaehler, type Zaehlerablesung } from "./zaehler";
import { istGueltigeZaehlerstandEingabe, parseZaehlerstand } from "./zaehlerstandUtils";
import { zaehlernummerText } from "./uebergabeSpeicherung";

/** Antwort auf „Diese Nummer ist neu“; die Felder gelten nur beim Wechsel. Stände als Text wie im Formular. */
export interface Nummernklaerung {
  art: "berichtigung" | "wechsel";
  /** yyyy-MM-dd */
  datum: string;
  ausbaustand: string;
  einbaustand: string;
}

export const LEERE_KLAERUNG: Omit<Nummernklaerung, "art"> = { datum: "", ausbaustand: "", einbaustand: "" };

/** Alle Zähler einer Art an einer Einheit und der, der am Übergabetag eingebaut war */
export interface Zaehlerplatz {
  amPlatz: Zaehler[];
  ablesungen: Zaehlerablesung[];
  eingebaut: Zaehler | null;
  /** null: Zu diesem Tag ist kein Zähler belegt, oder es gibt noch keinen */
  amTag: Zaehler | null;
}

export function zaehlerplatz(
  einheitId: string,
  typ: string,
  zaehler: ReadonlyArray<Zaehler>,
  ablesungen: ReadonlyArray<Zaehlerablesung & { einheit_id?: string | null }>,
  uebergabeDatum: string | null
): Zaehlerplatz {
  const amPlatz = zaehler.filter((z) => z.einheit_id === einheitId && z.zaehler_typ === typ);
  const eigene = ablesungen.filter((a) => amPlatz.some((z) => z.id === a.zaehler_id));
  const eingebaut = amPlatz.find((z) => z.status === "eingebaut") ?? null;
  if (!uebergabeDatum) return { amPlatz, ablesungen: eigene, eingebaut, amTag: eingebaut };
  const moeglich = zaehlerAmTag(amPlatz, eigene, uebergabeDatum);
  // Am Wechseltag passen zwei; vorgeschlagen wird der neue, die alte Nummer lässt sich eintragen
  const amTag = moeglich.length === 1 ? moeglich[0] : moeglich.find((z) => z.id === eingebaut?.id) ?? null;
  return { amPlatz, ablesungen: eigene, eingebaut, amTag };
}

export interface Nummernlage {
  art: "unveraendert" | "ohne_nummer" | "erste_nummer" | "schreibweise" | "bekannt" | "offen" | "berichtigung" | "wechsel";
  /** Zu diesem Zähler gehört die Ablesung; null: steht erst nach dem Speichern der Nummer fest */
  zaehler: Zaehler | null;
  /** Was beim Speichern geschieht */
  hinweis: string | null;
  /** sperrt das Speichern */
  fehler: string | null;
  /** bei einer neuen Nummer: Die letzten Ziffern stimmen überein, also eher falsch erfasst als gewechselt */
  aehnlich: boolean;
}

const deutsch = (iso: string) => iso.split("-").reverse().join(".");
const nr = (z: Zaehler | null) => (z?.nummer ? `Nr. ${z.nummer}` : "der bisherige Zähler");

/** Deutet die Nummer im Zählerfeld. `eingabe` undefined: unverändert, es gilt der Zähler am Übergabetag. */
export function nummernlage(e: {
  eingabe: string | undefined;
  klaerung: Nummernklaerung | undefined;
  platz: Zaehlerplatz;
  /** Ist zu diesem Zähler ein Stand eingetragen? */
  mitStand: boolean;
  /** yyyy-MM-dd */
  uebergabeDatum: string | null;
  /** yyyy-MM-dd */
  heute: string;
}): Nummernlage {
  const { platz } = e;
  const bisher = platz.amTag;
  const lage = (art: Nummernlage["art"], mehr: Partial<Nummernlage> = {}): Nummernlage => ({ art, zaehler: bisher, hinweis: null, fehler: null, aehnlich: false, ...mehr });
  const text = e.eingabe === undefined ? null : zaehlernummerText(e.eingabe);
  // Ein früherer Zähler ist belegt, der Übergabetag fällt aber in eine Lücke: nicht raten
  const unbelegt = !bisher && platz.amPlatz.length > 0;

  if (text === null || (text === "" && !bisher?.nummer)) {
    return lage("unveraendert", {
      fehler: unbelegt && e.mitStand ? "Für diesen Tag ist nicht bekannt, welcher Zähler eingebaut war. Bitte die Nummer eintragen, die am Zähler steht." : null,
    });
  }
  if (text === "") return lage("ohne_nummer", { hinweis: `Im Protokoll ohne Nummer. An der Einheit bleibt ${nr(bisher)} hinterlegt.` });
  if (platz.amPlatz.length === 0) return lage("erste_nummer", { hinweis: "Wird beim Speichern an der Einheit hinterlegt." });

  const deutung = deuteZaehlernummer(text, bisher, platz.amPlatz);
  if (deutung.art === "gleich") return lage("unveraendert");
  if (deutung.art === "schreibweise") return lage("schreibweise", { hinweis: `Nur anders geschrieben als ${nr(bisher)}. Die neue Schreibweise gilt dann überall.` });
  if (deutung.art === "bekannt") {
    const z = deutung.zaehler;
    let fehler: string | null = null;
    if (e.uebergabeDatum && z.ausgebaut_am && e.uebergabeDatum > z.ausgebaut_am) fehler = `${nr(z)} wurde am ${deutsch(z.ausgebaut_am)} ausgebaut. Bitte Nummer und Übergabedatum prüfen.`;
    if (e.uebergabeDatum && z.eingebaut_am && e.uebergabeDatum < z.eingebaut_am) fehler = `${nr(z)} wurde erst am ${deutsch(z.eingebaut_am)} eingebaut. Bitte Nummer und Übergabedatum prüfen.`;
    return lage("bekannt", {
      zaehler: z,
      hinweis: fehler ? null : z.status === "eingebaut" ? `Der Stand gehört zum jetzt eingebauten Zähler ${nr(z)}.` : `Der Stand gehört zum früheren Zähler ${nr(z)}.`,
      fehler,
    });
  }

  // Ab hier eine Nummer, die es an diesem Platz noch nicht gab
  if (bisher && !bisher.nummer) return lage("erste_nummer", { hinweis: "Wird beim Speichern an der Einheit hinterlegt." });
  if (!bisher) {
    return lage("offen", { fehler: `Nr. ${text} ist an dieser Einheit noch nicht erfasst. Bitte den Zähler zuerst in der Zählerhistorie nachtragen.` });
  }
  const aehnlich = deutung.aehnlich;
  if (!e.klaerung) return lage("offen", { aehnlich, fehler: `Nr. ${text} ist hier neu. Bitte angeben, warum die Nummer abweicht.` });
  if (e.klaerung.art === "berichtigung") {
    return lage("berichtigung", { aehnlich, hinweis: `${nr(bisher)} wird überall in Nr. ${text} geändert, auch bei früheren Ablesungen.` });
  }

  const wechsel = (fehler: string | null, hinweis: string | null = null) => lage("wechsel", { aehnlich, zaehler: null, fehler, hinweis });
  if (bisher.id !== platz.eingebaut?.id) return wechsel("Nach diesem Tag wurde der Zähler schon gewechselt. Den weiteren Wechsel bitte in der Zählerhistorie nachtragen.");
  if (![e.klaerung.ausbaustand, e.klaerung.einbaustand].every((s) => istGueltigeZaehlerstandEingabe(s))) return wechsel("Ausbau- oder Einbaustand ist nicht als Zahl lesbar.");
  const pruefung = pruefeWechsel(
    { neueNummer: text, datum: e.klaerung.datum, ausbaustand: parseZaehlerstand(e.klaerung.ausbaustand), einbaustand: parseZaehlerstand(e.klaerung.einbaustand) },
    bisher, platz.amPlatz, platz.ablesungen, e.heute
  );
  if (pruefung.fehler.length > 0) return wechsel(pruefung.fehler[0]);
  if (e.uebergabeDatum && e.klaerung.datum > e.uebergabeDatum) return wechsel("Der Zählerwechsel liegt nach der Übergabe.");
  const spaeter = platz.ablesungen.filter((a) => a.zaehler_id === bisher.id && a.datum > e.klaerung!.datum).map((a) => a.datum).sort()[0];
  if (spaeter) return wechsel(`Zu ${nr(bisher)} gibt es noch eine Ablesung vom ${deutsch(spaeter)}. Bitte den Tag prüfen oder den Wechsel in der Zählerhistorie eintragen.`);
  return wechsel(null, [`${nr(bisher)} gilt ab ${deutsch(e.klaerung.datum)} als ausgebaut.`, ...pruefung.hinweise.filter((h) => !h.startsWith("Die letzten Ziffern"))].join(" "));
}

/** Ablesungen, mit denen sich der neue Stand vergleichen lässt: nur die desselben Zählers */
export function vergleichbareAblesungen<T extends { zaehler_id: string; stand: number | string | null; datum: string }>(
  lage: Nummernlage,
  klaerung: Nummernklaerung | undefined,
  ablesungen: readonly T[]
): Array<{ stand: number | string | null; datum: string }> {
  if (lage.art === "wechsel") {
    const einbau = parseZaehlerstand(klaerung?.einbaustand ?? "");
    return einbau === null || !klaerung?.datum ? [] : [{ stand: einbau, datum: klaerung.datum }];
  }
  // Solange offen ist, welcher Zähler es ist, wäre jeder Vergleich geraten
  if (lage.art === "offen" || !lage.zaehler) return [];
  return ablesungen.filter((a) => a.zaehler_id === lage.zaehler!.id);
}

export type Nummernschritt =
  /** Platz ohne Zähler: Die Nummer an der Einheit legt ihn an */
  | { art: "anlegen"; nummer: string }
  | { art: "korrigieren"; zaehlerId: string; nummer: string }
  | { art: "wechseln"; zaehlerId: string; nummer: string; datum: string; ausbaustand: number | null; einbaustand: number | null };

/** Was vor der Ablesung an der Nummer zu speichern ist. Jeder Schritt lässt sich wiederholen, ohne etwas zu verdoppeln. */
export function nummernschritt(lage: Nummernlage, platz: Zaehlerplatz, eingabe: string | undefined, klaerung: Nummernklaerung | undefined): Nummernschritt | null {
  const nummer = zaehlernummerText(eingabe);
  if (!nummer || lage.fehler) return null;
  switch (lage.art) {
    case "erste_nummer":
      return lage.zaehler ? { art: "korrigieren", zaehlerId: lage.zaehler.id, nummer } : { art: "anlegen", nummer };
    case "schreibweise":
    case "berichtigung":
      return { art: "korrigieren", zaehlerId: lage.zaehler!.id, nummer };
    case "wechsel":
      if (!platz.eingebaut || !klaerung) return null;
      return {
        art: "wechseln", zaehlerId: platz.eingebaut.id, nummer, datum: klaerung.datum,
        ausbaustand: parseZaehlerstand(klaerung.ausbaustand), einbaustand: parseZaehlerstand(klaerung.einbaustand),
      };
    default:
      return null;
  }
}
