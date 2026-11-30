import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  positionenZumSpeichern,
  summeZeilen,
  zeilenBetrag,
  zuLoeschendePositionen,
  type AufteilungsEingabe,
} from './nebenkostenZahlungAufteilen';

const zeile = (id: string, betrag: string, extra: Partial<AufteilungsEingabe> = {}): AufteilungsEingabe => ({
  id,
  kategorieId: 'wasser',
  betrag,
  zeitraumVon: '2025-01-01',
  zeitraumBis: '2025-12-31',
  bezeichnung: '',
  ...extra,
});

const kategorien = (id: string) => (id === 'wasser' ? { name: 'Wasserversorgung', umlagefaehig: true } : undefined);

describe('Beträge im Aufteilen-Dialog (Abnahmeprüfung 30.11.2026, Befund 3.4)', () => {
  it('liest „1.200“ nicht still als 1,20 €', () => {
    expect(zeilenBetrag('1.200')).toBeNull();
    expect(zeilenBetrag('1200,50')).toBe(1200.5);
    expect(zeilenBetrag('1.200,50')).toBe(1200.5);
    expect(zeilenBetrag('0')).toBeNull();
    expect(zeilenBetrag('')).toBeNull();
    expect(summeZeilen([{ betrag: '100' }, { betrag: '1.200' }, { betrag: '50,5' }])).toBe(150.5);
  });
});

describe('Speichern in einer Transaktion (Befund 2.5)', () => {
  it('gibt neuen Positionen die ID ihrer Dialogzeile — ein zweiter Aufruf legt nichts doppelt an', () => {
    const zeilen = [zeile('neu-1', '80'), zeile('neu-2', '20', { existingPositionId: 'kp-alt' })];
    const arten = new Map([['wasser', 'art-1']]);
    const erste = positionenZumSpeichern(zeilen, arten, kategorien, 1, false);
    const zweite = positionenZumSpeichern(zeilen, arten, kategorien, 1, false);
    expect(erste.map((p) => p.id)).toEqual(['neu-1', 'kp-alt']);
    expect(zweite).toEqual(erste);
    expect(erste[0]).toMatchObject({ nebenkostenart_id: 'art-1', gesamtbetrag: 80, bezeichnung: 'Wasserversorgung', quelle: 'zahlung' });
  });

  it('speichert eine Gutschrift negativ', () => {
    const [p] = positionenZumSpeichern([zeile('g', '45,10')], new Map([['wasser', 'a']]), kategorien, -1, false);
    expect(p.gesamtbetrag).toBe(-45.1);
  });

  it('lehnt eine unvollständige Zeile ab, statt still zu speichern', () => {
    expect(() => positionenZumSpeichern([zeile('x', '1.200')], new Map([['wasser', 'a']]), kategorien, 1, false)).toThrow();
    expect(() => positionenZumSpeichern([zeile('x', '10')], new Map(), kategorien, 1, true)).toThrow();
  });

  it('löscht nur entfernte bestehende Positionen', () => {
    expect(zuLoeschendePositionen(['a', 'b', 'c'], [{ id: 'z1', existingPositionId: 'b' }, { id: 'z2' }])).toEqual(['a', 'c']);
  });

  it('löscht keine Position, die schon unter der ID ihrer Zeile gespeichert ist (Review 30.11.2026)', () => {
    // Erstes Speichern kam an, die Antwort nicht; die Liste dahinter kennt die neue Position schon
    expect(zuLoeschendePositionen(['alt', 'neu-1'], [{ id: 'neu-1' }, { id: 'z', existingPositionId: 'alt' }])).toEqual([]);
  });

  it('der Dialog speichert über die RPC, nicht Position für Position', () => {
    const quelle = readFileSync('src/components/dashboard/nebenkosten/NebenkostenSplitDialog.tsx', 'utf-8');
    expect(quelle).toContain('kostenpositionen_zahlung_speichern');
    expect(quelle).not.toMatch(/from\("kostenpositionen"\)\s*\.(insert|update|delete)/);
    expect(quelle).not.toContain('parseFloat(line.betrag)');
  });
});
