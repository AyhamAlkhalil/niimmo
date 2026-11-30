/**
 * Aufräumen nach einem gescheiterten Eintrag in `dokumente` (Abnahmeprüfung 30.11.2026, Befund 3.7).
 *
 * Mehrere Wege laden erst die Datei in den Speicher und tragen sie dann in `dokumente` ein. Scheiterte der Eintrag,
 * wurde die Datei sofort entfernt — auch, wenn nur die Antwort des Servers verloren ging und die Zeile stand. Dann
 * zeigte das Dokument auf eine gelöschte Datei. Erst nachsehen, dann entfernen (so auch `legeVertragsdokumentAb`).
 */
import { supabase } from '@/integrations/supabase/client';
import type { Tables } from '@/integrations/supabase/types';

export type NachDokumentFehler =
  /** Die Zeile steht doch — nur die Antwort kam nicht an. Die Datei bleibt. */
  | { art: 'steht'; zeile: Tables<'dokumente'> }
  /** Keine Zeile; die Datei ist wieder entfernt. */
  | { art: 'entfernt' }
  /** Keine Zeile, aber die Datei ließ sich nicht entfernen (liegt unsichtbar im Speicher). */
  | { art: 'datei_liegt_noch' }
  /** Ob die Zeile steht, ließ sich nicht prüfen. Die Datei bleibt — lieber eine verwaiste Datei als ein Dokument ohne Datei. */
  | { art: 'unklar' };

export async function raeumeNachDokumentFehlerAuf(pfad: string): Promise<NachDokumentFehler> {
  const { data, error } = await supabase.from('dokumente').select('*').eq('pfad', pfad).limit(1);
  if (error) return { art: 'unklar' };
  if (data && data.length > 0) return { art: 'steht', zeile: data[0] };
  const { error: entfernFehler } = await supabase.storage.from('dokumente').remove([pfad]);
  return entfernFehler ? { art: 'datei_liegt_noch' } : { art: 'entfernt' };
}

/** Zusatz für die Fehlermeldung, wenn der Eintrag nicht steht. */
export function nachDokumentFehlerText(ergebnis: Exclude<NachDokumentFehler, { art: 'steht' }>): string {
  switch (ergebnis.art) {
    case 'unklar':
      return 'Ob der Eintrag doch angelegt wurde, ließ sich nicht prüfen — bitte die Seite neu laden und in den Dokumenten nachsehen, bevor du es noch einmal versuchst.';
    case 'datei_liegt_noch':
      return 'Die hochgeladene Datei ließ sich nicht wieder entfernen — bitte der Entwicklung melden.';
    case 'entfernt':
      return 'Die Datei wurde nicht gespeichert, bitte erneut versuchen.';
  }
}
