/**
 * Briefbogen der Schreiben (Mahnung, Mieterhöhung, Kündigung, Bestätigung). Der Satz liegt seit 06.12.2026 in
 * supabase/functions/_shared/briefbogen.ts, damit der MCP-Server dieselben Schreiben erzeugt; hier bleibt, was
 * den Browser braucht: die Bilder aus public/ laden und jsPDF bereitstellen.
 */
import { jsPDF } from 'jspdf';
import { BRIEFBILDER_PFADE, istBildSignatur, type BriefMittel, type Briefbilder } from '../../../supabase/functions/_shared/briefbogen.ts';

export {
  anredeZeilen,
  beginneBrief,
  BRIEFBILDER_PFADE,
  druckBreite,
  freitextBloecke,
  geschuetzt,
} from '../../../supabase/functions/_shared/briefbogen.ts';
export type { Brief, Briefbilder, Briefkopf, BriefMittel, PdfDokument } from '../../../supabase/functions/_shared/briefbogen.ts';

const bildCache = new Map<string, string>();

/** Bild aus public/ als Data-URL; null, wenn es fehlt oder kein PNG/JPEG ist (in Node immer). */
export async function ladeBild(pfad: string): Promise<string | null> {
  const vorhanden = bildCache.get(pfad);
  if (vorhanden) return vorhanden;
  try {
    const res = await fetch(pfad);
    if (!res.ok) return null;
    const blob = await res.blob();
    // Eine SPA-Weiterleitung liefert für fehlende Dateien index.html mit 200. Geprüft wird die Signatur (PNG, JPEG),
    // nicht der Content-Type — den setzt nicht jeder Server richtig.
    if (!istBildSignatur(new Uint8Array(await blob.slice(0, 2).arrayBuffer()))) return null;
    const daten = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    if (daten) bildCache.set(pfad, daten);
    return daten;
  } catch {
    return null;
  }
}

/** Fehlt ein Bild, bleibt die Stelle leer — das Schreiben entsteht trotzdem. */
export async function ladeBriefbilder(): Promise<Briefbilder> {
  const [logo, ihk, creditreform] = await Promise.all([
    ladeBild(BRIEFBILDER_PFADE.logo),
    ladeBild(BRIEFBILDER_PFADE.ihk),
    ladeBild(BRIEFBILDER_PFADE.creditreform),
  ]);
  return { logo, ihk, creditreform };
}

/** jsPDF und die Bilder für die Generatoren in _shared */
export async function briefMittel(): Promise<BriefMittel> {
  return { neuesPdf: () => new jsPDF('p', 'mm', 'a4'), bilder: await ladeBriefbilder() };
}
