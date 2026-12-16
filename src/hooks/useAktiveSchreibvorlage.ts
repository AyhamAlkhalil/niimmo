import { useQuery } from '@tanstack/react-query';

import { ladeAktiveVorlage } from '@/services/schreibvorlagen';
import type { VorlagenKatalog } from '../../supabase/functions/_shared/schreibvorlage.ts';

/**
 * Die aktive Fassung einer Schreibvorlage (16.12.2026). Immer frisch geladen, damit eine eben über Claude aktivierte
 * Fassung sofort gilt.
 */
export function useAktiveSchreibvorlage(schluessel: string, katalog: VorlagenKatalog, aktiv = true) {
  return useQuery({
    queryKey: ['schreibvorlage', 'aktiv', schluessel],
    queryFn: () => ladeAktiveVorlage(schluessel, katalog),
    enabled: aktiv,
    staleTime: 0,
    retry: 1,
  });
}
