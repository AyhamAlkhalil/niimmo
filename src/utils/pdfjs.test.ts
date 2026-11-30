import { describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Abnahmeprüfung 30.11.2026, Befund 4.1 (CVE-2024-4367): Jedes PDF, das die App öffnet, läuft über
 * `ladePdfjs()`; dessen `getDocument` schaltet `isEvalSupported` fest ab.
 */
const pdfjsAttrappe = vi.hoisted(() => ({
  getDocument: vi.fn((optionen: unknown) => ({ optionen })),
  GlobalWorkerOptions: { workerSrc: '' },
  version: 'attrappe',
}));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => pdfjsAttrappe);

import { ladePdfjs, sichereLadeoptionen } from './pdfjs';

describe('sichereLadeoptionen', () => {
  it('schaltet eval ab, auch wenn der Aufrufer es einschaltet', () => {
    expect(sichereLadeoptionen({ data: new Uint8Array([1]), isEvalSupported: true, disableRange: true })).toEqual({
      data: new Uint8Array([1]),
      isEvalSupported: false,
      disableRange: true,
    });
  });

  it('bildet Adresse und Bytes wie PDF.js auf url bzw. data ab', () => {
    const bytes = new Uint8Array([37, 80, 68, 70]);
    expect(sichereLadeoptionen('https://beispiel.invalid/a.pdf')).toEqual({ url: 'https://beispiel.invalid/a.pdf', isEvalSupported: false });
    expect(sichereLadeoptionen(bytes)).toEqual({ data: bytes, isEvalSupported: false });
    expect(sichereLadeoptionen(bytes.buffer)).toEqual({ data: bytes.buffer, isEvalSupported: false });
  });

  it('verändert die übergebenen Optionen nicht', () => {
    const optionen = { data: new Uint8Array([1]), isEvalSupported: true };
    sichereLadeoptionen(optionen);
    expect(optionen.isEvalSupported).toBe(true);
  });
});

describe('ladePdfjs', () => {
  it('reicht jedes getDocument mit isEvalSupported: false durch und setzt den Worker', async () => {
    const pdfjs = await ladePdfjs();
    pdfjs.getDocument({ data: new Uint8Array([1]), isEvalSupported: true });
    expect(pdfjsAttrappe.getDocument).toHaveBeenLastCalledWith({ data: new Uint8Array([1]), isEvalSupported: false });
    expect(pdfjsAttrappe.GlobalWorkerOptions.workerSrc).not.toBe('');
    // Der Rest der Bibliothek bleibt erreichbar
    expect(pdfjs.version).toBe('attrappe');
    expect(pdfjs.GlobalWorkerOptions).toBe(pdfjsAttrappe.GlobalWorkerOptions);
  });
});

function quelldateien(ordner: string): string[] {
  return readdirSync(ordner).flatMap((name) => {
    const pfad = join(ordner, name);
    if (statSync(pfad).isDirectory()) return quelldateien(pfad);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !/\.d\.ts$/.test(name) ? [pfad] : [];
  });
}

describe('PDF.js-Zugang', () => {
  it('lädt PDF.js nur über utils/pdfjs.ts', () => {
    const direkt = quelldateien('src').filter(
      (datei) => !datei.endsWith(join('utils', 'pdfjs.ts')) && /['"]pdfjs-dist[/'"]/.test(readFileSync(datei, 'utf-8')),
    );
    expect(direkt).toEqual([]);
  });

  it('nutzt eine PDF.js-Fassung ohne CVE-2024-4367 (ab 4.2.67)', () => {
    const fassung = (text: string) => text.replace(/^[^\d]*/, '').split('.').map(Number);
    const mindestens = (v: number[], soll: number[]) => {
      for (let i = 0; i < soll.length; i++) if ((v[i] ?? 0) !== soll[i]) return (v[i] ?? 0) > soll[i];
      return true;
    };
    const paket = JSON.parse(readFileSync('package.json', 'utf-8'));
    const installiert = JSON.parse(readFileSync('node_modules/pdfjs-dist/package.json', 'utf-8'));
    expect(mindestens(fassung(paket.dependencies['pdfjs-dist']), [4, 2, 67])).toBe(true);
    expect(mindestens(fassung(installiert.version), [4, 2, 67])).toBe(true);
  });
});
