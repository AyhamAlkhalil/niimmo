// Das Mahnschreiben liegt seit 06.12.2026 in supabase/functions/_shared/mahnungSchreiben.ts (MCP-Server setzt es ebenso)
import { mahnungSetzen, type MahnungPdfData } from '../../supabase/functions/_shared/mahnungSchreiben.ts';
import { briefMittel } from './pdf/briefbogen';

export * from '../../supabase/functions/_shared/mahnungSchreiben.ts';

export async function generateMahnungPdf(data: MahnungPdfData): Promise<Blob> {
  return mahnungSetzen(data, await briefMittel());
}
