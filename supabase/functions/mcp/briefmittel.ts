// jsPDF und Briefbilder für die Schreiben des MCP-Servers (06.12.2026). Nur index.ts importiert diese Datei: Vitest lädt
// server.ts und die Werkzeuge, kennt aber keine npm:-Angaben. jsPDF steht auf derselben Version wie in der App
// (package-lock.json), damit Server und App dieselben Bytes setzen (unter Deno am 06.12.2026 byteweise gleich geprüft).

import { BRIEFBILDER_PFADE, istBildSignatur, type Briefbilder, type BriefMittel, type PdfDokument } from '../_shared/briefbogen.ts';

/** Die App liefert die Bilder unter public/brief aus; APP_URL ist auch die Basis des Passwort-Links */
const APP_URL = (Deno.env.get('APP_URL') ?? 'https://dashboard.niimmo.de').replace(/\/+$/, '');
const BILD_FRIST_MS = 5000;

/** Je Instanz einmal geladen; ein Bild, das nicht kam, wird beim nächsten Schreiben erneut versucht */
const bilder = new Map<keyof Briefbilder, string>();
// deno-lint-ignore no-explicit-any
let jsPdfKlasse: any = null;

function base64(bytes: Uint8Array): string {
  let binaer = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binaer += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binaer);
}

async function ladeBild(art: keyof Briefbilder): Promise<string | null> {
  const vorhanden = bilder.get(art);
  if (vorhanden) return vorhanden;
  try {
    const res = await fetch(`${APP_URL}${BRIEFBILDER_PFADE[art]}`, { signal: AbortSignal.timeout(BILD_FRIST_MS) });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!istBildSignatur(bytes)) return null;
    const daten = `data:${bytes[0] === 0x89 ? 'image/png' : 'image/jpeg'};base64,${base64(bytes)}`;
    bilder.set(art, daten);
    return daten;
  } catch (e) {
    console.error('[mcp] Briefbild nicht geladen:', art, e instanceof Error ? e.message : String(e));
    return null;
  }
}

/** Fehlt ein Bild, bleibt die Stelle leer — wie in der App entsteht das Schreiben trotzdem */
export async function ladeBriefMittel(): Promise<BriefMittel> {
  if (!jsPdfKlasse) jsPdfKlasse = (await import('npm:jspdf@4.2.1')).jsPDF;
  const [logo, ihk, creditreform] = await Promise.all([ladeBild('logo'), ladeBild('ihk'), ladeBild('creditreform')]);
  return {
    neuesPdf: () => new jsPdfKlasse('p', 'mm', 'a4') as PdfDokument,
    bilder: { logo, ihk, creditreform },
  };
}
