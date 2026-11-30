import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { monatsmieteHinweis } from './forderungAnlegen';

/**
 * Review 30.11.2026 zu Befund 3.2: Eine von Hand angelegte Monatsmiete (Typ Miete, über 0 €) für den laufenden oder
 * einen künftigen Monat ersetzt die automatische (Trigger handforderung_sollmonat_vormerken); steht die Miete schon,
 * kommt sie hinzu. Der Dialog sagt das vorher und lässt es bestätigen; eine Nachforderung gehört in „Sonstige“.
 */
describe('monatsmieteHinweis', () => {
  const basis = { typ: 'Miete', sollmonat: '2026-12-01', betrag: 450, laufenderMonat: '2026-11', vorhandeneMiete: null };

  it('künftiger Monat ohne Miete: ersetzt die automatische Monatsmiete', () => {
    const h = monatsmieteHinweis(basis);
    expect(h?.art).toBe('ersetzt');
    expect(h?.text).toContain('Ersetzt die automatische Monatsmiete dieses Monats');
    expect(h?.text).toContain('Dezember 2026');
    expect(h?.text).toContain('„Sonstige“');
    // Noch nicht lesbarer Betrag zählt wie ein positiver
    expect(monatsmieteHinweis({ ...basis, betrag: undefined })?.art).toBe('ersetzt');
  });

  it('laufender Monat mit schon angelegter Miete: kommt hinzu', () => {
    const h = monatsmieteHinweis({ ...basis, sollmonat: '2026-11-01', vorhandeneMiete: 650 });
    expect(h?.art).toBe('zusaetzlich');
    expect(h?.text).toContain('650,00 €');
    expect(h?.text).toContain('schuldet dann beide');
  });

  it('kein Hinweis für andere Typen, vergangene Monate und Minderungen', () => {
    expect(monatsmieteHinweis({ ...basis, typ: 'Sonstige' })).toBeNull();
    expect(monatsmieteHinweis({ ...basis, typ: 'BKA' })).toBeNull();
    expect(monatsmieteHinweis({ ...basis, sollmonat: '2026-10-01' })).toBeNull();
    expect(monatsmieteHinweis({ ...basis, betrag: -100 })).toBeNull();
    expect(monatsmieteHinweis({ ...basis, betrag: 0 })).toBeNull();
  });

  it('der Dialog prüft den Monat, zeigt den Hinweis und speichert erst nach Bestätigung', () => {
    const dialog = readFileSync('src/components/dashboard/CreateForderungModal.tsx', 'utf-8');
    expect(dialog).toContain('monatsmieteHinweis({ typ, sollmonat, betrag: leseBetrag, laufenderMonat, vorhandeneMiete: vorhandeneMiete ?? null })');
    expect(dialog).toContain('.filter(istMonatsmiete)');
    expect(dialog).toContain('disabled={isLoading || mieteGesperrt}');
    expect(dialog).toMatch(/if \(mieteGesperrt\) \{/);
  });
});
