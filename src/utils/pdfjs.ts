/**
 * Zentraler Zugang zu PDF.js.
 *
 * Warum: pdfjs-dist 4 liefert nur noch `.mjs`-Dateien. Die frueher eingetragenen
 * Worker-Pfade waren beide tot — `pdfjs-dist/legacy/build/pdf.worker.min.js` wurde
 * von Vite nicht aufgeloest und landete als 404 unter /assets/..., und
 * cdnjs .../4.0.379/pdf.worker.min.js gibt es ebenfalls nicht (nur .mjs).
 * Ohne Worker scheitert `getDocument()`; im Vertragsupload sah das aus wie
 * "Kein verwertbarer Inhalt im Dokument gefunden" (geprueft am 22.09.2026).
 *
 * Der Worker wird deshalb per `?url` mitgebaut und same-origin ausgeliefert.
 *
 * Sicherheit (Abnahmepruefung 30.11.2026, Befund 4.1): PDF.js bis 4.2.66 fuehrte mit einem
 * praeparierten Schriftbefehl beliebiges Script aus (CVE-2024-4367). Ein solches PDF kann von
 * Mietern, Bewerbern oder ueber den MCP-Upload kommen und haette beim Oeffnen der Vorschau das
 * Anmelde-Token aus dem Browser gelesen. Seitdem: pdfjs-dist >= 4.10.38 und jedes `getDocument`
 * laeuft ueber `sichereLadeoptionen` (isEvalSupported: false) — auch wenn ein Aufrufer es vergisst.
 */
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

/** Was `getDocument` annimmt: Adresse, Bytes oder ein Objekt mit Ladeoptionen */
export type PdfQuelle = string | URL | ArrayBuffer | ArrayBufferView | Record<string, unknown>;

/**
 * Ladeoptionen mit fest abgeschaltetem `eval`/`new Function` in PDF.js. Die Sperre steht zuletzt,
 * damit kein Aufrufer sie überschreiben kann. Adresse und Bytes bildet sie wie PDF.js selbst auf
 * `{ url }` bzw. `{ data }` ab.
 */
export function sichereLadeoptionen(quelle: PdfQuelle): Record<string, unknown> & { isEvalSupported: false } {
  let optionen: Record<string, unknown>;
  if (typeof quelle === 'string' || quelle instanceof URL) optionen = { url: quelle };
  else if (quelle instanceof ArrayBuffer || ArrayBuffer.isView(quelle)) optionen = { data: quelle };
  else optionen = { ...quelle };
  return { ...optionen, isEvalSupported: false };
}

let pdfjsPromise: Promise<any> | null = null;

export async function ladePdfjs(): Promise<any> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs')
      .then((pdfjsLib: any) => {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
        // getDocument nur noch mit sicheren Optionen (siehe Kopf); der Rest der Bibliothek bleibt unverändert
        return { ...pdfjsLib, getDocument: (quelle: PdfQuelle) => pdfjsLib.getDocument(sichereLadeoptionen(quelle)) };
      })
      .catch((fehler) => {
        // Ein abgebrochener Chunk-Download (Mobilnetz) darf nicht bis zum
        // Neuladen der Seite jede weitere Vorschau scheitern lassen
        pdfjsPromise = null;
        throw fehler;
      });
  }
  return pdfjsPromise;
}
