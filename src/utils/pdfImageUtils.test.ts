/**
 * Fotos im Übergabeprotokoll (Abnahmeprüfung 30.11.2026): 1200 px bei JPEG 0,72 halten ~30 Fotos deutlich unter
 * 25 MB. Die Begründung der Werte steht an den Konstanten in pdfImageUtils.ts.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { JPEG_QUALITY, MAX_EDGE, zielMasse } from './pdfImageUtils';

describe('zielMasse', () => {
  it('verkleinert ein Handyfoto (4032 × 3024) auf 1200 px an der langen Kante', () => {
    expect(zielMasse(4032, 3024)).toEqual({ width: 1200, height: 900 });
    expect(zielMasse(3024, 4032)).toEqual({ width: 900, height: 1200 });
  });

  it('vergrößert kleine Bilder nicht und liefert nie 0 px', () => {
    expect(zielMasse(800, 600)).toEqual({ width: 800, height: 600 });
    expect(zielMasse(12000, 10)).toEqual({ width: 1200, height: 1 });
  });

  it('bleibt bei den begründeten Werten', () => {
    expect(MAX_EDGE).toBe(1200);
    expect(JPEG_QUALITY).toBe(0.72);
    // Glätten beim Verkleinern: weniger Treppen an Ziffern, weniger Rauschen im JPEG
    expect(readFileSync('src/utils/pdfImageUtils.ts', 'utf-8')).toMatch(/imageSmoothingQuality = "high"/);
  });
});
