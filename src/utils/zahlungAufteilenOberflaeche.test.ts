import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Zahlung aufteilen (17.12.2026): ein Dialog an allen Stellen, an denen eine Zahlung erscheint, und nur ein Schreibweg
 * (die DB-Funktionen). Bis dahin gab es PaymentSplitModal (nur innerhalb eines Vertrags, im Browser: einfügen, dann
 * löschen) und die SPLIT_GROUP-Markierung im Verwendungszweck; beides ist entfernt.
 */
const lies = (p: string) => readFileSync(p, 'utf-8');
const dateien = (verzeichnis: string): string[] =>
  readdirSync(verzeichnis).flatMap((n) => {
    const p = join(verzeichnis, n);
    return statSync(p).isDirectory() ? dateien(p) : [p];
  });

describe('Zahlung aufteilen in der Oberfläche', () => {
  it('ist direkt erreichbar: Übersicht mit Detailspalte, „Nicht zugeordnet“, Prüffenster nach dem Import, Vertragsansicht', () => {
    for (const datei of [
      'src/components/controlboard/PaymentManagement.tsx',
      'src/components/controlboard/LastUploadReviewModal.tsx',
      'src/components/dashboard/mietvertrag-details/MietvertragTimelineView.tsx',
    ]) {
      expect(lies(datei), datei).toMatch(/<ZahlungAufteilenDialog\s/);
    }
    const verwaltung = lies('src/components/controlboard/PaymentManagement.tsx');
    expect(verwaltung).toMatch(/onAufteilen=\{oeffneAufteilen\}/);
    expect(verwaltung).toMatch(/onClick=\{\(\) => oeffneAufteilen\(payment\)\}/);
    // Teile erkennt die Übersicht an aufteilung_id
    expect(verwaltung).toMatch(/aufteilung_id, notiz,/);
    const inspektor = lies('src/components/controlboard/ZahlungInspector.tsx');
    expect(inspektor).toMatch(/zahlung\.aufteilung_id \? "Aufteilung bearbeiten" : "Zahlung aufteilen"/);
    expect(lies('src/components/controlboard/ZahlungenArbeitsplatz.tsx').match(/onAufteilen=\{onAufteilen\}/g)).toHaveLength(2);
  });

  it('schreibt nur über die DB-Funktionen und lädt danach alle Zahlungs- und Nebenkostenansichten neu', () => {
    const dienst = lies('src/services/zahlungAufteilung.ts');
    for (const fn of ['zahlung_aufteilung_lesen', 'zahlung_aufteilung_pruefen', 'zahlung_aufteilung_speichern', 'zahlung_aufteilung_aufheben']) {
      expect(dienst).toContain(`rpc('${fn}'`);
    }
    const ordner = dateien('src/components/dashboard/zahlung-aufteilen');
    for (const datei of ordner) {
      expect(lies(datei), datei).not.toMatch(/from\(["']zahlungen["']\)\s*\.(insert|update|delete|upsert)/);
      expect(lies(datei), datei).not.toMatch(/from\(["']kostenpositionen["']\)\s*\.(insert|update|delete|upsert)/);
    }
    const dialog = lies('src/components/dashboard/zahlung-aufteilen/ZahlungAufteilenDialog.tsx');
    expect(dialog).toMatch(/zahlungenInvalidieren\(queryClient\)/);
    for (const key of ['kostenpositionen', 'nebenkostenarten', 'kostenpositionen-der-zahlung']) {
      expect(dialog).toContain(`queryKey: ["${key}"]`);
    }
  });

  it('kennt keine SPLIT_GROUP-Markierung und kein PaymentSplitModal mehr', () => {
    const code = dateien('src').filter((d) => /\.(ts|tsx)$/.test(d) && !/\.test\.tsx?$/.test(d));
    for (const datei of code) {
      // Kommentare dürfen die alten Namen als Geschichte nennen
      const text = lies(datei).split('\n').filter((z) => !/^\s*(\/\/|\*|\/\*)/.test(z)).join('\n');
      expect(text, datei).not.toMatch(/PaymentSplitModal|PaymentUndoSplitModal/);
      expect(text, datei).not.toMatch(/SPLIT_GROUP/);
    }
  });

  it('sichert in der Datenbank ab, was die Oberfläche verspricht', () => {
    const sql = lies('supabase/migrations/20261217100000_zahlung_aufteilen.sql');
    // Teile anlegen, löschen, Betrag ändern nur über die Funktionen
    expect(sql).toMatch(/create trigger zahlung_aufteilung_schuetzen\s+before insert or delete or update of aufteilung_id, betrag on public\.zahlungen/);
    expect(sql).toMatch(/create trigger zahlungen_aufteilungen_schuetzen\s+before insert or update or delete on public\.zahlungen_aufteilungen/);
    // Der Schalter gilt nur in der Transaktion und wird vor jeder Rückgabe zurückgesetzt
    expect(sql).not.toMatch(/set_config\('niimmo\.zahlung_aufteilung', '[^']*', false\)/);
    // Sperre zuerst auf der Aufteilung, dann auf den Teilen (kein gegenseitiges Blockieren)
    expect(sql).toMatch(/select \* into v_a from public\.zahlungen_aufteilungen where id = v_a_id for update;\s+perform 1 from public\.zahlungen where aufteilung_id = v_a_id order by id for update;/);
    // Claude nur mit dem Recht; die Meldung kommt aus ki_recht_meldung (wortgleich mit _shared/kiRechte.ts)
    expect(sql.match(/if public\.ki_zugriff\(\) and not public\.hat_ki_recht\('zahlungen_aufteilen'\) then/g)).toHaveLength(2);
    // Teile sind Kopien der ganzen Bankzeile ohne den eindeutigen Importschlüssel; das Original kommt ganz zurück
    expect(sql).toMatch(/v_neu := v_vorlage;[\s\S]{0,900}v_neu\.import_schluessel := null;[\s\S]{0,300}insert into public\.zahlungen values \(v_neu\.\*\);/);
    expect(sql).toMatch(/v_r := jsonb_populate_record\(null::public\.zahlungen, v_o\);/);
    // Änderungsgeschichte mit Vorher/Nachher und Kanal
    for (const aktion of ['zahlung_aufgeteilt', 'zahlung_aufteilung_geaendert', 'zahlung_aufteilung_aufgehoben', 'zahlung_zugeordnet']) {
      expect(sql).toContain(`'${aktion}'`);
    }
    expect(sql).toMatch(/'kanal', case when public\.ki_zugriff\(\) then 'claude' else 'app' end/);
    // Review 17.12.2026: Kostenpositionen und KI-Klassifizierung des Umsatzes kommen beim Aufheben zurück, die
    // Rücklastschriftgebühr trägt nur ein Teil, das Protokoll schreibt nur die Funktion selbst
    expect(sql).toMatch(/'_kostenpositionen', \(select coalesce\(jsonb_agg\(to_jsonb\(kp\)/);
    expect(sql).toMatch(/'_klassifizierung', \(select to_jsonb\(n\) from public\.nebenkosten_klassifizierungen/);
    expect(sql).toMatch(/insert into public\.nebenkosten_klassifizierungen\s+select \(jsonb_populate_record/);
    expect(sql).toMatch(/set ruecklastschrift_gebuehr = case when z\.id = v_rl_id then v_gebuehr else 0 end/);
    expect(sql).toMatch(/zahlung_aufteilung_protokoll\(p_aktion text, p_id uuid, p_details jsonb\)[\s\S]{0,400}if not public\.zahlung_aufteilung_laeuft\(\) then/);
  });

  it('ändert Teile im Dialog nur auf ihrem aktuellen Stand und meldet einen unklaren Ausgang nicht als „nichts geändert“', () => {
    const dialog = lies('src/components/dashboard/zahlung-aufteilen/ZahlungAufteilenDialog.tsx');
    // Kein Ersetzen durch eine beim Rendern gemerkte Kopie (Belegupload dauert, der Teil kann sich derweil ändern)
    expect(dialog).not.toMatch(/aendereTeil\(t\.id, \{/);
    expect(dialog).not.toMatch(/aendereTeil\(t\.id, mit/);
    // Kostenarten erst wählbar und speicherbar, wenn die Arten der Objekte geladen sind
    expect(dialog).toMatch(/artenBereit &&/);
    expect(dialog).toMatch(/artenBereit=\{artenBereit\}/);
    const dienst = lies('src/services/zahlungAufteilung.ts');
    expect(dienst).toMatch(/if \(schreibt && !error\?\.code\)/);
    expect(lies('src/hooks/useZuordnungsZiele.ts').match(/alleSeiten\(/g)).toHaveLength(2);
  });
});
