/**
 * Aufrufe der DB-Funktionen für „Zahlung aufteilen“ (Migration 20261217100000). Dieselben Funktionen nutzt der
 * MCP-Server für Claude (supabase/functions/mcp/werkzeuge/zahlungAufteilen.ts) — eine fachliche Logik für beide.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import {
  type Auswertung,
  type Teil,
  teileFuerDatenbank,
  teilAusZahlung,
} from '@/utils/zahlungAufteilen';

// Die Funktionen stehen erst nach dem Neuerzeugen in types.ts — bis dahin ohne RPC-Typen
const db = () => supabase as unknown as SupabaseClient;

export interface AufteilungGelesen {
  modus: 'neu' | 'bearbeiten';
  aufteilung_id: string | null;
  version: number | null;
  kanal?: string;
  original: {
    zahlung_id: string | null;
    betrag: number;
    buchungsdatum: string;
    empfaengername: string | null;
    verwendungszweck: string | null;
    iban: string | null;
    kategorie: string | null;
    mietvertrag_id: string | null;
    immobilie_id: string | null;
    zugeordneter_monat: string | null;
  };
  teile: Teil[];
  /** Was beim Speichern an der bisherigen Zuordnung entfiele, weil sie nicht zur Kategorie passt (z. B. „Ignorieren“ am Vertrag) */
  hinweise: string[];
}

interface ZustandZeile {
  id: string;
  betrag: number | string;
  mietvertrag_id: string | null;
  immobilie_id: string | null;
  kategorie: string | null;
  zugeordneter_monat: string | null;
  notiz: string | null;
  beleg_dokument_id: string | null;
  kostenpositionen: {
    id: string;
    nebenkostenart_id: string | null;
    gesamtbetrag: number | string;
    zeitraum_von: string;
    zeitraum_bis: string;
    bezeichnung: string | null;
  }[];
}

/** Ein Fehler der DB-Funktion mit fachlichem Text (P0001) — er geht im Wortlaut an den Nutzer */
export class AufteilungFehler extends Error {}

/** Fehler mit unklarem Ausgang (keine Antwort der Datenbank): Die Änderung kann trotzdem gespeichert sein */
export class AufteilungUnklar extends Error {}

function fehlerAus(error: { message?: string; code?: string } | null, was: string, schreibt = false): Error {
  if (error?.code === 'P0001' && error.message) return new AufteilungFehler(error.message);
  console.error(`[Zahlung aufteilen] ${was}:`, error?.code, error?.message);
  // Ohne Fehlercode kam keine Antwort der Datenbank (Netz, Zeitüberschreitung): Die Transaktion kann trotzdem durch
  // sein. „Nichts geändert“ wäre dann falsch (Review 17.12.2026); ein erneuter Versuch ist dank Idempotenz unschädlich.
  if (schreibt && !error?.code) {
    return new AufteilungUnklar(`${was}: keine Antwort vom Server. Ob gespeichert wurde, ist unklar — bitte die Zahlung neu laden und prüfen.`);
  }
  return new Error(`${was} ist fehlgeschlagen.${schreibt ? ' Es wurde nichts geändert.' : ''}`);
}

export async function aufteilungLesen(zahlungId: string): Promise<AufteilungGelesen> {
  const { data, error } = await db().rpc('zahlung_aufteilung_lesen', { p_zahlung_id: zahlungId });
  if (error) throw fehlerAus(error, 'Laden der Zahlung');
  const roh = data as Omit<AufteilungGelesen, 'teile'> & { teile: ZustandZeile[] };
  const teile = roh.teile.map((z) =>
    teilAusZahlung(
      {
        id: z.id,
        betrag: Number(z.betrag),
        mietvertrag_id: z.mietvertrag_id,
        immobilie_id: z.immobilie_id,
        kategorie: z.kategorie,
        zugeordneter_monat: z.zugeordneter_monat,
        buchungsdatum: roh.original.buchungsdatum,
        notiz: z.notiz,
        beleg_dokument_id: z.beleg_dokument_id,
      },
      z.kostenpositionen.map((k) => ({ ...k, zahlung_id: z.id, gesamtbetrag: Number(k.gesamtbetrag) })),
    ),
  );
  const hinweise = roh.teile.flatMap((z, i) => {
    const t = teile[i];
    if ((z.mietvertrag_id ?? null) === t.mietvertrag_id && (z.immobilie_id ?? null) === t.immobilie_id) return [];
    const nr = roh.teile.length > 1 ? `Teil ${i + 1}: ` : '';
    return [`${nr}Die bisherige Zuordnung an ${z.mietvertrag_id ? 'den Vertrag' : 'das Objekt'} passt nicht zur Kategorie „${z.kategorie ?? 'ohne'}“ und entfällt beim Speichern.`];
  });
  return { ...roh, original: { ...roh.original, betrag: Number(roh.original.betrag) }, teile, hinweise };
}

export async function aufteilungPruefen(zahlungId: string, teile: readonly Teil[] | null, version: number | null): Promise<Auswertung> {
  const { data, error } = await db().rpc('zahlung_aufteilung_pruefen', {
    p_zahlung_id: zahlungId,
    p_teile: teile ? teileFuerDatenbank(teile) : null,
    p_version: version,
  });
  if (error) throw fehlerAus(error, 'Prüfen der Aufteilung');
  return data as Auswertung;
}

export interface SpeicherErgebnis {
  ok: boolean;
  unveraendert: boolean;
  modus: 'neu' | 'bearbeiten' | 'zuordnung';
  aufteilung_id: string | null;
  version: number | null;
  zahlung_ids: string[];
}

export async function aufteilungSpeichern(
  zahlungId: string,
  teile: readonly Teil[],
  version: number | null,
  abrechnungenBestaetigt: boolean,
): Promise<SpeicherErgebnis> {
  const { data, error } = await db().rpc('zahlung_aufteilung_speichern', {
    p_zahlung_id: zahlungId,
    p_teile: teileFuerDatenbank(teile),
    p_version: version,
    p_abrechnungen_bestaetigt: abrechnungenBestaetigt,
  });
  if (error) throw fehlerAus(error, 'Speichern der Aufteilung', true);
  return data as SpeicherErgebnis;
}

export async function aufteilungAufheben(
  zahlungId: string,
  version: number,
  abrechnungenBestaetigt: boolean,
): Promise<{ ok: boolean; zahlung_id: string; entfernte_kostenpositionen: number }> {
  const { data, error } = await db().rpc('zahlung_aufteilung_aufheben', {
    p_zahlung_id: zahlungId,
    p_version: version,
    p_abrechnungen_bestaetigt: abrechnungenBestaetigt,
  });
  if (error) throw fehlerAus(error, 'Aufheben der Aufteilung', true);
  return data as { ok: boolean; zahlung_id: string; entfernte_kostenpositionen: number };
}
