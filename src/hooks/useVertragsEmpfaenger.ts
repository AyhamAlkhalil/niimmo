import { useQuery } from "@tanstack/react-query";
import { ladeKorrespondenzanschriften, ladeVertragsEmpfaenger } from "@/services/korrespondenzanschriftService";
import { kalendertag } from "@/utils/korrespondenzanschrift";

/**
 * Empfängeranschrift eines Schreibens an die Mieter eines Vertrags (17.12.2026): Korrespondenzanschrift am Briefdatum,
 * sonst die Mietsache; nach Auszug ohne neue Anschrift mit Hinweis. `stichtag` ist das Briefdatum (JJJJ-MM-TT).
 */
export function useVertragsEmpfaenger(vertragId: string | null | undefined, stichtag: string = kalendertag(), enabled = true) {
  return useQuery({
    queryKey: ["vertrags-empfaenger", vertragId, stichtag],
    queryFn: () => ladeVertragsEmpfaenger(vertragId!, stichtag),
    enabled: !!vertragId && enabled,
  });
}

/** Alle Korrespondenzanschriften der genannten Mieter, jüngste zuerst */
export function useKorrespondenzanschriften(mieterIds: readonly string[], enabled = true) {
  const ids = [...new Set(mieterIds.filter(Boolean))].sort();
  return useQuery({
    queryKey: ["korrespondenzanschriften", ids.join(",")],
    queryFn: () => ladeKorrespondenzanschriften(ids),
    enabled: enabled && ids.length > 0,
  });
}
