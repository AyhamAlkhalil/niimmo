/**
 * Lesen und Schreiben der Korrespondenzanschriften (Tabelle mieter_korrespondenzanschriften, 17.12.2026).
 *
 * Jede Änderung protokolliert die Datenbank selbst (Trigger mieter_korrespondenzanschriften_protokoll), für App und
 * Claude gleich. Schreibwege prüfen die Zahl der getroffenen Zeilen: Verweigert RLS ein Update, trifft es still 0.
 */
import { supabase } from '@/integrations/supabase/client';
import { alleSeiten } from '@/utils/supabaseSeiten';
import { getVertragsende } from '@/utils/contractUtils';
import { objektAdresseZeilen } from '@/utils/nebenkostenBerechnung';
import {
  KORRESPONDENZ_SPALTEN,
  KORRESPONDENZ_TABELLE,
  ermittleEmpfaengeranschrift,
  istKalendertag,
  normalisiereAnschrift,
  pruefeAnschrift,
  type AnschriftAnlass,
  type Empfaengeranschrift,
  type Korrespondenzanschrift,
  type Postanschrift,
} from '@/utils/korrespondenzanschrift';

const tabelle = () => supabase.from(KORRESPONDENZ_TABELLE);

/** Für `.in()`: lange ID-Listen sprengen sonst die URL */
const BLOCK = 100;

export async function ladeKorrespondenzanschriften(mieterIds: readonly string[]): Promise<Korrespondenzanschrift[]> {
  const ids = [...new Set(mieterIds.filter(Boolean))];
  const bloecke: string[][] = [];
  for (let i = 0; i < ids.length; i += BLOCK) bloecke.push(ids.slice(i, i + BLOCK));
  const teile = await Promise.all(
    bloecke.map((block) =>
      alleSeiten<Korrespondenzanschrift>((von, bis, mitZaehlung) =>
        tabelle()
          .select(KORRESPONDENZ_SPALTEN, mitZaehlung ? { count: 'exact' } : undefined)
          .in('mieter_id', block)
          .order('gueltig_ab', { ascending: false })
          .order('id', { ascending: true })
          .range(von, bis),
      ),
    ),
  );
  return teile.flat();
}

export interface VertragsEmpfaenger {
  anschrift: Empfaengeranschrift;
  /** Die Mieter in Vertragsreihenfolge */
  mieter: Array<{ id: string; name: string }>;
  /** Anschrift der Mietsache */
  mietsache: string[];
  vertragsende: string | null;
  anschriften: Korrespondenzanschrift[];
}

interface VertragZeile {
  id: string;
  einheit_id: string | null;
  start_datum: string | null;
  ende_datum: string | null;
  kuendigungsdatum: string | null;
  neue_anschrift: string | null;
}

/**
 * Empfängeranschrift eines Schreibens an die Mieter eines Vertrags, zum Briefdatum `stichtag` (JJJJ-MM-TT). Die
 * Mietsache kommt aus den Einzelfeldern des Objekts (objektAdresseZeilen) — der Freitext `adresse` führt PLZ und Ort
 * voran, am Komma zerlegt vertauschte er bis zum 17.12.2026 in Mahnung, Mieterhöhung und Kündigung die Zeilen.
 */
