import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { getVertragsende } from "@/utils/contractUtils";
import { alleSeiten } from "@/utils/supabaseSeiten";
import type { ImmobilieOption, VertragOption } from "@/utils/zuordnungsvorschlaege";

/**
 * Ziele einer Zuordnung: Mietverträge (aktiv, gekündigt, beendet) und Objekte. Bis zum 17.12.2026 lud die Prüfmaske
 * nach dem Import beide Listen selbst; seitdem teilt sie die Abfragen mit „Zahlung aufteilen“ (gleiche Schlüssel,
 * gleiche Datenform — AssignPaymentDialog führt unter 'contracts-for-assignment' eine andere).
 */

interface VertragRoh {
  id: string;
  kaltmiete: number | null;
  betriebskosten: number | null;
  status: string | null;
  start_datum: string | null;
  ende_datum: string | null;
  kuendigungsdatum: string | null;
  einheiten: {
    etage: string | null;
    einheitentyp: string | null;
    immobilien: { id: string; name: string | null; adresse: string | null } | null;
  } | null;
  mietvertrag_mieter: Array<{ mieter: { vorname: string | null; nachname: string | null } | null }> | null;
}

export function useZuordnungsZiele(aktiv: boolean) {
  const vertraege = useQuery({
    queryKey: ["zuordnung-vertraege-auswahl"],
    queryFn: async (): Promise<VertragOption[]> => {
      // Seitenweise: PostgREST liefert still höchstens 1000 Zeilen, und beendete Verträge werden mehr (Review 17.12.2026)
      const data = await alleSeiten((von, bis, mitZaehlung) =>
        supabase
          .from("mietvertrag")
          .select(
            `id, kaltmiete, betriebskosten, status, start_datum, ende_datum, kuendigungsdatum,
             einheiten!inner (etage, einheitentyp, immobilien!inner (id, name, adresse)),
             mietvertrag_mieter (mieter (vorname, nachname))`,
            { count: mitZaehlung ? "exact" : undefined }
          )
          .in("status", ["aktiv", "gekuendigt", "beendet"])
          .order("id")
          .range(von, bis)
      );
      return (data as unknown as VertragRoh[]).map((c) => {
        const mieter =
          c.mietvertrag_mieter
            ?.map((mm) => `${mm.mieter?.vorname ?? ""} ${mm.mieter?.nachname ?? ""}`.trim())
            .filter(Boolean)
            .join(", ") || "Unbekannt";
        const immobilie = c.einheiten?.immobilien;
        return {
          id: c.id,
          mieter,
          objekt: [immobilie?.name, c.einheiten?.etage].filter(Boolean).join(" · ") || "Unbekannt",
          adresse: immobilie?.adresse ?? "",
          gesamtmiete: (c.kaltmiete ?? 0) + (c.betriebskosten ?? 0),
          beginn: c.start_datum,
          ende: getVertragsende(c),
          status: c.status ?? undefined,
          objektId: immobilie?.id ?? null,
        };
      });
    },
    enabled: aktiv,
    staleTime: 60 * 1000,
  });

  const immobilien = useQuery({
    queryKey: ["immobilien-for-assignment"],
    queryFn: async (): Promise<ImmobilieOption[]> => {
      const data = await alleSeiten((von, bis, mitZaehlung) =>
        supabase
          .from("immobilien")
          .select("id, name, adresse", { count: mitZaehlung ? "exact" : undefined })
          .order("name")
          .order("id")
          .range(von, bis)
      );
      return data.map((i) => ({ id: i.id, name: i.name ?? "", adresse: i.adresse ?? "" }));
    },
    enabled: aktiv,
    staleTime: 60 * 1000,
  });

  return { vertraege, immobilien };
}
