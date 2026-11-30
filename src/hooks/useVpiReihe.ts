import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { vpiReiheAusMarktdaten, type VpiReiheDaten } from "@/utils/indexmiete";

/** Query-Key; DashboardStats invalidiert ihn nach einer VPI-Korrektur. */
export const VPI_REIHE_KEY = ["vpi-reihe"] as const;

/**
 * Die Monatsreihe des Verbraucherpreisindex aus marktdaten (seit 30.11.2026 ab 01/2000 vollständig, fetch-marktdaten).
 * Zwölf Zeilen je Jahr: range(0, 999) reicht bis 2083, ohne dass PostgREST still abschneidet.
 */
export function useVpiReihe(enabled = true) {
  return useQuery({
    queryKey: VPI_REIHE_KEY,
    enabled,
    staleTime: 1000 * 60 * 30,
    queryFn: async (): Promise<VpiReiheDaten> => {
      const { data, error } = await supabase
        .from("marktdaten")
        .select("stichtag, wert, quelle")
        .eq("typ", "vpi")
        .order("stichtag", { ascending: true })
        .range(0, 999);
      if (error) throw error;
      return vpiReiheAusMarktdaten(data ?? []);
    },
  });
}