export async function ladeVertragsEmpfaenger(vertragId: string, stichtag: string): Promise<VertragsEmpfaenger> {
  const { data: vertrag, error: vertragFehler } = await supabase
    .from('mietvertrag')
    .select('id, einheit_id, start_datum, ende_datum, kuendigungsdatum, neue_anschrift')
    .eq('id', vertragId)
    .single();
  if (vertragFehler) throw vertragFehler;
  const v = vertrag as VertragZeile;

  const { data: einheit, error: einheitFehler } = v.einheit_id
    ? await supabase.from('einheiten').select('immobilie_id').eq('id', v.einheit_id).maybeSingle()
    : { data: null, error: null };
  if (einheitFehler) throw einheitFehler;
  const { data: objekt, error: objektFehler } = einheit?.immobilie_id
    ? await supabase.from('immobilien').select('adresse, strasse, hausnummer, plz, ort').eq('id', einheit.immobilie_id).maybeSingle()
    : { data: null, error: null };
  if (objektFehler) throw objektFehler;

  const { data: links, error: mieterFehler } = await supabase
    .from('mietvertrag_mieter')
    .select('position, mieter_id, mieter:mieter_id ( id, vorname, nachname, firmenname )')
    .eq('mietvertrag_id', vertragId)
    .order('position', { ascending: true })
    .order('mieter_id', { ascending: true });
  if (mieterFehler) throw mieterFehler;
  type MieterZeile = { id: string; vorname: string | null; nachname: string | null; firmenname: string | null };
  const mieter = (links ?? [])
    .map((l) => l.mieter as unknown as MieterZeile | null)
    .filter((m): m is MieterZeile => !!m)
    .map((m) => ({
      id: m.id,
      name: `${m.vorname ?? ''} ${m.nachname ?? ''}`.trim() || m.firmenname?.trim() || 'Mieter',
    }));

  const anschriften = await ladeKorrespondenzanschriften(mieter.map((m) => m.id));
  const mietsache = objekt ? objektAdresseZeilen(objekt) : [];
  const vertragsende = getVertragsende(v);
  return {
    anschrift: ermittleEmpfaengeranschrift({
      vertragId,
      vertragStart: v.start_datum,
      mieter,
      anschriften,
      mietsache,
      vertragsende,
      altAnschrift: v.neue_anschrift,
      stichtag,
    }),
    mieter,
    mietsache,
    vertragsende,
    anschriften,
  };
}

export interface AnschriftEingabe extends Postanschrift {
  gueltig_ab: string;
  bemerkung?: string | null;
}

/** Prüft eine Eingabe aus Dialog oder Übergabe; leer = in Ordnung */
export function pruefeAnschriftEingabe(e: AnschriftEingabe): string[] {
  const fehler = pruefeAnschrift(e);
  if (!istKalendertag(e.gueltig_ab)) fehler.push('Bitte angeben, ab wann die Anschrift gilt.');
  if ((e.bemerkung ?? '').trim().length > 500) fehler.push('Die Bemerkung ist länger als 500 Zeichen.');
  return fehler;
}

function zeile(e: AnschriftEingabe) {
  const a = normalisiereAnschrift(e);
  return {
    gueltig_ab: e.gueltig_ab,
    zusatz: a.zusatz,
    strasse: a.strasse,
    plz: a.plz,
    ort: a.ort,
    region: a.region,
    land: a.land,
    bemerkung: e.bemerkung?.trim() || null,
  };
}

/** Meldung für den Nutzer aus einem Datenbankfehler — ohne interne Einzelheiten */
export function anschriftFehlerText(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  if (code === '23505') {
    return 'Für diesen Tag ist bei diesem Mieter schon eine Anschrift hinterlegt. Bitte die vorhandene korrigieren oder ein anderes „gilt ab“ wählen.';
  }
  if (code === '23514') return 'Die Anschrift ist unvollständig oder die Postleitzahl passt nicht zum Land.';
  if (code === '42501') return 'Keine Berechtigung, Anschriften der Mieter zu ändern.';
  return 'Die Anschrift konnte nicht gespeichert werden. Bitte erneut versuchen.';
}

class AnschriftFehler extends Error {}

/** Legt eine neue Korrespondenzanschrift an */
export async function hinterlegeAnschrift(
  mieterId: string,
  e: AnschriftEingabe,
  herkunft: { anlass: AnschriftAnlass; mietvertragId?: string | null },
): Promise<string> {
  const fehler = pruefeAnschriftEingabe(e);
  if (fehler.length > 0) throw new AnschriftFehler(fehler.join(' '));
  const { data, error } = await tabelle()
    .insert({ ...zeile(e), mieter_id: mieterId, anlass: herkunft.anlass, mietvertrag_id: herkunft.mietvertragId ?? null })
    .select('id');
  if (error) throw new AnschriftFehler(anschriftFehlerText(error));
  const id = (data as { id: string }[] | null)?.[0]?.id;
  if (!id) throw new AnschriftFehler(anschriftFehlerText({ code: '42501' }));
  return id;
}

/** Korrigiert eine vorhandene Anschrift (Tippfehler, falsches Datum). Eine neue Anschrift ist eine neue Zeile. */
export async function korrigiereAnschrift(id: string, e: AnschriftEingabe): Promise<void> {
  const fehler = pruefeAnschriftEingabe(e);
  if (fehler.length > 0) throw new AnschriftFehler(fehler.join(' '));
  const { data, error } = await tabelle().update(zeile(e)).eq('id', id).select('id');
  if (error) throw new AnschriftFehler(anschriftFehlerText(error));
  if (!data || (data as unknown[]).length !== 1) {
    throw new AnschriftFehler('Die Anschrift wurde nicht geändert — sie ist inzwischen entfernt oder die Berechtigung fehlt.');
  }
}

