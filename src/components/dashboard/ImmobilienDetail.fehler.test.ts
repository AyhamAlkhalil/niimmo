/**
 * ImmobilienDetail (Abnahmeprüfung 30.11.2026, Review 30.11.2026): Ein Ladefehler sieht nicht aus wie ein leeres
 * Objekt, und ein gescheitertes Nachladen im Hintergrund ersetzt nicht die ganze Seite — sonst schlössen offene
 * Dialoge samt Eingaben.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('ImmobilienDetail: lädt / Fehler / leer', () => {
  const quelle = readFileSync('src/components/dashboard/ImmobilienDetail.tsx', 'utf-8');

  it('ersetzt die Seite nur ohne Objektdaten und erkennt ein gelöschtes Objekt', () => {
    expect(quelle).toMatch(/\.from\('immobilien'\)\.select\('\*'\)\.eq\('id', immobilieId\)\.maybeSingle\(\)/);
    expect(quelle).toMatch(/if \(!immobilie\) \{/);
    expect(quelle).not.toMatch(/if \(immobilieFehler \|\| !immobilie\)/);
    expect(quelle).toMatch(/Dieses Objekt gibt es nicht mehr/);
  });

  it('zeigt bei gescheitertem Nachladen nur einen Hinweis und lässt den letzten Stand stehen', () => {
    expect(quelle).toMatch(/const nachladenFehlgeschlagen = immobilieFehler \|\| \(einheitenFehler && !!einheiten\) \|\| \(vertraegeFehler && !!mietvertraege\);/);
    expect(quelle).toMatch(/\{einheitenFehler && !einheiten && \(/);
    expect(quelle).toMatch(/\{vertraegeFehler && !mietvertraege && \(/);
  });

  it('„Keine Einheiten“ nur, wenn wirklich keine geladen sind', () => {
    expect(quelle).toMatch(/\{\(einheiten \? einheiten\.length === 0 : !einheitenFehler\) && \(/);
  });
});
