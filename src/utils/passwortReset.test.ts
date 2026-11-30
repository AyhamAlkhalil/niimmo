import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { normalisiereAdresse, SPERRE_SEKUNDEN, sperreLaeuftNoch } from '../../supabase/functions/_shared/passwortReset';

/** Abnahmeprüfung 30.11.2026, Befund 4.5: send-passwort-reset */
describe('normalisiereAdresse', () => {
  it('schneidet Leerzeichen ab und schreibt klein — so steht die Adresse in app_benutzer', () => {
    expect(normalisiereAdresse('  Max.Muster@Example.DE ')).toBe('max.muster@example.de');
  });

  it('lässt Unterstrich und Prozent als gewöhnliche Zeichen stehen (eq statt ilike)', () => {
    expect(normalisiereAdresse('a_b%c@example.de')).toBe('a_b%c@example.de');
  });

  it('weist alles ab, was keine Adresse sein kann', () => {
    expect(normalisiereAdresse(undefined)).toBeNull();
    expect(normalisiereAdresse(42)).toBeNull();
    expect(normalisiereAdresse('')).toBeNull();
    expect(normalisiereAdresse('ohne-at')).toBeNull();
    expect(normalisiereAdresse('a@b@c')).toBeNull();
    expect(normalisiereAdresse('a b@example.de')).toBeNull();
    expect(normalisiereAdresse(`${'a'.repeat(250)}@example.de`)).toBeNull();
  });
});

describe('sperreLaeuftNoch', () => {
  const jetzt = Date.parse('2026-11-30T12:00:00Z');

  it('sperrt bis zum Ablauf der Wartezeit', () => {
    expect(sperreLaeuftNoch(null, jetzt)).toBe(false);
    expect(sperreLaeuftNoch('2026-11-30T11:59:00+00:00', jetzt)).toBe(true);
    expect(sperreLaeuftNoch(new Date(jetzt - SPERRE_SEKUNDEN * 1000 + 1).toISOString(), jetzt)).toBe(true);
    expect(sperreLaeuftNoch(new Date(jetzt - SPERRE_SEKUNDEN * 1000).toISOString(), jetzt)).toBe(false);
  });

  it('sperrt bei unlesbarem Zeitpunkt lieber, als eine Mailflut zuzulassen', () => {
    expect(sperreLaeuftNoch('kein Datum', jetzt)).toBe(true);
  });
});

describe('send-passwort-reset', () => {
  const quelle = readFileSync('supabase/functions/send-passwort-reset/index.ts', 'utf-8');

  it('sucht die Adresse exakt und ohne Platzhalter', () => {
    expect(quelle).not.toMatch(/\.ilike\(/);
    expect(quelle).not.toMatch(/\.like\(/);
    expect(quelle).toContain('.eq("email", adresse)');
  });

  it('setzt die Wartesperre atomar vor Link und Versand und danach nicht noch einmal', () => {
    const sperre = quelle.indexOf('.update({ letzte_reset_mail');
    expect(sperre).toBeGreaterThan(-1);
    expect(sperre).toBeLessThan(quelle.indexOf('generateLink('));
    expect(sperre).toBeLessThan(quelle.indexOf('sendMail('));
    expect(quelle.indexOf('.update({ letzte_reset_mail', sperre + 1)).toBe(-1);
    // Vergleichen und setzen in einem Schritt, ohne or-Filter (PostgREST wiederholt ihn auf der Rückgabe)
    expect(quelle).toContain('sperre.eq("letzte_reset_mail", person.letzte_reset_mail)');
    expect(quelle).toContain('sperre.is("letzte_reset_mail", null)');
    expect(quelle).not.toMatch(/\.or\(/);
  });
});