export async function entferneAnschrift(id: string): Promise<void> {
  const { data, error } = await tabelle().delete().eq('id', id).select('id');
  if (error) throw new AnschriftFehler(anschriftFehlerText(error));
  if (!data || (data as unknown[]).length !== 1) {
    throw new AnschriftFehler('Die Anschrift wurde nicht entfernt — sie ist schon weg oder die Berechtigung fehlt.');
  }
}

/**
 * Nachsendeanschrift aus der Übergabe beim Auszug: für alle genannten Mieter dieselbe Anschrift, gültig ab dem Tag der
 * Übergabe. Wiederholbar — ein zweiter Lauf (Speichern nach Abbruch) aktualisiert die eigene Zeile desselben Tages.
 * Eine andere Anschrift, die für diesen Tag schon hinterlegt ist (von Hand oder über Claude, oder zu einem anderen
 * Vertrag), bleibt stehen und wird gemeldet (Review 17.12.2026: der Upsert überschrieb sie still).
 */
export interface NachsendeErgebnis {
  /** neu angelegt oder die eigene Zeile aktualisiert */
  hinterlegt: number;
  /** Mieter, bei denen für den Tag schon eine andere Anschrift steht — nicht überschrieben */
  vorhanden: string[];
}

export async function hinterlegeNachsendeanschrift(
  mieterIds: readonly string[],
  e: AnschriftEingabe,
  mietvertragId: string | null,
): Promise<NachsendeErgebnis> {
  const fehler = pruefeAnschriftEingabe(e);
  if (fehler.length > 0) throw new AnschriftFehler(fehler.join(' '));
  const ids = [...new Set(mieterIds.filter(Boolean))];
  if (ids.length === 0) return { hinterlegt: 0, vorhanden: [] };

  const { data: bestand, error: lesefehler } = await tabelle()
    .select('id, mieter_id, anlass, mietvertrag_id, kanal, zusatz, strasse, plz, ort, region, land')
    .in('mieter_id', ids)
    .eq('gueltig_ab', e.gueltig_ab);
  if (lesefehler) throw new AnschriftFehler(anschriftFehlerText(lesefehler));
  const vorhandene = new Map((bestand ?? []).map((z) => [z.mieter_id, z]));

  const ergebnis: NachsendeErgebnis = { hinterlegt: 0, vorhanden: [] };
  const neue = ids.filter((id) => !vorhandene.has(id));
  if (neue.length > 0) {
    const { data, error } = await tabelle()
      .insert(neue.map((mieterId) => ({ ...zeile(e), mieter_id: mieterId, anlass: 'auszug', mietvertrag_id: mietvertragId })))
      .select('id');
    if (error) throw new AnschriftFehler(anschriftFehlerText(error));
    if ((data?.length ?? 0) !== neue.length) throw new AnschriftFehler(anschriftFehlerText({ code: '42501' }));
    ergebnis.hinterlegt += neue.length;
  }
  const gewuenscht = zeile(e);
  for (const [mieterId, z] of vorhandene) {
    // Steht dieselbe Anschrift schon da (Wohnung und Garage am selben Tag übergeben), ist nichts zu tun
    const gleich = (['zusatz', 'strasse', 'plz', 'ort', 'region', 'land'] as const).every((k) => (z[k] ?? null) === (gewuenscht[k] ?? null));
    if (gleich) {
      ergebnis.hinterlegt += 1;
      continue;
    }
    // Nur die eigene Zeile aus einem früheren Speichern dieser Übergabe wird aktualisiert
    if (z.anlass !== 'auszug' || z.kanal !== 'app' || (z.mietvertrag_id ?? null) !== (mietvertragId ?? null)) {
      ergebnis.vorhanden.push(mieterId);
      continue;
    }
    await korrigiereAnschrift(z.id, e);
    ergebnis.hinterlegt += 1;
  }
  return ergebnis;
}

/** Abfrageschlüssel, die nach einer Änderung neu geladen werden */
export const ANSCHRIFT_ABFRAGEN = [['korrespondenzanschriften'], ['vertrags-empfaenger']] as const;
