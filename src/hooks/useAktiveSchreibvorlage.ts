import { useQuery } from '@tanstack/react-query';

import { type GeladeneVorlage, ladeAktiveVorlage } from '@/services/schreibvorlagen';
import { type VorlagenKatalog, VorlagenFehler } from '../../supabase/functions/_shared/schreibvorlage.ts';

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

/** Liegt es an der Schreibvorlage, nennt ihr Fehler Stelle und Grund; sonst der allgemeine Text des Dialogs */
export function vorschauFehlerText(fehler: unknown, sonst: string): string {
  return fehler instanceof VorlagenFehler ? fehler.message : sonst;
}

/**
 * Stand einer PDF-Vorschau: Eingaben und Version der Schreibvorlage (aktive Fassungen sind unveränderlich). Gespeichert
 * und versendet wird nur, was dazu passt — auch wenn über Claude inzwischen eine neue Fassung aktiv wurde.
 */
export function vorschauStand(daten: unknown, vorlage: GeladeneVorlage | undefined): string {
  return JSON.stringify([daten, vorlage?.version ?? null]);
}
