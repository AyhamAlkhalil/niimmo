import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ZAHLUNGS_ANSICHTEN, zahlungenInvalidieren } from './zahlungenInvalidieren';
import { ZAHLUNG_VERALTET_MELDUNG, pruefeEineZahlungGeaendert } from './zahlungAendern';

/** Alle .ts/.tsx unter src/ außer Tests. */
function quellen(ordner = 'src'): string[] {
  return readdirSync(ordner).flatMap((name) => {
    const pfad = join(ordner, name);
    if (statSync(pfad).isDirectory()) return quellen(pfad);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [pfad] : [];
  });
}

describe('zahlungenInvalidieren (Abnahmeprüfung 30.11.2026, 3.8)', () => {
  it('invalidiert jeden Schlüssel der Liste als Präfix', async () => {
    const aufrufe: unknown[] = [];
    await zahlungenInvalidieren({ invalidateQueries: (f: { queryKey: unknown }) => (aufrufe.push(f.queryKey), Promise.resolve()) } as never);
    expect(aufrufe).toEqual(ZAHLUNGS_ANSICHTEN.map((k) => [...k]));
  });

  it('läuft weiter, wenn eine Ansicht scheitert', async () => {
    let n = 0;
    await expect(
      zahlungenInvalidieren({ invalidateQueries: () => (n++ === 0 ? Promise.reject(new Error('x')) : Promise.resolve()) } as never)
    ).resolves.toBeDefined();
    expect(n).toBe(ZAHLUNGS_ANSICHTEN.length);
  });

  it('nennt nur Schlüssel, die eine Abfrage wirklich vergibt', () => {
    // Bis zum 30.11.2026 invalidierten Zuordnung und Aufteilung 'zahlungen', 'immobilien-zahlungen' und
    // 'mietvertrag-details' — keine Abfrage trägt sie
    const code = quellen()
      .filter((p) => !p.endsWith('zahlungenInvalidieren.ts'))
      .map((p) => readFileSync(p, 'utf-8'))
      .join('\n')
      .split('\n')
      // Nur Definitionen zählen, nicht andere Invalidierungen desselben Schlüssels
      .filter((zeile) => !/invalidateQueries|setQueryData|refetchQueries/.test(zeile))
      .join('\n');
    for (const [key] of ZAHLUNGS_ANSICHTEN) {
      const vergeben = new RegExp(`(?:queryKey:|=>?)\\s*\\[\\s*['"]${key}['"]`).test(code);
      expect(vergeben, key).toBe(true);
    }
  });

  it('wird von Zuordnung, Kategorie, Aufteilung und Import genutzt', () => {
    for (const datei of [
      'src/components/controlboard/AssignPaymentDialog.tsx',
      'src/components/controlboard/PaymentKategorieEditor.tsx',
      'src/components/controlboard/PaymentManagement.tsx',
      'src/components/dashboard/zahlung-aufteilen/ZahlungAufteilenDialog.tsx',
    ]) {
      const quelle = readFileSync(datei, 'utf-8');
      expect(quelle, datei).toMatch(/zahlungenInvalidieren\(queryClient\)/);
      expect(quelle, datei).not.toMatch(/queryKey: \[['"](zahlungen|immobilien-zahlungen|mietvertrag-details)['"]/);
    }
  });
});

describe('pruefeEineZahlungGeaendert', () => {
  it('lässt genau eine geänderte Zeile durch', () => {
    expect(() => pruefeEineZahlungGeaendert({ data: [{ id: 'z1' }], error: null })).not.toThrow();
  });

  it('meldet eine inzwischen geänderte oder gelöschte Zahlung statt Erfolg', () => {
    for (const data of [[], null, [{ id: 'a' }, { id: 'b' }]]) {
      expect(() => pruefeEineZahlungGeaendert({ data, error: null })).toThrow(ZAHLUNG_VERALTET_MELDUNG);
    }
  });

  it('gibt einen Datenbankfehler unverändert weiter', () => {
    const fehler = new Error('permission denied');
    expect(() => pruefeEineZahlungGeaendert({ data: null, error: fehler })).toThrow(fehler);
  });

  it('prüft jeden Schreibweg im Zahlungsarbeitsplatz', () => {
    const zuordnung = readFileSync('src/components/controlboard/AssignPaymentDialog.tsx', 'utf-8');
    const kategorie = readFileSync('src/components/controlboard/PaymentKategorieEditor.tsx', 'utf-8');
    // Vertrag, Objekt, Nichtmiete, Zuordnung aufheben
    expect(zuordnung.match(/pruefeEineZahlungGeaendert\(\s*await supabase[\s\S]{0,400}?\.eq\('id', payment\.id\)\s*\.select\('id'\)\s*\)/g)).toHaveLength(4);
    expect(zuordnung.match(/\.from\('zahlungen'\)\s*\.update\(/g)).toHaveLength(4);
    expect(kategorie).toMatch(/pruefeEineZahlungGeaendert\(\s*await supabase\s*\.from\('zahlungen'\)\s*\.update\(updateData\)\s*\.eq\('id', paymentId\)\s*\.select\('id'\)\s*\)/);
  });
});
