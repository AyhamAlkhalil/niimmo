/**
 * Abnahmeprüfung 30.11.2026, Befund 3.6: Der Vertrags-PDF-Dialog schreibt geänderte Anschrift und Ausweisnummer über
 * die mitgeladene Mieter-ID zurück, nicht über die Listenposition einer zweiten Abfrage.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { mieterRueckschreibungen } from './mieterRueckschreiben';
import type { MieterDaten } from './typen';

function mieter(teil: Partial<MieterDaten> = {}): MieterDaten {
  return {
    anrede: null,
    vorname: 'Erika',
    nachname: 'Muster',
    istUnternehmen: false,
    firmenname: null,
    vertretenDurch: null,
    strasse: 'Altweg',
    hausnummer: '1',
    plz: '30159',
    ort: 'Hannover',
    geburtsdatum: null,
    ausweisnummer: null,
    telefon: null,
    email: null,
    ...teil,
  };
}

describe('mieterRueckschreibungen', () => {
  it('schreibt nur geänderte Mieter zurück, adressiert über die eigene ID', () => {
    const ausgang = [mieter({ vorname: 'A' }), mieter({ vorname: 'B', strasse: 'Bweg' })];
    const entwurf = [ausgang[0], { ...ausgang[1], strasse: 'Neuweg', hausnummer: '7' }];
    expect(mieterRueckschreibungen(entwurf, ausgang, ['id-a', 'id-b'])).toEqual([
      {
        mieterId: 'id-b',
        aenderung: { strasse: 'Neuweg', hausnummer: '7', plz: '30159', ort: 'Hannover', ausweisnummer: null },
      },
    ]);
  });

  it('ordnet bei gleicher Position nach der gemerkten Reihenfolge zu, nicht nach einer neuen Abfrage', () => {
    // Beide Mieter tragen live position 1 — die ID reist mit dem Mieter, deshalb bleibt die Zuordnung
    const ausgang = [mieter({ vorname: 'B' }), mieter({ vorname: 'A' })];
    const entwurf = [{ ...ausgang[0], ausweisnummer: ' L01X00T47 ' }, ausgang[1]];
    const r = mieterRueckschreibungen(entwurf, ausgang, ['id-b', 'id-a']);
    expect(r).toHaveLength(1);
    expect(r[0].mieterId).toBe('id-b');
    expect(r[0].aenderung.ausweisnummer).toBe('L01X00T47');
  });

  it('löscht bei Firmen die Ausweisnummer und erkennt eine entfernte Nummer als Änderung', () => {
    const ausgang = [mieter({ istUnternehmen: true, ausweisnummer: 'X1' }), mieter({ ausweisnummer: 'Y2' })];
    const entwurf = [{ ...ausgang[0], ort: 'Laatzen' }, { ...ausgang[1], ausweisnummer: '' }];
    const r = mieterRueckschreibungen(entwurf, ausgang, ['f1', 'p2']);
    expect(r.map(x => [x.mieterId, x.aenderung.ausweisnummer, x.aenderung.ort])).toEqual([
      ['f1', null, 'Laatzen'],
      ['p2', null, 'Hannover'],
    ]);
  });

  it('schreibt nichts, wenn Formular und IDs nicht zusammenpassen', () => {
    const ausgang = [mieter(), mieter()];
    expect(() => mieterRueckschreibungen(ausgang, ausgang, ['nur-eine'])).toThrow(/neu öffnen/);
    expect(() => mieterRueckschreibungen([mieter()], ausgang, ['a', 'b'])).toThrow(/neu öffnen/);
  });

  it('ohne Änderung: nichts', () => {
    const ausgang = [mieter()];
    expect(mieterRueckschreibungen([{ ...ausgang[0] }], ausgang, ['a'])).toEqual([]);
  });
});

describe('Vertrags-PDF-Dialog und Datenabfrage', () => {
  const dialog = readFileSync('src/components/dashboard/MietvertragErstellungModal.tsx', 'utf-8');
  const hook = readFileSync('src/hooks/useMietvertragPdfDaten.ts', 'utf-8');

  it('liest die Mieter deterministisch sortiert und mit ID', () => {
    expect(hook).toMatch(/\.select\('rolle, position, mieter_id, mieter:mieter_id \(\*\)'\)/);
    expect(hook).toMatch(/\.order\('position'\)\s*\.order\('mieter_id'\)/);
    expect(hook).toMatch(/mieterIds: mieter\.map\(m => m\.id\)/);
  });

  it('fragt die Verknüpfungen beim Speichern nicht noch einmal nach Position ab', () => {
    expect(dialog).not.toMatch(/verknuepfungen\?\.\[i\]/);
    expect(dialog).toMatch(/mieterRueckschreibungen\(entwurf\.mieter, ausgang\.mieter, ausgang\.mieterIds\)/);
  });

  it('fragt vor dem Schließen nach und räumt nach einem Fehler erst nach Prüfung auf', () => {
    expect(dialog).toMatch(/onOpenChange=\{o => !o && versucheSchliessen\(\)\}/);
    expect(dialog).toMatch(/\{rueckfrageDialog\}/);
    expect(dialog).not.toMatch(/storage\.from\('dokumente'\)\.remove/);
    // Anlagen hier; das Vertrags-PDF seit 30.11.2026 über die gemeinsame Ablage, die genauso erst nachsieht
    expect(dialog.match(/raeumeNachDokumentFehlerAuf\(/g)).toHaveLength(1);
    expect(dialog).toMatch(/legeVertragsdokumentAb\(\{[\s\S]*?art: 'entwurf'/);
    expect(readFileSync('src/services/vertragsdokumentAblage.ts', 'utf-8')).toMatch(/raeumeNachDokumentFehlerAuf\(pfad\)/);
  });
});
