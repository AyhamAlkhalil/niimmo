import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Aufteilen und Aufheben im PaymentSplitModal schreiben in zwei Schritten (einfügen, dann löschen) und
 * nehmen den ersten Schritt zurück, wenn der zweite scheitert. Bis zum 28.10.2026 war dieses Zurücknehmen
 * ungeprüft: Scheiterte es, zählte die Zahlung doppelt, ohne Meldung. Außerdem blieb die Rückstands-
 * übersicht auf dem alten Stand, weil ['rueckstaende'] nicht invalidiert wurde.
 */
const quelle = readFileSync('src/components/dashboard/PaymentSplitModal.tsx', 'utf-8');

describe('PaymentSplitModal', () => {
  it('prüft jedes Zurücknehmen und meldet eine verbliebene Doppelbuchung', () => {
    expect(quelle.match(/const \{ error: rueckError \} = await supabase/g)).toHaveLength(2);
    expect(quelle.match(/if \(rueckError\) \{[\s\S]{0,200}throw new Error\(\s*`Die Zahlung ist jetzt doppelt gebucht/g)).toHaveLength(2);
    // Kein Löschen mehr, dessen Ergebnis verworfen wird
    expect(quelle).not.toMatch(/^\s*await supabase\s*\.from\("zahlungen"\)\s*\.delete\(\)/m);
  });

  it('lädt nach jeder Änderung alle Zahlungsansichten neu, auch Rückstände und Vertragsansicht', () => {
    // Seit 30.11.2026 (Abnahmeprüfung 3.8) dieselbe Liste wie Zuordnung und Arbeitsplatz; vorher fehlte die
    // Übersicht, und die Vertragsansicht stand als Tippfehler 'mietvertrag-details' da
    expect(quelle).toMatch(/const zahlungsAnsichtenNeuLaden = \(\) => zahlungenInvalidieren\(queryClient\);/);
    expect(quelle).not.toMatch(/queryKey: \["mietvertrag-details"/);
    const liste = readFileSync('src/utils/zahlungenInvalidieren.ts', 'utf-8');
    for (const key of ['rueckstaende', 'mietvertrag-detail', 'zahlungen-detail', 'zahlungen-overview', 'unassigned-payments', 'mietforderungen']) {
      expect(liste).toContain(`['${key}']`);
    }
    // Erfolg beim Aufteilen, Erfolg beim Aufheben, und beide Doppelbuchungsfälle
    expect(quelle.match(/await zahlungsAnsichtenNeuLaden\(\);/g)).toHaveLength(4);
  });

  it('merkt den Fingerabdruck nach dem Aufteilen und entfernt ihn beim Aufheben (Abnahmeprüfung 30.11.2026, 3.5)', () => {
    const speichern = quelle.slice(quelle.indexOf('const handleSave = async'), quelle.indexOf('const resetSplits'));
    const aufheben = quelle.slice(quelle.indexOf('const handleUndoSplit = async'));
    // Erst nach dem Löschen des Originals, mit den neuen Teilzahlungen
    const merken = speichern.indexOf('await aufteilungMerken(splitTimestamp, originalPaymentData,');
    expect(merken).toBeGreaterThan(speichern.indexOf('.in("id", idsToDelete)'));
    expect(speichern).toMatch(/insertedPayments \?\? \[\]\)\.map\(\(p\) => p\.id\)/);
    // Upsert über die Kennung: eine erneute Aufteilung schreibt nur die Teilzahlungen neu
    expect(quelle).toMatch(/\.upsert\(eintrag, \{ onConflict: "split_gruppe" \}\)\.select\("id"\)/);
    // Aufheben: nach dem Löschen der Teilzahlungen, über die Kennung der Aufteilung und mit der neuen Zahlung
    const entfernen = aufheben.indexOf('await aufteilungAufheben(meta.timestamp, totalAmount, insertedRow.id)');
    expect(entfernen).toBeGreaterThan(aufheben.indexOf('.in("id", existingSplitPayments.map((p) => p.id))'));
    // Gelöscht wird nur bei gleicher Summe, sonst zeigt der Eintrag auf die zusammengeführte Zahlung (Review S2)
    const helfer = quelle.slice(quelle.indexOf('async function aufteilungAufheben('), quelle.indexOf('const OHNE_FINGERABDRUCK_HINWEIS'));
    expect(helfer).toMatch(/if \(aufteilungEntfaellt\(zusammengefuehrt, eintrag\.betrag\)\) \{[\s\S]{0,200}\.delete\(\)\.eq\("id", eintrag\.id\)/);
    expect(helfer).toMatch(/\.update\(\{ teilzahlung_ids: \[neueZahlungId\] \}\)/);
  });

  it('prüft vor dem ersten Schreiben, ob eine zu löschende Zahlung Kostenpositionen trägt (28.10.2026)', () => {
    // Aufteilen und Aufheben löschen die alte Zeile; die Umlage blieb bis dahin ohne Zahlung stehen
    expect(quelle).toMatch(/\.from\("kostenpositionen"\)\s*\.select\("id", \{ count: "exact", head: true \}\)\s*\.in\("zahlung_id", zahlungIds\)/);
    const speichern = quelle.slice(quelle.indexOf('const handleSave = async'), quelle.indexOf('const resetSplits'));
    const aufheben = quelle.slice(quelle.indexOf('const handleUndoSplit = async'));
    for (const teil of [speichern, aufheben]) {
      const pruefung = teil.indexOf('await kostenpositionenSperre(');
      expect(pruefung).toBeGreaterThan(-1);
      expect(pruefung).toBeLessThan(teil.indexOf('.insert('));
    }
    // Die Ablehnung durch den Trigger erscheint fachlich, nicht als Rohfehler
    expect(quelle.match(/umbuchungSperrMeldung\(deleteError\)/g)).toHaveLength(2);
  });
});
