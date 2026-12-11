// Satz der Betriebskostenabrechnung seit 11.12.2026 in supabase/functions/_shared/nebenkostenAbrechnungSchreiben.ts (der
// MCP-Server setzt dieselbe Abrechnung für Claude). Hier nur jsPDF und das Logo der App.
import { jsPDF } from 'jspdf';
import {
  nebenkostenAbrechnungSetzen,
  type AbrechnungsPdf,
  type NebenkostenAbrechnungPdfData,
} from '../../supabase/functions/_shared/nebenkostenAbrechnungSchreiben.ts';

export * from '../../supabase/functions/_shared/nebenkostenAbrechnungSchreiben.ts';

let logoCache: string | null = null;

async function loadLogo(): Promise<string | null> {
  if (logoCache) return logoCache;
  try {
    const res = await fetch('/nilimmo-logo.png');
    const blob = await res.blob();
    return new Promise(resolve => {
      const r = new FileReader();
      r.onloadend = () => { logoCache = r.result as string; resolve(logoCache); };
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function generateNebenkostenAbrechnungPdf(
  data: NebenkostenAbrechnungPdfData
): Promise<Blob> {
  const doc = new jsPDF('p', 'mm', 'a4') as unknown as AbrechnungsPdf;
  const logo = await loadLogo();
  return nebenkostenAbrechnungSetzen(data, { neuesPdf: () => doc, logo });
}
