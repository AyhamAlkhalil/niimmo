/**
 * Lädt alles, was für die Vertragserzeugung nötig ist, und bringt es in die
 * Form, die der Generator erwartet. Die Umrechnung selbst steht in
 * `utils/mietvertrag/datenAusDb.ts` — der Vertragsentwurf nutzt dieselbe.
 */
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { vertragsDaten } from '@/utils/mietvertrag/datenAusDb';
import type { MietvertragDaten } from '@/utils/mietvertrag/typen';

/**
 * Die Vertragsdaten plus die Mieter-IDs in derselben Reihenfolge wie `mieter` (Abnahmeprüfung 30.11.2026, 3.6):
 * Der Dialog schreibt geänderte Anschrift und Ausweisnummer über diese IDs zurück, nicht über eine zweite Abfrage.
 */
export type MietvertragPdfDaten = MietvertragDaten & { mieterIds: string[] };

export function useMietvertragPdfDaten(vertragId: string | null, aktiv: boolean) {
  return useQuery({
    queryKey: ['mietvertrag-pdf-daten', vertragId],
    enabled: aktiv && !!vertragId,
    queryFn: async (): Promise<MietvertragPdfDaten> => {
      const { data: vertrag, error: vertragError } = await supabase
        .from('mietvertrag')
        .select('*')
        .eq('id', vertragId!)
        .single();
      if (vertragError) throw vertragError;

      const { data: einheit, error: einheitError } = await supabase
        .from('einheiten')
        .select('*')
        .eq('id', vertrag.einheit_id)
        .single();
      if (einheitError) throw einheitError;

      const { data: immobilie, error: immobilieError } = await supabase
        .from('immobilien')
        .select('*')
        .eq('id', einheit.immobilie_id!)
        .single();
      if (immobilieError) throw immobilieError;

      // Vermieter: der am Objekt hinterlegte, sonst der Standardvermieter
      const vermieterQuery = immobilie.vermieter_id
        ? supabase.from('vermieter').select('*').eq('id', immobilie.vermieter_id).maybeSingle()
        : supabase.from('vermieter').select('*').eq('ist_standard', true).maybeSingle();
      const { data: vermieter, error: vermieterError } = await vermieterQuery;
      if (vermieterError) throw vermieterError;

      // Zweiter Sortierschlüssel: Alle Mehrpersonenverträge haben live position [1, 1] (30.11.2026) — ohne ihn
      // wechselte die Reihenfolge der Mieter zwischen zwei Abfragen
      const { data: mieterRows, error: mieterError } = await supabase
        .from('mietvertrag_mieter')
        .select('rolle, position, mieter_id, mieter:mieter_id (*)')
        .eq('mietvertrag_id', vertragId!)
        .order('position')
        .order('mieter_id');
      if (mieterError) throw mieterError;
      const mieter = (mieterRows ?? []).map(r => r.mieter).filter((m): m is NonNullable<typeof m> => !!m);

      // Beide Abfragen liefen bis zum 28.10.2026 ohne Fehlerprüfung: Scheiterte die erste, galten alle
      // BetrKV-Positionen als „nicht umgelegt", und MietvertragErstellungModal speicherte diesen
      // Schnappschuss mit dem Vertrag. Ein Fehler macht die Abfrage jetzt fehlerhaft — ohne Daten
      // zeigt der Dialog nur die Fehlermeldung, gedruckt oder gespeichert wird nichts.
      const { data: nebenkostenarten, error: nebenkostenError } = await supabase
        .from('nebenkostenarten')
        .select('name, verteilerschluessel_art, ist_umlagefaehig')
        .eq('immobilie_id', immobilie.id);
      if (nebenkostenError) throw nebenkostenError;

      const { data: nebenobjektRows, error: nebenobjektError } = await supabase
        .from('mietvertrag_einheiten')
        .select('teilmiete, einheit:einheit_id (bezeichnung, etage)')
        .eq('mietvertrag_id', vertragId!)
        .eq('rolle', 'nebenobjekt');
      if (nebenobjektError) throw nebenobjektError;

      const daten = vertragsDaten({
        vertrag,
        einheit,
        immobilie,
        vermieter,
        mieter,
        nebenkostenarten: nebenkostenarten ?? [],
        nebenobjekte: (nebenobjektRows ?? []).map(n => ({
          teilmiete: n.teilmiete,
          bezeichnung: n.einheit?.bezeichnung ?? null,
          etage: n.einheit?.etage ?? null,
        })),
      });
      return { ...daten, mieterIds: mieter.map(m => m.id) };
    },
  });
}
