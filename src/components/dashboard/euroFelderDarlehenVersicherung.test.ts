/**
 * Abnahmeprüfung 30.11.2026, Befund 3.4: Darlehen und Versicherungen lasen Euro-Beträge mit parseFloat — „1.200“
 * wurde still zu 1,20 €. Beide lesen jetzt über leseEuroBetrag und sperren einen mehrdeutigen Betrag.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { leseEuroBetrag } from '@/utils/euroBetrag';
import { normalisiereDezimalEingabe } from '@/utils/decimalInput';

describe('Euro-Felder in Darlehen und Versicherungen', () => {
  const darlehen = readFileSync('src/components/dashboard/DarlehenVerwaltung.tsx', 'utf-8');
  const versicherung = readFileSync('src/components/dashboard/ImmobilienVersicherungenTab.tsx', 'utf-8');

  it('Darlehen: Betrag, Restschuld und Rate über leseEuroBetrag, Prozentsätze weiter mit Punkt', () => {
    expect(darlehen).toMatch(/darlehensbetrag: euroZumSpeichern\(data\.darlehensbetrag\) \?\? 0/);
    expect(darlehen).toMatch(/restschuld: euroZumSpeichern\(data\.restschuld\)/);
    expect(darlehen).toMatch(/monatliche_rate: euroZumSpeichern\(data\.monatliche_rate\)/);
    expect(darlehen).toMatch(/zinssatz_prozent: zahlOderNull\(data\.zinssatz_prozent\)/);
    expect(darlehen).toMatch(/EURO_FELDER\.some\(\(feld\) => istUngueltigerEuroBetrag\(form\[feld\]\)\)/);
  });

  it('Versicherung: Jahresbeitrag über leseEuroBetrag', () => {
    expect(versicherung).toMatch(/const jahresbeitrag = leseEuroBetrag\(formData\.jahresbeitrag\)/);
    expect(versicherung).not.toMatch(/parseFloat\(formData\.jahresbeitrag\)/);
  });

  it('das Zahlenfeld lässt „1.200“ stehen, leseEuroBetrag lehnt es ab; „1.200,50“ wird gelesen', () => {
    // Input type="number" normalisiert beim Tippen (decimalInput.ts) — so kommt der Wert bei leseEuroBetrag an
    expect(leseEuroBetrag(normalisiereDezimalEingabe('1.200'))).toBeUndefined();
    expect(leseEuroBetrag(normalisiereDezimalEingabe('1.200,50'))).toBe(1200.5);
    expect(leseEuroBetrag(normalisiereDezimalEingabe('150000'))).toBe(150000);
    expect(leseEuroBetrag('')).toBeNull();
  });
});
