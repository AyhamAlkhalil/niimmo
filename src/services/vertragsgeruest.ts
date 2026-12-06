/**
 * Vertragsgerüst (06.12.2026): Der Text des Wohnraum-Mietvertrags steht versioniert in `mietvertrag_gerueste`
 * (Migration 20261206100000). Der Generator druckt immer das aktive Gerüst; bearbeitet wird es über Claude
 * (Konnektor, Werkzeuge vertragsgeruest_*), in der App wird es angesehen, aktiviert oder ein Entwurf verworfen.
 * Format und Prüfung: supabase/functions/_shared/mietvertragGeruest.ts.
 */
import { supabase } from '@/integrations/supabase/client';
import { pruefeGeruest, type Vertragsgeruest } from '../../supabase/functions/_shared/mietvertragGeruest.ts';

export type GeruestStatus = 'entwurf' | 'aktiv' | 'abgeloest';

export interface GeruestFassung {
  id: string;
  version: number;
  status: GeruestStatus;
  notiz: string | null;
  basis_version: number | null;
  kanal: string;
  created_at: string;
  updated_at: string;
  aktiviert_am: string | null;
}

export interface GeladenesGeruest {
  id: string;
  version: number;
  status: GeruestStatus;
  geruest: Vertragsgeruest;
}

const SPALTEN = 'id, version, status, notiz, basis_version, kanal, created_at, updated_at, aktiviert_am';

/** Kennung der Fassung am Vertrag (`mietvertrag.vorlage_version`) und im Protokoll; vorher „wohnraum-2026.3“ */
export function geruestVorlageVersion(version: number): string {
  return `geruest-v${version}`;
}

/** Alle Fassungen ohne Inhalt, neueste zuerst */
export async function ladeGeruestFassungen(): Promise<GeruestFassung[]> {
  const { data, error } = await supabase
    .from('mietvertrag_gerueste')
    .select(SPALTEN)
    .order('version', { ascending: false })
    .range(0, 499);
  if (error) throw new Error(error.message);
  return (data ?? []) as GeruestFassung[];
}

/**
 * Eine Fassung mit Inhalt, geprüft. Ein Gerüst, das die Prüfung nicht besteht, wird nicht gedruckt — der Fehler
 * nennt die ersten Befunde, statt still auf einen eingebauten Text zurückzufallen.
 */
async function ladeFassung(filter: { status: 'aktiv' } | { version: number }): Promise<GeladenesGeruest | null> {
  let abfrage = supabase.from('mietvertrag_gerueste').select('id, version, status, inhalt');
  abfrage = 'status' in filter ? abfrage.eq('status', filter.status) : abfrage.eq('version', filter.version);
  const { data, error } = await abfrage.maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const pruefung = pruefeGeruest(data.inhalt);
  if (pruefung.fehler.length > 0) {
    const mehr = pruefung.fehler.length > 3 ? ` (und ${pruefung.fehler.length - 3} weitere)` : '';
    throw new Error(`Das Vertragsgerüst Version ${data.version} ist fehlerhaft: ${pruefung.fehler.slice(0, 3).join(' ')}${mehr}`);
  }
  return { id: data.id, version: data.version, status: data.status as GeruestStatus, geruest: data.inhalt as unknown as Vertragsgeruest };
}

/** Das Gerüst, nach dem Verträge erzeugt werden. Fehlt es, wird kein Vertrag erzeugt. */
export async function ladeAktivesGeruest(): Promise<GeladenesGeruest> {
  const g = await ladeFassung({ status: 'aktiv' });
  if (!g) throw new Error('Es ist kein Vertragsgerüst aktiv. Bitte unter Verwaltung → Mietvertragsvorlage eine Fassung aktivieren.');
  return g;
}

export async function ladeGeruestFassung(version: number): Promise<GeladenesGeruest> {
  const g = await ladeFassung({ version });
  if (!g) throw new Error(`Version ${version} des Vertragsgerüsts gibt es nicht.`);
  return g;
}

/**
 * Macht den offenen Entwurf zur aktiven Fassung; die bisherige wird abgelöst. `stand` ist das updated_at, das der
 * Nutzer gesehen hat — wurde der Entwurf seitdem geändert (etwa von Claude), lehnt die Datenbank ab.
 */
export async function aktiviereGeruestEntwurf(version: number, stand: string): Promise<{ version: number; abgeloest: number | null }> {
  // Ein Entwurf, der die Prüfung nicht besteht, wird nicht aktiv — sonst wäre „Mietvertrag erstellen“ gesperrt
  await ladeGeruestFassung(version);
  const { data, error } = await supabase.rpc('mietvertrag_geruest_aktivieren', { p_version: version, p_stand: stand });
  if (error) throw new Error(error.message);
  const e = data as { version: number; abgeloest: number | null };
  return { version: e.version, abgeloest: e.abgeloest ?? null };
}

/** Verwirft den offenen Entwurf. Aktive und abgelöste Fassungen bleiben (RLS und Trigger). */
export async function verwerfeGeruestEntwurf(id: string): Promise<void> {
  const { data, error } = await supabase
    .from('mietvertrag_gerueste')
    .delete()
    .eq('id', id)
    .eq('status', 'entwurf')
    .select('id');
  if (error) throw new Error(error.message);
  // RLS verweigert still mit 0 Zeilen
  if (!data || data.length === 0) throw new Error('Der Entwurf ließ sich nicht verwerfen — er ist schon aktiv oder verworfen.');
}
