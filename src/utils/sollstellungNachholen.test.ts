import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { nachholErfolgText, nachholHinweis, nachzuholendeMonate } from './sollstellungNachholen';

describe('nachzuholendeMonate', () => {
  it('zählt einen schon beendeten Vertrag bis zu seinem Ende (Abnahmeprüfung 30.11.2026, 3.1)', () => {
    // Beginn 01.03.2025, Ende 31.08.2026: März 2025 bis August 2026
    expect(nachzuholendeMonate('2025-03-01', '2026-08-31', '2026-11-30')).toBe(18);
    // Ende mitten im Monat: der Endmonat zählt (anteilig)
    expect(nachzuholendeMonate('2025-03-15', '2026-08-10', '2026-11-30')).toBe(18);
  });

  it('zählt einen laufenden Vertrag bis einschließlich des laufenden Monats', () => {
    expect(nachzuholendeMonate('2026-09-01', null, '2026-11-30')).toBe(3);
    expect(nachzuholendeMonate('2026-11-20', '', '2026-11-01')).toBe(1);
    expect(nachzuholendeMonate('2026-09-01', '2027-12-31', '2026-11-30')).toBe(3);
  });

  it('beginnt frühestens 01/2025 und zählt künftige Verträge nicht', () => {
    expect(nachzuholendeMonate('2019-05-01', '2025-02-28', '2026-11-30')).toBe(2);
    expect(nachzuholendeMonate('2026-12-01', null, '2026-11-30')).toBe(0);
    expect(nachzuholendeMonate('2019-01-01', '2024-12-31', '2026-11-30')).toBe(0);
  });

  it('liefert 0 ohne lesbaren Mietbeginn', () => {
    expect(nachzuholendeMonate('', null, '2026-11-30')).toBe(0);
    expect(nachzuholendeMonate(null, null, '2026-11-30')).toBe(0);
    expect(nachzuholendeMonate('01.03.2025', null, '2026-11-30')).toBe(0);
  });

  it('rechnet wie mietforderungen_nachholen in der Migration', () => {
    const sql = readFileSync('supabase/migrations/20261130130000_sollstellung_beendet_und_handforderung.sql', 'utf-8');
    expect(sql).toMatch(/greatest\(date_trunc\('month', v_vertrag\.start_datum\)::date, date '2025-01-01'\)/);
    expect(sql).toMatch(/v_bis := least\(v_bis, date_trunc\('month', v_ende\)::date\)/);
    expect(sql).toMatch(/not in \('aktiv', 'gekuendigt', 'beendet'\)/);
  });

  it('merkt nur positive Handforderungen vor und gibt den Monat beim Löschen wieder frei (Review 30.11.2026)', () => {
    const sql = readFileSync('supabase/migrations/20261130130000_sollstellung_beendet_und_handforderung.sql', 'utf-8');
    const vormerken = sql.slice(sql.indexOf('function public.handforderung_sollmonat_vormerken()'), sql.indexOf('revoke execute on function public.handforderung_sollmonat_vormerken'));
    expect(vormerken).toMatch(/or coalesce\(new\.sollbetrag, 0\) <= 0/);
    // Mieten der Sollstellung selbst merkt er nicht als Handforderung vor (sonst gäbe ihr Löschen den Monat frei)
    expect(vormerken).toMatch(/get diagnostics v_aufruf = pg_context;/);
    for (const f of ['generate_monthly_mietforderungen', 'mietforderungen_nachholen', 'update_forderungen_on_rent_change']) {
      expect(vormerken).toContain(f);
    }
    expect(vormerken).toMatch(/values \(new\.mietvertrag_id, date_trunc\('month', new\.sollmonat\)::date, 'handforderung'\)\s*on conflict do nothing/);
    const freigeben = sql.slice(sql.indexOf('function public.handforderung_sollmonat_freigeben()'));
    expect(freigeben).toMatch(/security definer\s*set search_path to ''/);
    expect(freigeben).toMatch(/and coalesce\(f\.sollbetrag, 0\) > 0/);
    // Nur der eigene Vermerk: eine gelöschte Sollstellungsmiete bleibt gelöscht
    expect(freigeben).toMatch(/and herkunft = 'handforderung';/);
    expect(sql).toMatch(/add column if not exists herkunft text not null default 'sollstellung'/);
    expect(sql).toMatch(/after delete on public\.mietforderungen/);
  });
});

describe('Meldung nach dem Nachholen', () => {
  it('warnt, wenn trotz vergangener Monate keine oder zu wenige Forderungen entstanden', () => {
    expect(nachholHinweis(0, 18)).toMatch(/18 Monatsmieten seit Mietbeginn wurde keine Forderung angelegt/);
    expect(nachholHinweis(null, 1)).toMatch(/1 Monatsmiete seit/);
    expect(nachholHinweis(5, 18)).toMatch(/Nur 5 von 18 Monatsmieten/);
  });

  it('meldet nichts, wenn alles angelegt ist oder nichts zu erwarten war', () => {
    expect(nachholHinweis(18, 18)).toBeNull();
    expect(nachholHinweis(0, 0)).toBeNull();
  });

  it('nennt die Zahl der angelegten Monate', () => {
    expect(nachholErfolgText(18)).toBe('18 Monatsmieten seit Mietbeginn als Forderung angelegt.');
    expect(nachholErfolgText(1)).toBe('1 Monatsmiete seit Mietbeginn als Forderung angelegt.');
    expect(nachholErfolgText(0)).toMatch(/ab Mietbeginn mit der monatlichen Sollstellung/);
  });
});
