/**
 * Schreibvorlagen (16.12.2026): Der Wortlaut der Schreiben und Mails steht versioniert in `schreibvorlagen`
 * (Migrationen 20261216100000, 20261219100000). Bearbeitet wird über Claude (Konnektor, Werkzeuge schreibvorlage_*); die
 * App druckt die aktive Fassung. Format und Prüfung: supabase/functions/_shared/schreibvorlage.ts.
 */
import { supabase } from '@/integrations/supabase/client';
import type { VorlagenKatalog } from '../../supabase/functions/_shared/schreibvorlage.ts';
import { type GeladeneVorlage, ladeAktiveVorlageVon } from '../../supabase/functions/_shared/vorlageLaden.ts';

export type { GeladeneVorlage };

/**
 * Die aktive Fassung einer Vorlage, geprüft gegen ihren Katalog. Ohne aktive Fassung oder mit Prüffehlern wird nicht
 * gedruckt — der Fehler nennt den Grund, statt still auf einen Text im Code zurückzufallen.
 */
export function ladeAktiveVorlage(schluessel: string, katalog: VorlagenKatalog): Promise<GeladeneVorlage> {
  return ladeAktiveVorlageVon(supabase, schluessel, katalog);
}
