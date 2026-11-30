import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { fristloseKuendigungFelder } from './contractUtils';
import { FIRMA, pflichtangabenHtml, pflichtangabenText } from '../../supabase/functions/_shared/firma';
import { STUFE3_SCHRIFTFORM_HINWEIS } from './mahnungVersand';

/**
 * Prüfung 28.10.2026: Stufe 3 setzte den Vertragsstatus nur im Browser nach der Antwort von
 * send-mahnung. Ging sie verloren, blieb der Vertrag aktiv, und ein neuer Versuch bekam 409.
 * Jetzt schickt der Dialog die Felder aus fristloseKuendigungFelder() mit, die Function prüft
 * sie und setzt sie im selben Update wie die Stufe.
 *
 * Deno-Code läuft hier nicht: Der Test schneidet die Prüfung aus dem Quelltext, übersetzt sie
 * und führt sie aus (wie sendMahnung.test.ts).
 */
const quelle = readFileSync('supabase/functions/send-mahnung/index.ts', 'utf-8');
const handler = quelle.slice(quelle.indexOf('serve(async'));

function ausschnitt(kopf: string): string {
  const start = quelle.indexOf(kopf);
  expect(start, `${kopf} nicht gefunden`).toBeGreaterThanOrEqual(0);
  return quelle.slice(start, quelle.indexOf('\n}\n', start) + 3);
}

const js = ts.transpileModule(
  [ausschnitt('function istKalendertag('), ausschnitt('function pruefeKuendigungsfelder('), ausschnitt('function pruefeFristDatum(')].join('\n'),
  { compilerOptions: { target: ts.ScriptTarget.ES2020 } }
).outputText;
type Ergebnis = { status: string; kuendigungsdatum: string; ende_datum: string } | { fehler: string };
const geladen = new Function(`${js}\nreturn { pruefeKuendigungsfelder, pruefeFristDatum };`)() as {
  pruefeKuendigungsfelder: (felder: unknown, heute: string) => Ergebnis;
  pruefeFristDatum: (wert: unknown, heute: string) => string | { fehler: string };
};
const pruefe = geladen.pruefeKuendigungsfelder;

