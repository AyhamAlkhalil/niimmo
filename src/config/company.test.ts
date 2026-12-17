import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { COMPANY } from './company';

/**
 * Die Firmenstammdaten standen bis zum 06.09.2026 in sieben Generatoren verstreut
 * und widersprachen sich in Strasse, Postleitzahl, Handelsregister und Steuernummer.
 * Auf Mieterpost stand deshalb je nach Schreiben eine andere Absenderadresse.
 *
 * Diese Tests halten den belegten Stand fest (Handelsregisterauszug, Kundenauskunft
 * vom 06.09.2026; Steuernummer laut Geschäftsführung vom 17.11.2026) und verhindern,
 * dass wieder Literale in die Generatoren wandern.
 */
describe('Firmenstammdaten', () => {
  it('führt die im Handelsregister eingetragenen Angaben', () => {
    expect(COMPANY.name).toBe('NiImmo Wohnungsbaugesellschaft mbH');
    expect(COMPANY.strasse).toBe('Egestorffstraße 11');
    expect(COMPANY.plzOrt).toBe('31319 Sehnde');
    expect(COMPANY.register.nummer).toBe('HRB 208111');
    expect(COMPANY.register.gericht).toBe('Amtsgericht Hildesheim');
    expect(COMPANY.register.euid).toBe('DEP2408.HRB208111');
    expect(COMPANY.steuernummer).toBe('16/204/50884');
  });

  it('nennt keine der früher kursierenden Falschangaben', () => {
    const alles = JSON.stringify({ ...COMPANY, rechtliches: COMPANY.rechtliches });
    // 50864 druckte die Software bis zum 17.11.2026; 206538 und 50817 gehören zur Holding.
    for (const falsch of ['Egerstorff', '33119', '208151', '50864', '206538', '50817', 'Nilmmo', 'Egonstraße']) {
      expect(alles).not.toContain(falsch);
    }
  });

  it('baut Absender- und Anschriftenzeile aus denselben Feldern', () => {
    expect(COMPANY.anschriftEinzeilig).toBe('NiImmo Wohnungsbaugesellschaft mbH, Egestorffstraße 11, 31319 Sehnde');
    expect(COMPANY.absenderzeile).toBe('NiImmo Wohnungsbaugesellschaft, Egestorffstraße 11, 31319 Sehnde');
  });

  it('führt die Fußzeilenangaben vollständig', () => {
    const zeilen = COMPANY.rechtliches.join(' ');
    expect(zeilen).toContain('Ayhan Yeyrek, Denis Mikyas');
    expect(zeilen).toContain('HRB 208111');
    expect(zeilen).toContain('§ 34c GewO');
    expect(zeilen).toContain(COMPANY.steuernummer);
  });
});

/**
 * Ein Generator, der die Angaben selbst hinschreibt, läuft beim nächsten Umzug
 * oder Registereintrag wieder auseinander. Deshalb prüfen wir den Quelltext.
 */
describe('Generatoren enthalten keine Firmendaten als Literal', () => {
  const GENERATOREN = [
    // Seit 06.12.2026 in _shared (der MCP-Server setzt dieselben Schreiben); src reicht nur weiter
    'supabase/functions/_shared/mahnungSchreiben.ts',
    'supabase/functions/_shared/briefbogen.ts',
    'supabase/functions/_shared/kuendigungSchreiben.ts',
    'supabase/functions/_shared/mieterhoehungSchreiben.ts',
    'src/utils/uebergabePdfGenerator.ts',
    // Seit 11.12.2026 in _shared (der MCP-Server setzt die Betriebskostenabrechnung mit)
    'supabase/functions/_shared/nebenkostenAbrechnungSchreiben.ts',
    // Seit 17.12.2026 steht der Text der Versorger-Mail hier
    'src/utils/versorgerAbmeldung.ts',
  ];
  // Werte, die ausschliesslich aus COMPANY kommen dürfen.
  const VERBOTEN = [
    'Egestorffstraße 11',
    '31319 Sehnde',
    'HRB 208111',
    '16/204/50884',
    'Ayhan Yeyrek',
    // Die Mieterhöhung unterschrieb bis zum 31.10.2026 fest im Code
    'Mikyas',
    'IHK Hannover',
    'info@niimmo.de',
  ];

  for (const datei of GENERATOREN) {
    it(`${datei.split('/').pop()} liest die Firmendaten aus COMPANY`, () => {
      const quelle = readFileSync(datei, 'utf-8');
      // Die Mahnung bekommt Kopf, Fußzeile und Unterzeichner vom Briefbogen (30.10.2026), der Briefbogen liest FIRMA
      expect(quelle).toMatch(/COMPANY|\.\/pdf\/briefbogen|\.\/briefbogen\.ts|\.\/firma\.ts/);
      for (const wert of VERBOTEN) {
        expect(quelle, `${datei} schreibt "${wert}" selbst statt COMPANY zu nutzen`).not.toContain(wert);
      }
    });
  }
});
