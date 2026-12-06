import { useQuery } from '@tanstack/react-query';

import { ladeAktivesGeruest } from '@/services/vertragsgeruest';

export const AKTIVES_GERUEST_SCHLUESSEL = ['vertragsgeruest', 'aktiv'] as const;

/**
 * Das aktive Vertragsgerüst für Erstellung und Vorschau des Mietvertrags (06.12.2026). Bei jedem Öffnen frisch,
 * damit eine eben über Claude aktivierte Fassung sofort gilt.
 */
export function useAktivesVertragsgeruest(aktiv = true) {
  return useQuery({
    queryKey: AKTIVES_GERUEST_SCHLUESSEL,
    queryFn: ladeAktivesGeruest,
    enabled: aktiv,
    staleTime: 0,
    retry: 1,
  });
}