describe('send-mahnung prüft die Felder der fristlosen Kündigung', () => {
  it('nimmt an, was fristloseKuendigungFelder im Browser liefert', () => {
    const felder = fristloseKuendigungFelder(14, new Date(2026, 9, 28));
    expect(pruefe(felder, '2026-10-28')).toEqual({ status: 'gekuendigt', kuendigungsdatum: '2026-11-11', ende_datum: '2026-11-11' });
    // Ein früheres, noch nicht vergangenes Vertragsende bleibt — auch heute selbst
    expect(pruefe(fristloseKuendigungFelder(14, new Date(2026, 9, 28), '2026-10-28'), '2026-10-28')).not.toHaveProperty('fehler');
  });

  it('lehnt Form, Vergangenheit, verdrehte Reihenfolge und überlange Fristen ab', () => {
    const heute = '2026-10-28';
    const fall = (f: Record<string, unknown>) => pruefe({ status: 'gekuendigt', kuendigungsdatum: '2026-11-11', ende_datum: '2026-11-11', ...f }, heute);
    expect(fall({ status: 'beendet' })).toHaveProperty('fehler');
    expect(pruefe(null, heute)).toHaveProperty('fehler');
    expect(pruefe('gekuendigt', heute)).toHaveProperty('fehler');
    expect(fall({ kuendigungsdatum: '11.11.2026' })).toHaveProperty('fehler');
    expect(fall({ ende_datum: '2026-02-31' })).toHaveProperty('fehler');
    expect(fall({ kuendigungsdatum: '2026-10-27', ende_datum: '2026-10-27' })).toHaveProperty('fehler');
    expect(fall({ ende_datum: '2026-11-10' })).toHaveProperty('fehler');
    expect(fall({ ende_datum: '2027-10-29' })).toHaveProperty('fehler');
    expect(fall({ ende_datum: '2027-10-28' })).not.toHaveProperty('fehler');
  });

  it('prüft vor dem Versand und setzt die Felder im selben Update wie die Stufe', () => {
    // Seit 28.10.2026 aus der Vormerkung, bei aelteren App-Fassungen aus der Anfrage
    const pruefung = handler.indexOf('pruefeKuendigungsfelder(kuendigungRoh');
    expect(pruefung).toBeGreaterThan(0);
    expect(pruefung).toBeLessThan(handler.indexOf('transporter.sendMail('));
    expect(handler).toMatch(/if \('fehler' in geprueft\)[\s\S]{0,250}, 400\)/);
    // Seit 28.10.2026 in bucheStufe(): Stufe und Kündigung in einem Update, für Mail und Post
    const buchen = quelle.slice(quelle.indexOf('async function bucheStufe('), quelle.indexOf('async function vormerkungBeanspruchen('));
    const update = buchen.indexOf("client.from('mietvertrag').update({\n    mahnstufe: b.neueStufe,");
    expect(update).toBeGreaterThan(0);
    expect(buchen.indexOf('...(b.kuendigung ? { ...vertragsfelderDerKuendigung(b.kuendigung)', update)).toBeGreaterThan(update);
    const mail = handler.slice(handler.indexOf('// ── E-Mail: SMTP'));
    expect(mail).toMatch(/await bucheStufe\(supabase, \{[\s\S]{0,250}kuendigung,\s*\}\);/);
    expect(handler).toContain('kuendigungGesetzt: kuendigung !== null && gespeichert');
  });

  it('der Dialog schickt die Felder beim Vormerken mit und setzt den Status nie selbst (30.11.2026)', () => {
    const modal = readFileSync('src/components/dashboard/MahnungErstellungModal.tsx', 'utf-8');
    expect(modal).toMatch(/const kuendigung = mahnstufe >= 3\s*\? \{ \.\.\.fristloseKuendigungFelder\(/);
    expect(modal).toMatch(/versandart: 'vormerken',[\s\S]{0,250}kuendigung: kuendigung \?\? undefined,/);
    // Stufe 3 geht nicht mehr per Mail, also gibt es keinen Ersatzweg im Browser mehr
    expect(modal).not.toContain('versand?.kuendigungGesetzt');
    expect(modal).not.toMatch(/\.from\('mietvertrag'\)\s*\.update\(\{\s*\.\.\.kuendigung/);
  });
});

/**
 * Review 28.10.2026: Die Mail rechnete die Zahlungsfrist am Versandtag (berlinerTag(fristTage)), das PDF
 * am Speichertag. Und ein beendeter Vertrag wäre durch Stufe 3 auf 'gekuendigt' zurückgeholt worden.
 */
describe('send-mahnung: Frist als Datum und kein Zurückholen beendeter Verträge', () => {
  it('nimmt eine Frist als Datum an: echt, nicht vergangen, höchstens 60 Tage', () => {
    const heute = '2026-10-28';
    expect(geladen.pruefeFristDatum('2026-11-04', heute)).toBe('2026-11-04');
    expect(geladen.pruefeFristDatum('2026-10-28', heute)).toBe('2026-10-28');
    expect(geladen.pruefeFristDatum('2026-12-27', heute)).toBe('2026-12-27');
    expect(geladen.pruefeFristDatum('2026-12-28', heute)).toHaveProperty('fehler');
    expect(geladen.pruefeFristDatum('2026-10-27', heute)).toHaveProperty('fehler');
    expect(geladen.pruefeFristDatum('2026-02-30', heute)).toHaveProperty('fehler');
    expect(geladen.pruefeFristDatum(7, heute)).toHaveProperty('fehler');
  });

  it('nennt in der Mail das geprüfte Datum und rechnet nur ohne es ab heute', () => {
    expect(quelle).toContain("const fristFormatted = fristDatum ? fristDatum.split('-').reverse().join('.') : berlinerTag(fristTage);");
    // Mit Vormerkung nennt die Mail Stufe und Betraege des gespeicherten Schreibens (28.10.2026)
    expect(handler).toContain('const htmlBody = generateMahnungHtml(inhalt, fristDatum);');
    expect(handler.indexOf('pruefeFristDatum(fristRoh')).toBeGreaterThan(0);
    expect(handler.indexOf('pruefeFristDatum(fristRoh')).toBeLessThan(handler.indexOf('transporter.sendMail('));
  });

  it('lehnt Stufe 3 für einen beendeten Vertrag vor dem Versand ab und setzt nur laufende Verträge', () => {
    expect(handler).toContain(".select('mahnstufe, status')");
    const pruefung = handler.indexOf("if (vertragVorher.status !== 'aktiv' && vertragVorher.status !== 'gekuendigt')");
    expect(pruefung).toBeGreaterThan(0);
    expect(pruefung).toBeLessThan(handler.indexOf('transporter.sendMail('));
    expect(handler.slice(pruefung, pruefung + 400)).toContain(', 409)');
    expect(quelle).toContain("if (b.kuendigung) stufenUpdate = stufenUpdate.in('status', ['aktiv', 'gekuendigt']);");
  });
});

/**
 * 28.10.2026: Stufe 3 per Post. Es gibt keinen Ersatzweg im Browser — die Kündigungsfelder sind beim
 * Vormerken und bei der Postbuchung Pflicht und kommen beim Versand aus der Vormerkung.
 */
describe('send-mahnung: Stufe 3 beim Vormerken und per Post', () => {
  it('verlangt die Kündigungsfelder für Vormerken und Post vor jeder Buchung', () => {
    const pflicht = handler.indexOf("if (stufe === 3 && versandart !== 'email' && (kuendigungRoh === undefined || kuendigungRoh === null))");
    expect(pflicht).toBeGreaterThan(0);
    expect(pflicht).toBeLessThan(handler.indexOf("if (versandart === 'vormerken') {\n      const betraege"));
    expect(pflicht).toBeLessThan(handler.indexOf('await bucheStufe(', handler.indexOf('// ── Post: beanspruchen')));
  });

  it('prüft eine Vormerkung beim Versand erneut gegen heute und bittet sonst um ein neues Schreiben', () => {
    expect(handler).toMatch(/const abhilfe = ausVormerkung \? ' Bitte ein neues Schreiben erstellen\.' : '';/);
    // Beim Vormerken gegen heute, beim Versand einer Vormerkung gegen Versandtag bzw. Zugang (Review 28.10.2026)
    expect(handler).toContain('pruefeKuendigungsfelder(kuendigungRoh, heuteIso)');
    expect(handler).toContain('pruefeVorgemerkteKuendigung(kuendigungRoh, heuteIso, zugangAm)');
    expect(handler).toContain('pruefeFristDatum(fristRoh, heuteIso)');
  });

  it('der Postweg im Dialog setzt den Status nicht selbst', () => {
    const modal = readFileSync('src/components/dashboard/MahnungErstellungModal.tsx', 'utf-8');
    const post = modal.slice(modal.indexOf('const handlePostBuchen'), modal.indexOf('// Nur der Rückstand zählt: hinge die Rechnung'));
    expect(post.length).toBeGreaterThan(100);
    expect(post).not.toContain(".from('mietvertrag')");
    expect(post).not.toContain('kuendigungGesetzt');
  });
});

describe('send-mahnung: Stufe 3 nur nach § 543 Abs. 2 Satz 1 Nr. 3 BGB (30.10./30.11.2026)', () => {
  it('rechnet mit dem gemeinsamen Rechenkern, nicht mit einer eigenen Kopie', () => {
    expect(quelle).toContain("import { kuendigungsSperrgrund, pruefeKuendigungsrueckstand, type KuendigungsPruefung } from '../_shared/mietkonto.ts';");
    // Die App nimmt denselben Kern und dieselbe Prüfung mit denselben Daten (Forderungen und Zahlungen des Vertrags)
    expect(readFileSync('src/utils/rueckstandsberechnung.ts', 'utf-8')).toContain("from '../../supabase/functions/_shared/mietkonto.ts'");
    const modal = readFileSync('src/components/dashboard/MahnungErstellungModal.tsx', 'utf-8');
    expect(modal).toContain('pruefeKuendigungsrueckstand(konto.vertrag, konto.forderungen, konto.zahlungen, new Date(), rueckstandEingetragen)');
    expect(modal).toContain(': kuendigungsSperrgrund(pruefung);');
    expect(modal).toContain("const fristlosGesperrt = mahnstufe >= 3 && (!pruefung || !pruefung.erreicht);");
    // Der Dialog lädt wie die Function alle Seiten
    const laden = modal.slice(modal.indexOf('async function ladeMahnungKonto('), modal.indexOf('interface MahnungErstellungModalProps'));
    expect(laden.match(/\.range\(von, bis\)/g)).toHaveLength(2);
    expect(laden).toContain(".select('sollmonat, sollbetrag, faelligkeitsdatum, typ, ruecklastschrift_am')");
    expect(laden).toContain(".select('betrag, buchungsdatum, kategorie, zugeordneter_monat')");
  });

  it('prüft vor Kündigungsfeldern und Vormerken', () => {
    const pruefung = handler.indexOf("if (stufe === 3 && versandart !== 'post') {\n      const imSchreiben");
    expect(pruefung).toBeGreaterThan(handler.indexOf('if (stufe !== bisherigeStufe + 1)'));
    expect(pruefung).toBeLessThan(handler.indexOf('const kuendigungRoh ='));
    expect(pruefung).toBeLessThan(handler.indexOf("if (versandart === 'vormerken') {\n      const betraege"));
    const block = handler.slice(pruefung, pruefung + 900);
    expect(block).toContain('await kuendigungsrueckstand(supabase, data.mietvertragId, heuteIso, obergrenzeAusSchreiben(imSchreiben))');
    expect(block).toContain('const sperrgrund = kuendigungsSperrgrund(pruefung);');
    expect(block).toContain('}, 409);');
  });

  it('prüft nicht beim Buchen eines schon aufgegebenen Briefs', () => {
    expect(handler).toContain("if (stufe === 3 && versandart !== 'post') {");
  });

  it('lädt alle Forderungen und Zahlungen seitenweise', () => {
    const laden = ausschnitt('async function kuendigungsrueckstand(');
    expect(laden.match(/\.range\(von, bis\)/g)).toHaveLength(2);
    expect(laden).toContain(".from('mietforderungen')");
    expect(laden).toContain(".from('zahlungen')");
  });

  it('nimmt den Betrag im Schreiben als Obergrenze, einen unlesbaren nicht', () => {
    const code = ts.transpileModule(ausschnitt('function obergrenzeAusSchreiben('), {
      compilerOptions: { target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const grenze = new Function(`${code}\nreturn obergrenzeAusSchreiben;`)() as (s: unknown) => number | null;
    expect(grenze(900)).toBe(900);
    expect(grenze('900')).toBe(900);
    expect(grenze(undefined)).toBeNull();
    expect(grenze('abc')).toBeNull();
    expect(grenze(-5)).toBeNull();
    // Fehlt der Wert im Schreiben, gilt die Datenbank allein — nicht 0 €
    expect(grenze(null)).toBeNull();
    expect(grenze('')).toBeNull();
    expect(grenze(0)).toBe(0);
  });
});

/**
 * Abnahmeprüfung 30.11.2026 (1.1, 1.5, 1.9): Stufe 3 nur schriftlich, Kündigung ohne Vertragsende, Pflichtangaben.
 */
describe('send-mahnung: Schriftform, Räumungsfrist und Pflichtangaben (30.11.2026)', () => {
  it('lehnt den Mailversand der Stufe 3 ab, bevor Empfänger geprüft oder Mails versendet werden', () => {
    const ablehnung = handler.indexOf("if (stufe === 3 && versandart === 'email') {\n      return antwort({ error: STUFE3_NUR_SCHRIFTLICH }, 400);");
    expect(ablehnung).toBeGreaterThan(handler.indexOf('const stufe = ausVormerkung'));
    expect(ablehnung).toBeLessThan(handler.indexOf('pruefeEmpfaenger('));
    expect(ablehnung).toBeLessThan(handler.indexOf('transporter.sendMail('));
    // Dieselbe Anweisung wie im Dialog
    const kern = 'ausdrucken, eigenhändig unterschreiben und per Einwurf-Einschreiben oder Bote zustellen';
    expect(STUFE3_SCHRIFTFORM_HINWEIS).toContain(kern);
    expect(quelle).toMatch(new RegExp(`const STUFE3_NUR_SCHRIFTLICH = '[^']*${kern}[^']*Es wurde nichts versendet\\.';`));
    // Der Mailtext kündigt nicht mehr
    expect(quelle).not.toContain('Mit dem beigefügten Schreiben kündigen wir');
    expect(quelle).not.toContain('und letzte Mahnung');
  });

  it('bucht eine Mail der Stufe 3 aus der Zeit davor beim Klären nicht als Kündigung', () => {
    const nachbuchen = handler.slice(handler.indexOf('const versandNachbuchen = async'), handler.indexOf('// E-Mail: Ob die Mail raus ist'));
    const stufe3 = nachbuchen.indexOf('if (!stufeSteht && Number(vormerkung.stufe) === 3) {');
    expect(stufe3).toBeGreaterThan(0);
    expect(stufe3).toBeLessThan(nachbuchen.indexOf('await bucheStufe('));
    expect(nachbuchen).toContain('} else if (!stufeSteht && bisherigeStufe === Number(vormerkung.stufe) - 1) {');
  });

  it('setzt bei der Kündigung nur Status und Räumungsfrist, nie ein Vertragsende (§ 546a BGB)', () => {
    const code = ts.transpileModule(ausschnitt('function vertragsfelderDerKuendigung('), {
      compilerOptions: { target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const felder = new Function(`${code}\nreturn vertragsfelderDerKuendigung;`)() as (k: unknown) => Record<string, unknown>;
    const ausDemDialog = fristloseKuendigungFelder(14, new Date(2026, 10, 30));
    expect(felder(ausDemDialog)).toEqual({ status: 'gekuendigt', raeumungsfrist_bis: '2026-12-14' });
    expect(felder(ausDemDialog)).not.toHaveProperty('ende_datum');
    expect(felder(ausDemDialog)).not.toHaveProperty('kuendigungsdatum');
  });

  it('nennt die Gesellschaft mit Pflichtangaben nach § 35a GmbHG, nicht „NilImmo“', () => {
    expect(quelle).not.toMatch(/NilImmo/);
    expect(quelle).toContain("import { FIRMA, pflichtangabenHtml, pflichtangabenText } from '../_shared/firma.ts';");
    const code = ts.transpileModule(
      [ausschnitt('function htmlText('), ausschnitt('function berlinerTag('), ausschnitt('function generateMahnungHtml('),
        ausschnitt('function htmlZuText('), ausschnitt('function mahnungText(')].join('\n'),
      { compilerOptions: { target: ts.ScriptTarget.ES2020 } }
    ).outputText;
    const { generateMahnungHtml, mahnungText } = new Function('FIRMA', 'pflichtangabenHtml', 'pflichtangabenText',
      `${code}\nreturn { generateMahnungHtml, mahnungText };`)(FIRMA, pflichtangabenHtml, pflichtangabenText) as {
      generateMahnungHtml: (d: Record<string, unknown>, frist: string | null) => string;
      mahnungText: (html: string) => string;
    };
    const html = generateMahnungHtml({
      mahnstufe: 2, recipientName: 'A <b>B</b>', immobilieName: 'Haus', immobilieAdresse: 'Weg 1', rueckstandBetrag: 500,
      mahngebuehren: 22, verzugszinsen: 0, zusaetzlicheKosten: 0, gesamtbetrag: 522, zahlungsfristTage: 7,
    }, '2026-12-07');
    for (const wert of [FIRMA.name, FIRMA.register.gericht, FIRMA.register.nummer, FIRMA.geschaeftsfuehrer]) {
      expect(html).toContain(wert);
    }
    expect(html).toContain('A &lt;b&gt;B&lt;/b&gt;');
    expect(html).toContain('07.12.2026');
    const text = mahnungText(html);
    expect(text).toContain(pflichtangabenText());
    // Pflichtangaben nur einmal, auch im Textteil
    expect(text.split(FIRMA.register.nummer)).toHaveLength(2);
  });
});
