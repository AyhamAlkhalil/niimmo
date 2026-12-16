// Satz der Betriebskostenabrechnung seit 11.12.2026 in supabase/functions/_shared/nebenkostenAbrechnungSchreiben.ts (der
// MCP-Server setzt dieselbe Abrechnung für Claude). Seit 16.12.2026 auf dem Briefbogen der übrigen Schreiben und nach
// der aktiven Schreibvorlage (Tabelle schreibvorlagen); hier nur jsPDF und die Bilder der App.
import {
  nebenkostenAbrechnungSetzen,
  type AbrechnungsSatz,
  type NebenkostenAbrechnungPdfData,
} from '../../supabase/functions/_shared/nebenkostenAbrechnungSchreiben.ts';
import { briefMittel } from './pdf/briefbogen';

export * from '../../supabase/functions/_shared/nebenkostenAbrechnungSchreiben.ts';

export async function generateNebenkostenAbrechnungPdf(
  data: NebenkostenAbrechnungPdfData,
  satz: AbrechnungsSatz,
): Promise<Blob> {
  return nebenkostenAbrechnungSetzen(data, await briefMittel(), satz);
}
