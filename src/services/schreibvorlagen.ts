/**
 * Schreibvorlagen (16.12.2026): Der Text der Betriebskostenabrechnung steht versioniert in `schreibvorlagen`
 * (Migration 20261216100000). Bearbeitet wird über Claude (Konnektor, Werkzeuge schreibvorlage_*); die App druckt die
 * aktive Fassung. Format und Prüfung: supabase/functions/_shared/schreibvorlage.ts.
 */
import { supabase } from '@/integrations/supabase/client';
import { pruefeVorlage, type Schreibvorlage, type VorlagenKatalog } from '../../supabase/functions/_shared/schreibvorlage.ts';

export interface GeladeneVorlage {
  version: number;
  vorlage: Schreibvorlage;
}

/**
 * Die aktive Fassung einer Vorlage, geprüft gegen ihren Katalog. Ohne aktive Fassung oder mit Prüffehlern wird nicht
 * gedruckt — der Fehler nennt den Grund, statt still auf einen Text im Code zurückzufallen.
 */
export async function ladeAktiveVorlage(schluessel: string, katalog: VorlagenKatalog): Promise<GeladeneVorlage> {
  const { data, error } = await supabase
    .from('schreibvorlagen')
    .select('version, inhalt')
    .eq('schluessel', schluessel)
    .eq('status', 'aktiv')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error(`Für „${katalog.titel}“ ist keine Vorlage aktiv.`);
  const pruefung = pruefeVorlage(data.inhalt, katalog);
  if (pruefung.fehler.length > 0) {
    throw new Error(`Die aktive Vorlage „${katalog.titel}“ (Version ${data.version}) ist fehlerhaft: ${pruefung.fehler.slice(0, 3).join(' ')}`);
  }
  return { version: data.version, vorlage: data.inhalt as unknown as Schreibvorlage };
}
