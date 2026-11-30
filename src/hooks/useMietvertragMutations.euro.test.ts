/**
 * Abnahmeprüfung 30.11.2026, Befund 3.4: Die Einzelfeld-Bearbeitung in den Vertragsdetails las Kaltmiete,
 * Betriebskosten und Rücklastschriftgebühr mit parseFloat — „1.200“ wurde still zu 1,20 €.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('useMietvertragMutations: Euro-Felder', () => {
  const hook = readFileSync('src/hooks/useMietvertragMutations.ts', 'utf-8');
  const einzelfeld = hook.slice(hook.indexOf('const handleEditMietvertrag = async'), hook.indexOf('await saveNumericField(field, numericValue);'));

  it('liest den Betrag über leseEuroBetrag und speichert einen mehrdeutigen nicht', () => {
    expect(einzelfeld).not.toMatch(/parseFloat\(value\)/);
    expect(einzelfeld).toMatch(/const numericValue = leseEuroBetrag\(value\);/);
    expect(einzelfeld).toMatch(/if \(numericValue === undefined\) \{\s*toast\(\{ title: "Betrag prüfen", description: EURO_BETRAG_HINWEIS/);
    // Ein leeres Feld bleibt wie bisher kein Betrag
    expect(einzelfeld).toMatch(/if \(numericValue === null\) \{/);
  });
});
