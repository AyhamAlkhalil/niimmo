import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { normalisiereZaehlernummer, type Zaehler, type Zaehlerablesung } from "@/utils/zaehler";
import type { ZaehlerOrt } from "@/lib/zaehlerAblesung";

/**
 * Zähler eines Platzes und die Vorgänge daran (seit 23.12.2026, Migration 20261223180000). Geschrieben wird nur über
 * Datenbankfunktionen: Jede läuft als eine Transaktion, prüft die Rolle, schreibt ins Protokoll und ändert bei einem
 * zweiten gleichen Aufruf nichts.
 */

/** Ablesung mit den Angaben zur Herkunft, wie die Historie sie zeigt */
export interface AblesungMitBeleg extends Zaehlerablesung {
  einheit_id: string | null;
  immobilie_id: string | null;
  zaehler_nummer: string | null;
  foto_pfad: string | null;
  erfassung: string | null;
  erkannter_stand: number | null;
}

export interface ZaehlerAmOrt {
  zaehler: Zaehler[];
  ablesungen: AblesungMitBeleg[];
}

export const zaehlerKey = (ort: ZaehlerOrt | null) => ["zaehler", ort ? ("einheitId" in ort ? ort.einheitId : ort.immobilieId) : null] as const;

/** PostgREST liefert höchstens 1000 Zeilen je Abfrage und schweigt darüber — deshalb seitenweise bis zum Ende */
const SEITE = 1000;

// types.ts kennt Tabelle, Spalte und Funktionen erst nach dem nächsten Erzeugen der Typen
type Lose = {
  from: (tabelle: string) => {
    select: (spalten: string) => LoseAbfrage;
    insert: (zeile: Record<string, unknown>) => { select: (spalten: string) => PromiseLike<{ data: Array<{ id: string }> | null; error: unknown }> };
    update: (werte: Record<string, unknown>) => { eq: (spalte: string, wert: string) => { select: (spalten: string) => PromiseLike<{ data: Array<{ id: string }> | null; error: unknown }> } };
  };
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};
type LoseAbfrage = {
  not: (spalte: string, art: string, wert: null) => LoseAbfrage;
  ilike: (spalte: string, muster: string) => LoseAbfrage;
  eq: (spalte: string, wert: string) => LoseAbfrage;
  is: (spalte: string, wert: null) => LoseAbfrage;
  order: (spalte: string, optionen?: { ascending: boolean }) => LoseAbfrage;
  range: (von: number, bis: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>;
};
const lose = () => supabase as unknown as Lose;

export async function ladeZaehler(ort: ZaehlerOrt): Promise<ZaehlerAmOrt> {
  const alle = async <T,>(tabelle: string, sortierung: string[]): Promise<T[]> => {
    const zeilen: T[] = [];
    for (let von = 0; ; von += SEITE) {
      let abfrage = lose().from(tabelle).select("*");
      abfrage = "einheitId" in ort ? abfrage.eq("einheit_id", ort.einheitId) : abfrage.eq("immobilie_id", ort.immobilieId).is("einheit_id", null);
      for (const spalte of sortierung) abfrage = abfrage.order(spalte, { ascending: false });
      const { data, error } = await abfrage.order("id", { ascending: false }).range(von, von + SEITE - 1);
      if (error) throw error;
      zeilen.push(...((data ?? []) as T[]));
      if ((data ?? []).length < SEITE) return zeilen;
    }
  };
  const [zaehler, ablesungen] = await Promise.all([
    alle<Zaehler>("zaehler", []),
    alle<AblesungMitBeleg>("zaehlerstand_historie", ["datum", "erstellt_am"]),
  ]);
  return { zaehler, ablesungen };
}

export const useZaehler = (ort: ZaehlerOrt | null, aktiv = true) =>
  useQuery({ queryKey: zaehlerKey(ort), queryFn: () => ladeZaehler(ort!), enabled: aktiv && ort !== null });

export interface ZaehlerTreffer {
  einheit_id: string;
  zaehler_typ: string;
  nummer: string;
  status: string;
}

/** Zähler an Einheiten, deren Nummer den Begriff enthält — Leerzeichen und Groß-/Kleinschreibung zählen nicht */
export async function sucheZaehler(begriff: string): Promise<ZaehlerTreffer[]> {
  // Nur Zeichen, die in Zählernummern vorkommen: % und _ wären im Muster Platzhalter
  const teil = (normalisiereZaehlernummer(begriff) ?? "").replace(/[^0-9A-ZÄÖÜ./-]/g, "");
  if (teil.length < 2) return [];
  const { data, error } = await lose().from("zaehler").select("einheit_id, zaehler_typ, nummer, status").not("einheit_id", "is", null).ilike("nummer_norm", `%${teil}%`).range(0, 49);
  if (error) throw error;
  return (data ?? []) as ZaehlerTreffer[];
}

/**
 * Verständliche Meldung zu einem Datenbankfehler an Zählern. Die eigenen Meldungen der Datenbank (P0001) nennen Zähler
 * und Tag und dürfen so angezeigt werden; alles andere bekommt den allgemeinen Text.
 */
export function zaehlerFehlerText(fehler: unknown, sonst = "Speichern fehlgeschlagen. Bitte erneut versuchen."): string {
  const f = (fehler ?? {}) as { code?: string; message?: string };
  if (f.code === "P0001" && f.message) return f.message;
  if (f.code === "23505") return f.message?.includes("ohne_dubletten") ? "Genau diese Ablesung gibt es schon." : "Diese Zählernummer gibt es hier schon.";
  if (f.code === "23514" && f.message?.includes("stand_nicht_negativ")) return "Ein Zählerstand kann nicht negativ sein.";
  if (f.code === "42501") return f.message?.startsWith("Das dürfen") || f.message?.startsWith("Zähler dürfen") ? f.message : "Dafür fehlt die Berechtigung.";
  return sonst;
}

/** true, wenn genau diese Ablesung schon gespeichert ist (doppelter Klick, wiederholter Versuch) */
export const istDoppelteAblesung = (fehler: unknown): boolean => {
  const f = (fehler ?? {}) as { code?: string; message?: string };
  return f.code === "23505" && !!f.message?.includes("ohne_dubletten");
};

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await lose().rpc(name, args);
  if (error) throw error;
  return data as T;
}

