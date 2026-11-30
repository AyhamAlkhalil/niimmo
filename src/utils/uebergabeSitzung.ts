/**
 * Die gerade offene Übergabe auf diesem Gerät — für die Wiederaufnahme nach einem
 * Neuladen (30.11.2026).
 *
 * Der Kunde fotografiert vor Ort mit der Kamera-App des iPhones, damit die Bilder auch in
 * seiner Mediathek liegen, und wählt sie danach im Browser aus. Beim Wechsel zurück hatte
 * iOS den Safari-Tab mehrfach aus dem Speicher geworfen: Die Seite lud neu, und weil Art,
 * Vertrag und offener Dialog nur im React-State lagen, stand die Übergabe-Seite wieder
 * bei „Einzug oder Auszug wählen“. Der Entwurf selbst war gesichert (uebergabeEntwurf.ts),
 * man musste ihn aber jedes Mal neu aufrufen.
 *
 * Jetzt merkt sich das Gerät beim Öffnen, welche Übergabe offen ist — mit allem, was der
 * Dialog zum Anzeigen braucht, damit er auch ohne Netz sofort wieder steht. Nach dem
 * Speichern zeigt der Merker auf den Versand des Protokolls. Erst das Schließen des
 * Dialogs löscht ihn.
 */
import type { Ablage } from "./uebergabeEntwurf";

/** Vertrag in der Form, die der Übergabe-Dialog braucht (UebergabeDialog, ContractInfo) */
export interface UebergabeVertragInfo {
  id: string;
  einheit: {
    id: string;
    nummer?: string;
    etage?: string;
    /** „Wohnung, 1. OG links, 3 Zimmer, 72,5 m²“ (mietsacheText) */
    mietsache?: string;
    immobilie_id?: string;
    immobilie: { id?: string; name: string; adresse: string };
  };
  kuendigungsdatum?: string;
  ende_datum?: string;
}

export type UebergabePhase = "erfassen" | "versand";

export interface OffeneUebergabe {
  version: 1;
  art: "einzug" | "auszug";
  vertragIds: string[];
  vertraege: UebergabeVertragInfo[];
  mieterName: string;
  phase: UebergabePhase;
  /** Nach dem Speichern: das abgelegte Protokoll, dessen Versand offen ist */
  pdfPfad?: string;
  /** ISO-Zeitpunkt der letzten Bestätigung */
  aktualisiertAm: string;
}

export const OFFENE_UEBERGABE_SCHLUESSEL = "niimmo-uebergabe-offen";

/**
 * So lange nach der letzten Aktivität geht es nach dem Neuladen automatisch weiter. Danach
 * steht die Übergabe nur noch in der Liste „Angefangen auf diesem Gerät“ — wer am nächsten
 * Morgen das Dashboard öffnet, soll nicht ungefragt in der Übergabe von gestern landen.
 */
export const WIEDERAUFNAHME_STUNDEN = 12;
/** So weit darf der Zeitstempel vor der Uhr des Geräts liegen (Sommerzeit, Abgleich der Uhr) */
const ZUKUNFT_TOLERANZ_MS = 5 * 60 * 1000;

const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const objekt = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function vertragLesen(roh: unknown): UebergabeVertragInfo | null {
  const v = objekt(roh);
  const e = objekt(v?.einheit);
  const i = objekt(e?.immobilie);
  const id = text(v?.id);
  const einheitId = text(e?.id);
  const name = text(i?.name);
  const adresse = text(i?.adresse);
  if (!id || !einheitId || name === undefined || adresse === undefined) return null;
  const ohneLeere = <T extends Record<string, unknown>>(o: T) =>
    Object.fromEntries(Object.entries(o).filter(([, w]) => w !== undefined)) as T;
  return ohneLeere({
    id,
    einheit: ohneLeere({
      id: einheitId,
      nummer: text(e?.nummer),
      etage: text(e?.etage),
      mietsache: text(e?.mietsache),
      immobilie_id: text(e?.immobilie_id),
      immobilie: ohneLeere({ id: text(i?.id), name, adresse }),
    }),
    kuendigungsdatum: text(v?.kuendigungsdatum),
    ende_datum: text(v?.ende_datum),
  });
}

/** Liest den Merker; unlesbar, unvollständig oder älter als WIEDERAUFNAHME_STUNDEN → null (und weg). */
export function offeneUebergabeLesen(ablage: Ablage | null, jetzt: Date = new Date()): OffeneUebergabe | null {
  if (!ablage) return null;
  let roh: unknown;
  try {
    const wert = ablage.getItem(OFFENE_UEBERGABE_SCHLUESSEL);
    if (!wert) return null;
    roh = JSON.parse(wert);
  } catch {
    offeneUebergabeVergessen(ablage);
    return null;
  }
  const r = objekt(roh);
  const am = Date.parse(text(r?.aktualisiertAm) ?? "");
  const art = r?.art;
  const phase = r?.phase;
  const vertragIds = Array.isArray(r?.vertragIds) ? r!.vertragIds.filter((x): x is string => typeof x === "string") : [];
  const vertraege = Array.isArray(r?.vertraege) ? r!.vertraege.map(vertragLesen) : [];
  const gueltig =
    r?.version === 1 &&
    (art === "einzug" || art === "auszug") &&
    (phase === "erfassen" || phase === "versand") &&
    !Number.isNaN(am) &&
    jetzt.getTime() - am <= WIEDERAUFNAHME_STUNDEN * 60 * 60 * 1000 &&
    // Aus der Zukunft (Uhr zurückgestellt): sonst gälte der Merker unbegrenzt (QA 30.11.2026)
    am - jetzt.getTime() <= ZUKUNFT_TOLERANZ_MS &&
    vertragIds.length > 0 &&
    vertraege.length === vertragIds.length &&
    vertraege.every((v, i) => v !== null && v.id === vertragIds[i]) &&
    (phase === "erfassen" || !!text(r?.pdfPfad));
  if (!gueltig) {
    offeneUebergabeVergessen(ablage);
    return null;
  }
  return {
    version: 1,
    art: art as OffeneUebergabe["art"],
    vertragIds,
    vertraege: vertraege as UebergabeVertragInfo[],
    mieterName: text(r?.mieterName) ?? "",
    phase: phase as UebergabePhase,
    ...(phase === "versand" ? { pdfPfad: text(r?.pdfPfad) } : {}),
    aktualisiertAm: new Date(am).toISOString(),
  };
}

/** Schreibt den Merker; `false`, wenn der Browser es nicht zulässt. */
export function offeneUebergabeMerken(
  ablage: Ablage | null,
  daten: Omit<OffeneUebergabe, "version" | "aktualisiertAm">,
  jetzt: Date = new Date()
): boolean {
  if (!ablage) return false;
  try {
    const eintrag: OffeneUebergabe = {
      version: 1,
      art: daten.art,
      vertragIds: daten.vertragIds,
      vertraege: daten.vertraege,
      mieterName: daten.mieterName,
      phase: daten.phase,
      ...(daten.phase === "versand" && daten.pdfPfad ? { pdfPfad: daten.pdfPfad } : {}),
      aktualisiertAm: jetzt.toISOString(),
    };
    ablage.setItem(OFFENE_UEBERGABE_SCHLUESSEL, JSON.stringify(eintrag));
    return true;
  } catch {
    return false;
  }
}

export function offeneUebergabeVergessen(ablage: Ablage | null): void {
  try {
    ablage?.removeItem(OFFENE_UEBERGABE_SCHLUESSEL);
  } catch {
    // Nicht entfernbar heißt auch nicht lesbar
  }
}
