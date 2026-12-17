import { describe, expect, it } from 'vitest';
import {
  istSchonVorhandenFehler,
  planeUebernahme,
  protokollText,
  protokollZaehlen,
  uebernahmeZeitraum,
  type UebernahmeZeile,
} from './bankimportUebernahme';
import { importSchluessel } from '../../supabase/functions/_shared/bankabgleich.ts';

const miete = (teil: Partial<UebernahmeZeile> = {}): UebernahmeZeile => ({
  buchungsdatum: '2026-03-02',
  betrag: 650,
  iban: 'DE00100100100000000001',
  verwendungszweck: 'Miete März',
  empfaengername: 'Anna Beispiel',
  ...teil,
});

describe('planeUebernahme', () => {
  it('legt nichts an, was inzwischen gleich im Bestand steht (zweite Übernahme derselben Prüfung)', async () => {
    const datei = [miete({ zeile: 0 })];
    const plan = await planeUebernahme(datei, datei, [{ id: 'schon', ...miete() }], new Set());
    expect(plan.einfuegen).toHaveLength(0);
    expect(plan.schonVorhanden).toEqual([{ zeile: datei[0], bestandId: 'schon' }]);
  });

  it('verwirft keine freigegebene Zeile wegen einer ähnlichen Buchung an einem anderen Tag', async () => {
    const zeile = miete({ zeile: 0 });
    const plan = await planeUebernahme([zeile], [zeile], [{ id: 'februar', ...miete({ buchungsdatum: '2026-02-26' }) }], new Set());
    expect(plan.einfuegen).toHaveLength(1);
  });

  it('nutzt Bestandsbuchungen nicht, die process-payments schon einer anderen Zeile zugeordnet hat', async () => {
    // Zwei gleiche Überweisungen, eine davon war schon da: die zweite wird angelegt, nicht als „vorhanden“ verworfen
    const datei = [miete({ zeile: 0 }), miete({ zeile: 1 })];
    const plan = await planeUebernahme(datei, [datei[1]], [{ id: 'erste', ...miete() }], new Set(['erste']));
    expect(plan.einfuegen).toHaveLength(1);
    // … und trägt die laufende Nummer 2 aus der Datei, nicht die 1 aus der Speicherliste
    expect(plan.einfuegen[0].schluessel).toBe(await importSchluessel(miete(), 2));
  });

  it('ergibt für dieselbe Datei immer dieselben Schlüssel (Datenbank lehnt die Wiederholung ab)', async () => {
    const datei = [miete({ zeile: 0 }), miete({ zeile: 1 }), miete({ zeile: 2, betrag: 10 })];
    const a = await planeUebernahme(datei, datei, [], new Set());
    const b = await planeUebernahme(datei, datei, [], new Set());
    expect(a.einfuegen.map((e) => e.schluessel)).toEqual(b.einfuegen.map((e) => e.schluessel));
    expect(new Set(a.einfuegen.map((e) => e.schluessel)).size).toBe(3);
  });

  it('legt ohne Dateipositionen (alte Function) ohne Schlüssel an, statt falsch zu nummerieren', async () => {
    // Review 17.12.2026: Mit der Listennummer bekäme die zweite von zwei gleichen Überweisungen die 1 — wäre die
    // erste schon im Bestand, lehnte der Index die echte zweite Buchung als „schon vorhanden“ ab
    const liste = [miete(), miete()];
    const plan = await planeUebernahme(liste, liste, [], new Set());
    expect(plan.einfuegen.map((e) => e.schluessel)).toEqual([null, null]);
    // Eine einzige Zeile ohne Position genügt dafür
    const datei = [miete({ zeile: 0 }), miete({ zeile: 1, betrag: 10 })];
    const gemischt = await planeUebernahme(datei, [datei[0], miete({ betrag: 10 })], [], new Set());
    expect(gemischt.einfuegen.every((e) => e.schluessel === null)).toBe(true);
  });
});

describe('Protokoll', () => {
  it('zählt je Status und kürzt den Text', () => {
    expect(
      protokollZaehlen([
        { zeile: 0, status: 'gespeichert' },
        { zeile: 1, status: 'gespeichert' },
        { zeile: 2, status: 'unsicher_nicht_uebernommen' },
        { zeile: 3, status: 'nicht_lesbar' },
      ])
    ).toMatchObject({ gespeichert: 2, unsicher_nicht_uebernommen: 1, nicht_lesbar: 1, fehler: 0 });
    expect(protokollText({ empfaengername: ' Anna ', verwendungszweck: 'Miete\n März' })).toBe('Anna · Miete März');
  });

  it('erkennt die Ablehnung durch den eindeutigen Importschlüssel', () => {
    expect(istSchonVorhandenFehler({ code: '23505', message: 'duplicate key value violates unique constraint "zahlungen_import_schluessel_eindeutig"' })).toBe(true);
    expect(istSchonVorhandenFehler({ code: '23505', message: 'x', details: 'Key (import_schluessel)=(ab) already exists.' })).toBe(true);
    // Eine andere Eindeutigkeit ist ein Fehler, kein „schon vorhanden“ (Review 17.12.2026)
    expect(istSchonVorhandenFehler({ code: '23505', message: 'duplicate key value violates unique constraint "zahlungen_pkey"' })).toBe(false);
    expect(istSchonVorhandenFehler({ code: '23503', message: 'zahlungen_import_schluessel_eindeutig' })).toBe(false);
    expect(istSchonVorhandenFehler(null)).toBe(false);
  });

  it('lädt den Bestand für die Tage der zu speichernden Zeilen', () => {
    expect(uebernahmeZeitraum([miete({ buchungsdatum: '2026-03-05' }), miete({ buchungsdatum: '2026-03-01' })])).toEqual({ von: '2026-03-01', bis: '2026-03-05' });
  });
});
