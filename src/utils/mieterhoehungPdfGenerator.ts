// Das Erhöhungsverlangen liegt seit 06.12.2026 in supabase/functions/_shared/mieterhoehungSchreiben.ts (MCP-Server setzt es ebenso)
import { mieterhoehungSetzen, type MieterhoehungPdfData } from '../../supabase/functions/_shared/mieterhoehungSchreiben.ts';
import type { Schreibvorlage } from '../../supabase/functions/_shared/schreibvorlage.ts';
import { briefMittel } from './pdf/briefbogen';

export * from '../../supabase/functions/_shared/mieterhoehungSchreiben.ts';

/** Verweigert das PDF, wenn Pflichtangaben nach § 558a BGB fehlen (pruefeErhoehungsdaten) */
export async function generateMieterhoehungPdf(data: MieterhoehungPdfData, vorlage: Schreibvorlage): Promise<Blob> {
  return mieterhoehungSetzen(data, await briefMittel(), { vorlage });
}