export interface BetroffeneAblesung {
  id: string;
  datum: string;
  stand: number | null;
  quelle: string | null;
}

export type NummerErgebnis =
  | { konflikt: "nummer_vorhanden"; zaehler_id: string; nummer: string; ablesungen: number; status: string }
  | { geaendert: boolean; zaehler_id: string; nummer: string; ablesungen?: number };

export const zaehlernummerKorrigieren = (zaehlerId: string, nummer: string, zusammenfuehren = false) =>
  rpc<NummerErgebnis>("zaehlernummer_korrigieren", { p_zaehler_id: zaehlerId, p_nummer: nummer, p_zusammenfuehren: zusammenfuehren });

export type WechselErgebnis =
  | { konflikt: "spaetere_ablesungen"; ablesungen: BetroffeneAblesung[] }
  | { zaehler_id: string; alter_zaehler_id: string; bereits?: boolean };

export const zaehlerWechseln = (e: {
  zaehlerId: string; neueNummer: string; datum: string; ausbaustand: number | null; einbaustand: number | null; spaetereUmhaengen?: boolean;
}) =>
  rpc<WechselErgebnis>("zaehler_wechseln", {
    p_zaehler_id: e.zaehlerId, p_neue_nummer: e.neueNummer, p_datum: e.datum, p_ausbaustand: e.ausbaustand, p_einbaustand: e.einbaustand,
    p_spaetere_umhaengen: e.spaetereUmhaengen ?? false,
  });

export type NachtragErgebnis =
  | { konflikt: "aeltere_ablesungen"; ablesungen: BetroffeneAblesung[] }
  | { zaehler_id: string; bereits?: boolean };

export const frueherenZaehlerNachtragen = (e: {
  zaehlerId: string; nummer: string; ausgebautAm: string | null; ausbaustand: number | null; aeltereUmhaengen?: boolean;
}) =>
  rpc<NachtragErgebnis>("zaehler_frueheren_nachtragen", {
    p_zaehler_id: e.zaehlerId, p_nummer: e.nummer, p_ausgebaut_am: e.ausgebautAm, p_ausbaustand: e.ausbaustand, p_aeltere_umhaengen: e.aeltereUmhaengen ?? false,
  });

export const zaehlerwechselZuruecknehmen = (zaehlerId: string) => rpc<{ zaehler_id: string; nummer: string | null }>("zaehlerwechsel_zuruecknehmen", { p_zaehler_id: zaehlerId });

export const ablesungLoeschen = (ablesungId: string) => rpc<{ geloescht: boolean }>("zaehlerablesung_loeschen", { p_ablesung_id: ablesungId });

/** Ein- oder Auszugsstand eines Vertrags; `stand: null` entfernt ihn */
export const vertragszaehlerstandSpeichern = (e: {
  vertragId: string; typ: string; anlass: "einzug" | "auszug"; stand: number | null; datum?: string | null; zaehlerId?: string | null;
}) =>
  rpc<{ ablesung_id?: string; entfernt?: boolean; verknuepft?: boolean }>("vertragszaehlerstand_speichern", {
    p_vertrag_id: e.vertragId, p_typ: e.typ, p_anlass: e.anlass, p_stand: e.stand, p_datum: e.datum ?? null, p_zaehler_id: e.zaehlerId ?? null,
  });

/** Ablesung zu einem bestimmten Zähler, auch einem ausgebauten (Nachtrag). Meldet false, wenn es sie schon gibt. */
export async function ablesungNachtragen(zaehler: Zaehler, stand: number, datum: string): Promise<boolean> {
  const { data, error } = await lose()
    .from("zaehlerstand_historie")
    .insert({ einheit_id: zaehler.einheit_id, immobilie_id: zaehler.immobilie_id, zaehler_typ: zaehler.zaehler_typ, zaehler_id: zaehler.id, stand, datum, quelle: "manuell" })
    .select("id");
  if (istDoppelteAblesung(error)) return false;
  if (error) throw error;
  if (!data || data.length === 0) throw new Error("Ablesung wurde nicht gespeichert");
  return true;
}

/** Stand, Tag oder Zähler einer Ablesung korrigieren. Die Nummer gehört zum Zähler und wird dort berichtigt. */
export async function ablesungKorrigieren(id: string, werte: { stand: number; datum: string; zaehler_id: string }): Promise<void> {
  const { data, error } = await lose().from("zaehlerstand_historie").update(werte).eq("id", id).select("id");
  if (error) throw error;
  // RLS lässt einen verweigerten Schreibzugriff still ins Leere laufen
  if (!data || data.length === 0) throw Object.assign(new Error("Ablesung wurde nicht geändert"), { code: "42501" });
}
