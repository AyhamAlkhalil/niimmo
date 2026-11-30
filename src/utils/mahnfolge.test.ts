import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { mahnfolgeAusgeglichen } from './mahnfolge';

/**
 * Abnahmeprüfung 30.11.2026 (1.7): Stand der Vertrag im März auf Stufe 2, wurde alles ausgeglichen und entstand im
 * November ein neuer Rückstand, war das erste Schreiben sofort die fristlose Kündigung. Der Dialog erkennt jetzt eine
 * ausgeglichene Folge und bietet „Neue Mahnfolge beginnen“ an.
 */
describe('mahnfolgeAusgeglichen', () => {
  const vertrag = { status: 'aktiv', start_datum: '2026-01-01', kaltmiete: 500, betriebskosten: 100 };
  const miete = (monat: string) => ({ sollmonat: `${monat}-01`, sollbetrag: 600, faelligkeitsdatum: `${monat}-08`, typ: 'Miete' });
  const zahlung = (tag: string, betrag = 600, kategorie = 'Miete') => ({ betrag, buchungsdatum: tag, kategorie, zugeordneter_monat: tag.slice(0, 7) });
  const monate = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
  const forderungen = monate.map(miete);
  const stichtag = new Date(2026, 10, 20, 12);

  it('erkennt den Ausgleich nach der letzten Mahnung, auch wenn heute wieder ein Rückstand besteht', () => {
    // Januar und Februar offen, Mahnung Stufe 2 am 10.03., im April alles nachgezahlt, November wieder offen
    const zahlungen = [
      zahlung('2026-03-05'),
      zahlung('2026-04-03', 1800),
      ...['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map((m) => zahlung(`${m}-03`)),
    ];
    const stand = mahnfolgeAusgeglichen({ vertrag, forderungen, zahlungen, letzteMahnungAm: '2026-03-10', stichtag });
    expect(stand).toEqual({ ausgeglichen: true, ausgeglichenAm: '2026-04-03' });
  });

  it('nicht ausgeglichen, solange der Rückstand seit der Mahnung nie ganz bezahlt war', () => {
    const zahlungen = [
      zahlung('2026-03-05'),
      ...['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map((m) => zahlung(`${m}-03`)),
    ];
    expect(mahnfolgeAusgeglichen({ vertrag, forderungen, zahlungen, letzteMahnungAm: '2026-03-10', stichtag }))
      .toEqual({ ausgeglichen: false, ausgeglichenAm: null });
  });

  it('eine geplatzte Lastschrift hat das Konto nicht ausgeglichen', () => {
    const zahlungen = [
      zahlung('2026-03-05'),
      zahlung('2026-04-03', 1800),
      zahlung('2026-04-09', -1800, 'Rücklastschrift'),
      ...['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map((m) => zahlung(`${m}-03`)),
    ];
    expect(mahnfolgeAusgeglichen({ vertrag, forderungen, zahlungen, letzteMahnungAm: '2026-03-10', stichtag }).ausgeglichen).toBe(false);
  });

  it('Review 30.11.2026: Oktober offen, Mahnung am 15.10., ab November pünktlich — nicht ausgeglichen', () => {
    // Am 02.11. stand das Konto auf 0 (Novembermiete vorab gezahlt, noch nicht fällig); der Oktober blieb offen
    const juliBisNov = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map(miete);
    const zahlungen = [zahlung('2026-07-02'), zahlung('2026-08-03'), zahlung('2026-09-02'), zahlung('2026-11-02')];
    expect(mahnfolgeAusgeglichen({ vertrag, forderungen: juliBisNov, zahlungen, letzteMahnungAm: '2026-10-15', stichtag }))
      .toEqual({ ausgeglichen: false, ausgeglichenAm: null });
    // Zahlt er den Oktober nach, ist die Folge ausgeglichen, auch wenn die Dezembermiete später offen ist
    const nachgezahlt = [...zahlungen, zahlung('2026-11-12')];
    expect(mahnfolgeAusgeglichen({ vertrag, forderungen: juliBisNov, zahlungen: nachgezahlt, letzteMahnungAm: '2026-10-15', stichtag }))
      .toEqual({ ausgeglichen: true, ausgeglichenAm: '2026-11-12' });
  });

  it('heute ausgeglichen zählt immer, ohne Tag der letzten Mahnung nur das', () => {
    const allesBezahlt = monate.map((m) => zahlung(`${m}-03`));
    expect(mahnfolgeAusgeglichen({ vertrag, forderungen, zahlungen: allesBezahlt, letzteMahnungAm: null, stichtag }))
      .toEqual({ ausgeglichen: true, ausgeglichenAm: null });
    const zahlungen = [zahlung('2026-03-05'), zahlung('2026-04-03', 1800)];
    expect(mahnfolgeAusgeglichen({ vertrag, forderungen, zahlungen, letzteMahnungAm: null, stichtag }).ausgeglichen).toBe(false);
  });
});

describe('Mahndialog: neue Mahnfolge, Schriftform und Rückfrage (30.11.2026)', () => {
  const modal = readFileSync('src/components/dashboard/MahnungErstellungModal.tsx', 'utf-8');

  it('setzt die Stufe nur von Hand und nur von der geladenen Stufe aus zurück, nie automatisch', () => {
    const zurueck = modal.slice(modal.indexOf('const neueMahnfolgeBeginnen'), modal.indexOf('// Postversand: dieselben Regeln'));
    expect(zurueck).toMatch(/\.update\(\{ mahnstufe: 0 \}\)\s*\.eq\('id', contractData\.mietvertrag_id\)\s*\.eq\('mahnstufe', gespeicherteStufe\)\s*\.select\('id'\)/);
    expect(zurueck).toContain('if (!gesetzt || gesetzt.length === 0) {');
    expect(modal).toContain('onClick={neueMahnfolgeBeginnen}');
    // Ohne Wahl kein Schreiben, wenn die Folge ausgeglichen ist
    expect(modal).toContain('const folgeEntscheidungOffen = !!folge?.ausgeglichen && !folgeFortsetzen;');
    expect(modal).toMatch(/const speichernGesperrt = [^;]*folgeEntscheidungOffen/);
    // Mahnkosten der neuen Folge: ein Schreiben
    expect(zurueck).toContain("setAnzahlMahnschreiben('1');");
  });

  it('bietet für Stufe 3 nur Post oder Bote an', () => {
    expect(modal).toContain('vorgabeVersandart(mailadressenDerMieter(contractData.mieter ?? []), (contractData.mahnstufe || 0) + 1)');
    expect(modal).toContain("disabled={adressen.length === 0 || isSendingEmail || !mailversandErlaubt(mahnstufe)}");
    expect(modal).toContain('{STUFE3_SCHRIFTFORM_HINWEIS}');
  });

  it('fragt vor dem Schließen nach, sobald etwas eingegeben wurde', () => {
    expect(modal).toContain('useSchliessenMitRueckfrage({');
    expect(modal).toContain('<Dialog open={isOpen} onOpenChange={(offen) => !offen && versucheSchliessen()}>');
    expect(modal).toMatch(/<DialogContent className="[^"]*" \{\.\.\.eingabeErfassen\}>/);
    expect(modal).toContain('{rueckfrageDialog}');
    // Radix-Auswahl und Kästchen melden sich selbst
    expect(modal).toContain('onValueChange={(wert) => { markiereGeaendert(); setAnrede(wert); }}');
  });
});

describe('Vertragsansicht: Kündigung erledigt (Review 30.11.2026)', () => {
  it('bietet neben dem Räumungshinweis die Fortsetzung an, mit Bestätigung und Trefferprüfung', () => {
    const ansicht = readFileSync('src/components/dashboard/mietvertrag-details/MietvertragTimelineView.tsx', 'utf-8');
    expect(ansicht).toContain('Kündigung erledigt – Mietverhältnis wird fortgesetzt');
    expect(ansicht).toMatch(/\.update\(\{ \.\.\.felderKuendigungErledigt\(vertrag\), aktualisiert_am: [^}]*\}\)\s*\.eq\('id', vertragId\)\s*\.eq\('status', 'gekuendigt'\)\s*\.not\('raeumungsfrist_bis', 'is', null\)\s*\.select\('id'\)/);
    expect(ansicht).toContain('if (!data || data.length === 0) {');
    expect(ansicht).toContain('<AlertDialog open={erledigtFrage}');
  });
});
