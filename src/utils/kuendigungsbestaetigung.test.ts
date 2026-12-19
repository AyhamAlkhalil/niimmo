import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { anredeDerMail, bestaetigungsMail } from '../../supabase/functions/_shared/kuendigungsbestaetigungMail';
import { pflichtangabenText } from '../../supabase/functions/_shared/firma';
import { vertragsfelderDerKuendigung } from '../../supabase/functions/_shared/vermieterKuendigung';
import {
  anredeAusDatenbank,
  anredeFuerSchreiben,
  anschriftDerMietsache,
  anschriftZeile,
  auszugNachKuendigungsdatum,
  briefanrede,
  empfaengerDerAuswahl,
  mailadressenDerMieter,
  mietobjekt,
  raeumungVorKuendigung,
  vorausgewaehlteEmpfaenger,
  type BestaetigungsDaten,
} from './kuendigungsbestaetigung';
import { generateKuendigungPdf, generateKuendigungsbestaetigungPdf, type KuendigungPdfData } from './kuendigungPdfGenerator';
import { BESTAETIGUNG_MAIL_STARTVORLAGE } from '../../supabase/functions/_shared/kuendigungsbestaetigungMail';
import {
  BESTAETIGUNG_KATALOG, BESTAETIGUNG_STARTVORLAGE, KUENDIGUNG_KATALOG, KUENDIGUNG_STARTVORLAGE, bestaetigungKontext, kuendigungKontext,
} from '../../supabase/functions/_shared/kuendigungVorlage';
import { rendereVorlage } from '../../supabase/functions/_shared/schreibvorlage';
import type { Unterzeichner } from './unterzeichner';

// Erfundene Unterzeichner; die echten stehen seit 02.11.2026 in der Tabelle briefunterzeichner
const UNTERZEICHNER_A: Unterzeichner = { email: 'muster@niimmo.de', kontaktname: 'Frau Maria Muster, M. A.', unterschrift: 'Maria Muster (M. A.)', funktion: 'Hausverwaltung', telefon: '05138 - 600 72 70' };
const UNTERZEICHNER_B: Unterzeichner = { email: 'vogel@niimmo.de', kontaktname: 'Herr Bernd Vogel', unterschrift: 'Bernd Vogel', funktion: 'Prokurist', telefon: '05138 - 600 72 77' };

const BASIS: BestaetigungsDaten = {
  mieter: [{ vorname: 'Anna', nachname: 'Beispiel', anrede: 'Frau' }],
  strasse: 'Musterstraße 1',
  plzOrt: '31319 Sehnde',
  einheitBezeichnung: 'WE 03',
  immobilieAdresse: 'Musterstraße 1, 31319 Sehnde',
  vertragsart: 'wohnraum',
  einheitentyp: 'Wohnung',
  vertragStart: '2020-02-01',
  vertragsende: '2026-12-31',
  schreibenVom: '2026-09-10',
  eingangAm: '2026-09-12',
  datum: '2026-09-16',
  hatKaution: true,
  neueAnschriftBekannt: false,
};

/** Absätze des Schreibens nach der Startfassung der Schreibvorlage (seit 19.12.2026, vorher fest im Code) */
const absaetzeAus = (s: ReturnType<typeof rendereVorlage>) =>
  s.teile.flatMap((t) => (t.art === 'absatz' ? [t.text] : t.art === 'liste' ? t.punkte : []));
const bestaetigungsAbsaetze = (d: BestaetigungsDaten) =>
  absaetzeAus(rendereVorlage(BESTAETIGUNG_STARTVORLAGE, bestaetigungKontext(d), BESTAETIGUNG_KATALOG));
const KUENDIGUNG: KuendigungPdfData = {
  anrede: '', mieterName: 'Max Probe', mieterNachname: 'Probe', mieterAdresse: 'Musterstraße 1', mieterPlzOrt: '31319 Sehnde',
  einheitBezeichnung: 'WE 03', immobilieAdresse: 'Musterstraße 1, 31319 Sehnde', vertragStart: '01.02.2020', kuendigungsdatum: '31.05.2027',
  kuendigungsgrund: '', kuendigungstyp: 'ordentlich', datum: '16.11.2026', auszugsdatum: '31.05.2027', unterzeichner: UNTERZEICHNER_A,
};
const kuendigung = (d: Partial<KuendigungPdfData>) =>
  rendereVorlage(KUENDIGUNG_STARTVORLAGE, kuendigungKontext({ ...KUENDIGUNG, ...d }), KUENDIGUNG_KATALOG);

describe('Anrede', () => {
  it('beugt je Person und setzt „Herrn" in die Anschrift', () => {
    expect(anschriftZeile({ vorname: 'Max', nachname: 'Beispiel', anrede: 'Herr' })).toBe('Herrn Max Beispiel');
    expect(anschriftZeile({ vorname: 'Anna', nachname: 'Beispiel', anrede: 'Frau' })).toBe('Frau Anna Beispiel');
    expect(anschriftZeile({ vorname: 'Kim', nachname: 'Beispiel', anrede: 'ohne' })).toBe('Kim Beispiel');
  });

  it('grüßt mehrere Mieter einzeln statt „Sehr geehrte/r"', () => {
    expect(briefanrede([
      { vorname: 'Anna', nachname: 'Beispiel', anrede: 'Frau' },
      { vorname: 'Max', nachname: 'Probe', anrede: 'Herr' },
    ])).toBe('Sehr geehrte Frau Beispiel, sehr geehrter Herr Probe,');
  });

  it('grüßt neutral, sobald eine Anrede fehlt — statt zu raten', () => {
    expect(briefanrede([
      { vorname: 'Anna', nachname: 'Beispiel', anrede: 'Frau' },
      { vorname: 'Kim', nachname: 'Probe', anrede: 'ohne' },
      { vorname: 'Max', nachname: 'Test', anrede: 'Herr' },
    ])).toBe('Guten Tag Anna Beispiel, Kim Probe und Max Test,');
  });

  it('fällt ohne Mieter auf die allgemeine Anrede zurück', () => {
    expect(briefanrede([])).toBe('Sehr geehrte Damen und Herren,');
    expect(briefanrede([{ vorname: ' ', nachname: '', anrede: 'Herr' }])).toBe('Sehr geehrte Damen und Herren,');
  });

  it('übernimmt nur eindeutige Werte aus mieter.anrede', () => {
    expect(anredeAusDatenbank('Frau')).toBe('Frau');
    expect(anredeAusDatenbank(' herr ')).toBe('Herr');
    expect(anredeAusDatenbank('Herr Dr.')).toBe('ohne');
    expect(anredeAusDatenbank(null)).toBe('ohne');
  });
});

describe('Brieftext', () => {
  it('nennt Schreiben, Zugang und Vertragsende mit deutschem Datum', () => {
    const text = bestaetigungsAbsaetze(BASIS).join(' ');
    expect(text).toContain('Eingang Ihrer Kündigung vom 10.09.2026, die uns am 12.09.2026 zugegangen ist.');
    expect(text).toContain('über die Wohnung WE 03, Musterstraße 1, 31319 Sehnde, begründet durch den Mietvertrag vom 01.02.2020, endet damit zum 31.12.2026.');
  });

  it('lässt fehlende Eingangsangaben weg, statt Platzhalter zu drucken', () => {
    const text = bestaetigungsAbsaetze({ ...BASIS, schreibenVom: null, eingangAm: null, vertragStart: null }).join(' ');
    expect(text).toContain('wir bestätigen den Eingang Ihrer Kündigung.');
    expect(text).not.toContain('N/A');
    expect(text).not.toContain('TT.MM');
    expect(text).toContain('Sehnde endet damit zum 31.12.2026.');
  });

  it('widerspricht der stillschweigenden Verlängerung', () => {
    expect(bestaetigungsAbsaetze(BASIS).join(' ')).toContain('§ 545 BGB');
  });

  // Abnahmeprüfung 30.11.2026, Befund 1.2: ein Ende vor Ablauf der Frist nur ausdrücklich als Einverständnis
  it('formuliert ein bestätigtes vorzeitiges Ende als Einverständnis statt „endet damit“', () => {
    const text = bestaetigungsAbsaetze({ ...BASIS, einvernehmlich: true, fruehestesEnde: '2027-02-28' }).join(' ');
    expect(text).toContain('frühestens zum 28.02.2027');
    expect(text).toContain('Mit der von Ihnen gewünschten vorzeitigen Beendigung zum 31.12.2026 sind wir einverstanden');
    expect(text).toContain('im gegenseitigen Einvernehmen zum 31.12.2026');
    expect(text).not.toContain('endet damit zum');
    expect(text).toContain('§ 545 BGB');
  });

  it('bleibt bei „endet damit“, wenn das Ende die Frist einhält', () => {
    // einvernehmlich ohne früheres gesetzliches Ende ändert nichts
    expect(bestaetigungsAbsaetze({ ...BASIS, einvernehmlich: true, fruehestesEnde: '2026-12-31' }).join(' '))
      .toContain('endet damit zum 31.12.2026.');
    expect(bestaetigungsAbsaetze({ ...BASIS, einvernehmlich: false, fruehestesEnde: '2027-02-28' }).join(' '))
      .toContain('endet damit zum 31.12.2026.');
  });

  it('richtet sich nach dem Einheitentyp statt immer „Wohnung" zu schreiben', () => {
    // vertragsart steht live überall auf dem Vorgabewert 'wohnraum'
    const stellplatz = bestaetigungsAbsaetze({ ...BASIS, einheitentyp: 'Stellplatz' }).join(' ');
    expect(stellplatz).toContain('über den Stellplatz');
    expect(stellplatz).toContain('Rückgabe des Stellplatzes');
    expect(stellplatz).not.toContain('Wohnung');
    expect(stellplatz).not.toContain('Zählerstände');
    expect(stellplatz).not.toContain('Versorgungsverträge');

    expect(mietobjekt('wohnraum', 'Gewerbe').akkusativ).toBe('die Gewerbeeinheit');
    expect(mietobjekt('wohnraum', 'Garage').genitiv).toBe('der Garage');
    expect(mietobjekt('wohnraum', 'Haus (Doppelhaushälfte, Reihenhaus)').akkusativ).toBe('das Haus');
    expect(mietobjekt('wohnraum', 'Sonstiges').akkusativ).toBe('das Mietobjekt');
    expect(mietobjekt('wohnraum', null).akkusativ).toBe('die Wohnung');
    // eine bewusst gesetzte Vertragsart geht vor
    expect(mietobjekt('gewerbe', 'Wohnung').akkusativ).toBe('die Gewerbeeinheit');
  });

  it('erwähnt Kaution und neue Anschrift nur, wenn sie fehlen bzw. bestehen', () => {
    const ohne = bestaetigungsAbsaetze({ ...BASIS, hatKaution: false, neueAnschriftBekannt: true }).join(' ');
    expect(ohne).not.toContain('Mietkaution');
    expect(ohne).not.toContain('neue Anschrift');
    const mit = bestaetigungsAbsaetze(BASIS).join(' ');
    expect(mit).toContain('Mietkaution');
    expect(mit).toContain('neue Anschrift');
  });

  it('ersetzt mit Freitext den Standardtext und behält die Hinweise', async () => {
    const text = textAusPdf(await bytesVon(await generateKuendigungsbestaetigungPdf({
      ...BASIS,
      unterzeichner: UNTERZEICHNER_A,
      freitext: 'Erster Absatz\nmit Umbruch.\n\n\nZweiter Absatz.',
      bemerkungen: 'Schlüssel bitte im Büro abgeben.',
    }, BESTAETIGUNG_STARTVORLAGE)));
    expect(text).toContain('Erster Absatz mit Umbruch. Zweiter Absatz. Ergänzende Hinweise: Schlüssel bitte im Büro abgeben.');
    expect(text).not.toContain('§ 545');
  });
});

describe('Mailadressen der Mieter', () => {
  it('zerlegt weitere_mails wie send-mahnung und entfernt Dubletten', () => {
    expect(mailadressenDerMieter([
      { hauptmail: ' Anna@Example.org ', weitere_mails: 'anna@example.org; zweit@example.org, kein-eintrag' },
      { hauptmail: null, weitere_mails: null },
      { hauptmail: 'max@example.org', weitere_mails: '' },
    ])).toEqual(['anna@example.org', 'zweit@example.org', 'max@example.org']);
  });
});

// ─── PDF ──────────────────────────────────────────────────────────────────────

const WINANSI: Record<number, string> = { 0x96: '–', 0x97: '—', 0x84: '„', 0x93: '“' };

function rohtext(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1');
}

/** Textstücke in Zeichenreihenfolge, Leerraum vereinheitlicht (Blocksatz setzt Wort für Wort). */
function textAusPdf(bytes: Uint8Array): string {
  const stuecke: string[] = [];
  const muster = /\((?:\\.|[^\\()])*\)/g;
  const roh = rohtext(bytes);
  let t: RegExpExecArray | null;
  while ((t = muster.exec(roh)) !== null) {
    stuecke.push(
      t[0].slice(1, -1)
        .replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)))
        .replace(/\\([()\\])/g, '$1')
    );
  }
  return stuecke.join(' ')
    .replace(/[\u0080-\u009f]/g, z => WINANSI[z.charCodeAt(0)] ?? z)
    .replace(/\s+/g, ' ');
}

async function bytesVon(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

describe('Kündigungsbestätigung als PDF', () => {
  it('trägt Betreff, Anschrift, Anrede, Vertragsende und Unterschrift', async () => {
    const text = textAusPdf(await bytesVon(await generateKuendigungsbestaetigungPdf({
      ...BASIS,
      unterzeichner: UNTERZEICHNER_B,
      mieter: [
        { vorname: 'Anna', nachname: 'Beispiel', anrede: 'Frau' },
        { vorname: 'Max', nachname: 'Probe', anrede: 'Herr' },
      ],
    }, BESTAETIGUNG_STARTVORLAGE)));
    // Betreff seit 31.10.2026 wie in der Briefvorlage; die Einheit steht im Text
    expect(text).toContain('Bestätigung Ihrer Kündigung – Musterstraße 1, 31319 Sehnde');
    expect(text).toContain('WE 03, Musterstraße 1, 31319 Sehnde');
    expect(text).toContain('Frau Anna Beispiel');
    expect(text).toContain('Herrn Max Probe');
    expect(text).toContain('Sehr geehrte Frau Beispiel, sehr geehrter Herr Probe,');
    expect(text).toContain('Sehnde, 16.09.2026');
    expect(text).toContain('endet damit zum 31.12.2026.');
    expect(text).toContain(UNTERZEICHNER_B.unterschrift);
    expect(text).toContain(UNTERZEICHNER_B.telefon);
    for (const wert of [UNTERZEICHNER_A.kontaktname, UNTERZEICHNER_A.unterschrift, UNTERZEICHNER_A.telefon]) {
      expect(text).not.toContain(wert);
    }
    expect(text).toContain('HRB 208111');
  });

  it('schreibt nach einem Seitenumbruch in Brieftextschrift weiter, nicht in der Fußzeilenschrift', async () => {
    const lang = Array.from({ length: 45 }, (_, i) => `Absatz ${i} mit etwas Text, der eine Zeile füllt.`).join('\n\n');
    const roh = rohtext(await bytesVon(await generateKuendigungsbestaetigungPdf({ ...BASIS, unterzeichner: UNTERZEICHNER_A, freitext: lang }, BESTAETIGUNG_STARTVORLAGE)));
    const seiten = roh.split(/\bstream\b/).filter(s => s.includes(' Tf'));
    expect(seiten.length).toBeGreaterThan(1);
    // Briefschrift der Vorlage seit 31.10.2026: 11 pt
    for (const folgeseite of seiten.slice(1)) {
      expect(folgeseite.match(/\/F\d+ ([\d.]+) Tf/)?.[1]).toBe('11');
    }
  });

  it('lässt das Kündigungsschreiben durch den gemeinsamen Briefrahmen unverändert', async () => {
    const text = textAusPdf(await bytesVon(await generateKuendigungPdf({
      anrede: 'Herr',
      mieterName: 'Max Probe',
      mieterNachname: 'Probe',
      mieterAdresse: 'Musterstraße 1',
      mieterPlzOrt: '31319 Sehnde',
      einheitBezeichnung: 'WE 03',
      immobilieAdresse: 'Musterstraße 1, 31319 Sehnde',
      vertragStart: '01.02.2020',
      kuendigungsdatum: '31.12.2026',
      kuendigungsgrund: 'Eigenbedarf',
      kuendigungstyp: 'ordentlich',
      datum: '16.09.2026',
      auszugsdatum: '31.12.2026',
      unterzeichner: UNTERZEICHNER_A,
    }, KUENDIGUNG_STARTVORLAGE)));
    expect(text).toContain('Kündigung des Mietvertrages – Musterstraße 1, 31319 Sehnde');
    // Seit 27.10.2026 gebeugt statt „Sehr geehrte/r Herr Probe,“, Anschrift „Herrn“ (anredeFuerSchreiben)
    expect(text).toContain('Herrn Max Probe');
    expect(text).toContain('Sehr geehrter Herr Probe,');
    // Seit 30.11.2026 mit „hilfsweise zum nächstzulässigen Termin“
    expect(text).toContain('ordentlich zum 31.12.2026, hilfsweise zum nächstzulässigen Termin.');
    expect(text).toContain('Grund der Kündigung: Eigenbedarf');
    expect(text).toContain('Mit freundlichem Gruß');
    // Seit 31.10.2026 ohne „in der“, das nur zu einer Straße passte
    expect(text).toContain('über die Wohnung Musterstraße 1, 31319 Sehnde, WE 03, begründet');
    expect(text).toContain(UNTERZEICHNER_A.kontaktname);
    expect(text).toContain(UNTERZEICHNER_A.unterschrift);
    expect(text).not.toContain(UNTERZEICHNER_B.kontaktname);
    expect(text).not.toContain(UNTERZEICHNER_B.telefon);
  });

  // Abnahmeprüfung 30.11.2026, Befund 1.8: § 573 Abs. 3 BGB verlangt die Gründe im Schreiben
  it('druckt die ausgeführten Gründe mit der Vorschrift, auch neben eigenem Brieftext', async () => {
    const basis = {
      anrede: '', mieterName: 'Max Probe', mieterNachname: 'Probe', mieterAdresse: 'Musterstraße 1', mieterPlzOrt: '31319 Sehnde',
      einheitBezeichnung: 'WE 03', immobilieAdresse: 'Musterstraße 1, 31319 Sehnde', vertragStart: '01.02.2020',
      kuendigungsdatum: '31.05.2027', kuendigungsgrund: 'Eigenbedarf', kuendigungstyp: 'ordentlich' as const, datum: '16.11.2026',
      auszugsdatum: '31.05.2027', unterzeichner: UNTERZEICHNER_A,
      begruendung: 'Unsere Tochter Erika Muster zieht mit ihrer Familie nach Sehnde und benötigt die Wohnung.',
    };
    const text = textAusPdf(await bytesVon(await generateKuendigungPdf(basis, KUENDIGUNG_STARTVORLAGE)));
    expect(text).toContain('Die Kündigung stützen wir auf folgende Gründe (§ 573 Abs. 3 BGB) — Eigenbedarf:');
    expect(text).toContain('Unsere Tochter Erika Muster zieht');
    const frei = textAusPdf(await bytesVon(await generateKuendigungPdf({ ...basis, freitext: 'Eigener Text zur Kündigung.' }, KUENDIGUNG_STARTVORLAGE)));
    expect(frei).toContain('Eigener Text zur Kündigung.');
    expect(frei).toContain('Unsere Tochter Erika Muster zieht');
  });

  it('nennt die Vorschrift nach Kündigungsart und nur bei Wohnraum', () => {
    const kuendigungsgruendeEinleitung = (d: Partial<KuendigungPdfData>) =>
      absaetzeAus(kuendigung(d)).find((a) => a.startsWith('Die Kündigung stützen wir')) ?? null;
    const g = { kuendigungsgrund: 'Vertragsverletzung', begruendung: 'Wiederholte Ruhestörung.' };
    expect(kuendigungsgruendeEinleitung({ ...g, kuendigungstyp: 'ausserordentlich_fristlos' })).toContain('(§ 569 Abs. 4 BGB)');
    expect(kuendigungsgruendeEinleitung({ ...g, kuendigungstyp: 'ausserordentlich_mit_frist' })).toContain('(§ 573d Abs. 1, § 573 Abs. 3 BGB)');
    expect(kuendigungsgruendeEinleitung({ ...g, kuendigungstyp: 'ordentlich', mietart: 'garage_stellplatz' }))
      .toBe('Die Kündigung stützen wir auf folgende Gründe — Vertragsverletzung:');
    expect(kuendigungsgruendeEinleitung({ kuendigungsgrund: '', begruendung: ' ', kuendigungstyp: 'ordentlich' })).toBeNull();
    expect(kuendigungsgruendeEinleitung({ kuendigungsgrund: 'Sonstiges', begruendung: 'Abriss des Gebäudes.', kuendigungstyp: 'ordentlich' }))
      .toBe('Die Kündigung stützen wir auf folgende Gründe (§ 573 Abs. 3 BGB):');
  });

  it('Betreff wie in der Vorlage: Art der Kündigung – Anschrift', () => {
    expect(kuendigung({ kuendigungstyp: 'ausserordentlich_fristlos', immobilieAdresse: 'Musterweg 2, 31319 Sehnde' }).betreff)
      .toBe('Außerordentliche fristlose Kündigung des Mietvertrages – Musterweg 2, 31319 Sehnde');
    expect(kuendigung({ kuendigungstyp: 'ordentlich', immobilieAdresse: ' ' }).betreff).toBe('Kündigung des Mietvertrages');
  });

  it('nennt die Mietsache ohne leere Teile', () => {
    expect(anschriftDerMietsache('Musterweg 2, 31319 Sehnde', 'WE 3')).toBe('Musterweg 2, 31319 Sehnde, WE 3');
    expect(anschriftDerMietsache(' Musterweg 2 ', '')).toBe('Musterweg 2');
    expect(anschriftDerMietsache(null, undefined)).toBe('');
  });
});

/**
 * Die Edge Function verschickt Post an Mieter. Die Regeln aus
 * docs/architektur.md §7 gelten auch für sie — geprüft am Quelltext, weil
 * Deno-Code hier nicht läuft.
 */
describe('send-kuendigungsbestaetigung hält die Versandregeln ein', () => {
  const quelle = readFileSync('supabase/functions/send-kuendigungsbestaetigung/index.ts', 'utf-8');
  const config = readFileSync('supabase/config.toml', 'utf-8');

  it('ist eingetragen und prüft Login und Admin-Rolle selbst', () => {
    expect(config).toContain('[functions.send-kuendigungsbestaetigung]');
    expect(quelle).toContain('auth.getUser()');
    expect(quelle).toMatch(/authError \|\| !userData\?\.user\?\.id/);
    expect(quelle).toContain("rpc('is_admin'");
    // Service-Role erst nach bestandener Prüfung
    expect(quelle.indexOf('dienstSchluessel()')).toBeGreaterThan(quelle.indexOf('auth.getUser()'));
  });

  it('nimmt Anhang und Empfänger nicht ungeprüft aus dem Request', () => {
    expect(quelle).toContain('kuendigungen/${mietvertragId}/');
    expect(quelle).toContain("'..'");
    expect(quelle).toContain('hauptmail');
    expect(quelle).toContain('weitere_mails');
  });

  it('lässt den rohen Text des Hauptfelds nicht als eine Adresse zu (28.10.2026)', () => {
    // „a@x.de, b@y.de“ ging sonst als eine Empfängerzeile an beide, ohne Einzelprüfung;
    // die App sendet nur zerlegte Adressen
    expect(quelle).not.toMatch(/erlaubt\.add\(m\.hauptmail/);
    expect(quelle).not.toMatch(/erlaubt\.add\(m\?\.hauptmail/);
    expect(quelle.match(/erlaubt\.add\(/g)).toHaveLength(1);
  });

  // Abnahmeprüfung 30.11.2026, Befund 1.9: Pflichtangaben nach § 35a GmbHG aus _shared/firma.ts statt eigener Kopie
  // Betreff, Text und HTML seit 06.12.2026 in _shared/kuendigungsbestaetigungMail.ts (der MCP-Server zeigt dieselbe Mail)
  const mailQuelle = readFileSync('supabase/functions/_shared/kuendigungsbestaetigungMail.ts', 'utf-8');

  it('trägt die Pflichtangaben im HTML- und im Textteil', () => {
    expect(quelle).toContain('from "../_shared/kuendigungsbestaetigungMail.ts"');
    // Seit 19.12.2026 steht der Wortlaut in der Vorlage, die Firmendaten kommen als Platzhalter aus firma.ts
    expect(quelle).toContain('mailvorlageFuerVersand(');
    for (const q of [quelle, mailQuelle]) {
      expect(q).not.toContain('Egestorffstraße 11');
      expect(q).not.toContain('NilImmo');
    }
    const mail = bestaetigungsMail({
      anrede: 'Sehr geehrte Frau <b>Probe</b>,', vertragsart: 'wohnraum', einheitentyp: 'Garage', lage: 'Weg 1', vertragsende: '2027-01-31',
    }, BESTAETIGUNG_MAIL_STARTVORLAGE);
    expect(mail.betreff).toBe('Bestätigung Ihrer Kündigung – Weg 1');
    expect(mail.text).toContain('Das Mietverhältnis über die Garage Weg 1 endet zum 31.01.2027.');
    expect(mail.text).toContain(pflichtangabenText());
    expect(mail.html).toContain('Frau &lt;b&gt;Probe&lt;/b&gt;');
    expect(mail.anhangName).toBe('Kuendigungsbestaetigung_31-01-2027.pdf');
  });

  it('nimmt nur eine einzeilige Anrede mit Komma vom Client', () => {
    expect(anredeDerMail('Sehr geehrter Herr Probe,')).toBe('Sehr geehrter Herr Probe,');
    expect(anredeDerMail('Hallo\nWelt,')).toBe('Hallo Welt,');
    expect(anredeDerMail('ohne Komma')).toBe('Sehr geehrte Damen und Herren,');
    expect(anredeDerMail(undefined)).toBe('Sehr geehrte Damen und Herren,');
    expect(anredeDerMail(`${'x'.repeat(200)},`)).toBe('Sehr geehrte Damen und Herren,');
  });

  it('liest das Vertragsende aus der Datenbank und pinnt supabase-js', () => {
    expect(quelle).toMatch(/ende_datum \|\| .*kuendigungsdatum/);
    expect(quelle).toContain('supabase-js@2.49.1');
  });
});

/**
 * Review 17.09.2026: Die Vorschau läuft 400 ms hinter dem Formular her. Ohne
 * Sperre ließ sich in dieser Zeit das alte PDF speichern und versenden, während
 * der Dialog den neuen Stand als gespeichert meldete.
 */
describe('Kündigungsbestätigung speichert nur, was die Vorschau zeigt', () => {
  const dialog = readFileSync('src/components/dashboard/termination/KuendigungsbestaetigungDialog.tsx', 'utf-8');

  it('sperrt Speichern und Senden, solange die Vorschau nicht zum Formular passt', () => {
    expect(dialog).toContain('const vorschauAktuell = pdfBlob !== null && blobSignatur === signatur;');
    expect(dialog.match(/disabled=\{!vorschauAktuell/g)?.length).toBe(2);
  });

  it('merkt sich den Stand des erzeugten PDFs, nicht den des Formulars', () => {
    expect(dialog).toContain('setGespeichert({ pfad, signatur: stand });');
    expect(dialog).toContain('if (stand !== signatur) throw new Error(');
  });
});

/**
 * Kundenauskunft 24.09.2026: Gekündigt wird praktisch immer vom Mieter; eine
 * fristlose Kündigung durch uns ergibt sich aus der Mahnung. Der Dialog führt
 * deshalb zuerst zur Mieterkündigung und von dort zur Bestätigung.
 */
describe('Kündigungsdialog führt mit der Mieterkündigung zur Bestätigung', () => {
  const dialog = readFileSync('src/components/dashboard/termination/TerminationDialog.tsx', 'utf-8');

  it('öffnet mit dem Reiter „Mieter hat gekündigt"', () => {
    expect(dialog).toContain('useState<string>("upload")');
    expect(dialog).toContain('setActiveTab("upload")');
    expect(dialog.indexOf('Mieter hat gekündigt')).toBeLessThan(dialog.indexOf('Wir kündigen'));
  });

  it('verlangt kein hochgeladenes Schreiben und gibt die Eingangsdaten weiter', () => {
    // Seit 30.11.2026 sperrt zusätzlich die Kündigungsfrist (uploadSperre), nicht das fehlende Schreiben
    expect(dialog).toContain('disabled={isUploading || !uploadKuendigungsdatum || !!uploadSperre}');
    expect(dialog).not.toMatch(/uploadSperre[^\n]*selectedFile/);
    expect(dialog).toContain('onUploadErfolg?.({ schreibenVom: schreibenVom || null, eingangAm: eingangAm || null, kuendigungsart: mieterArt, abweichung: bestaetigteAbweichung })');
  });

  // Review 30.11.2026: Eingang nicht still mit heute vorbelegen, Mietende nicht automatisch auf das früheste setzen
  it('belegt Eingang und Mietende der Mieterkündigung nicht still vor', () => {
    expect(dialog).toContain('setEingangAm("");');
    expect(dialog).not.toMatch(/setUploadKuendigungsdatum\(alt => folgtVorgabe/);
    expect(dialog).toContain('Frühestes Ende übernehmen ({datumText(mieterFrist.fruehestesEnde)})');
    const bestaetigung = readFileSync('src/components/dashboard/termination/KuendigungsbestaetigungDialog.tsx', 'utf-8');
    expect(bestaetigung).toContain('setEingangAm(vorbelegung?.eingangAm ?? "");');
    expect(bestaetigung).not.toContain(': heuteIso());');
  });

  // Review 30.11.2026 (Folge von Befund 1.5): fristlos nur Status und Räumungsfrist, Vertragsende erst mit der Rückgabe
  it('setzt bei fristloser Kündigung raeumungsfrist_bis statt ende_datum', () => {
    // Seit 11.12.2026 aus _shared/vermieterKuendigung.ts (Claude spricht dieselbe Kündigung aus)
    expect(dialog).toContain('const vertragsfelder = vertragsfelderDerKuendigung(kuendigungstyp, vertragsende);');
    const jetzt = new Date('2026-12-11T10:00:00Z');
    expect(vertragsfelderDerKuendigung('ausserordentlich_fristlos', '2026-12-25', jetzt))
      .toEqual({ status: 'gekuendigt', raeumungsfrist_bis: '2026-12-25', aktualisiert_am: jetzt.toISOString() });
    expect(vertragsfelderDerKuendigung('ordentlich', '2027-03-31', jetzt))
      .toEqual({ status: 'gekuendigt', kuendigungsdatum: '2027-03-31', ende_datum: '2027-03-31', aktualisiert_am: jetzt.toISOString() });
    expect(dialog).toMatch(/\.update\(vertragsfelder\)\s*\.eq\('id', vertragId\)\s*\.select\('id'\)/);
  });

  // Abnahmeprüfung 30.11.2026, Befunde 1.2 und 1.8
  it('prüft die Kündigungsfrist in beiden Reitern und verlangt bei Wohnraum ausgeführte Gründe', () => {
    expect(dialog).toContain("kuendigender: 'mieter', zugang: eingangAm");
    // Kündigung durch uns: Fristen und Gründe seit 11.12.2026 aus _shared/vermieterKuendigung.ts
    expect(dialog).toContain('const vermieterPruefungGesamt = vermieterFristSperre({');
    expect(dialog).toContain('zugang: zugangMieter,');
    expect(dialog).toContain('|| zahlungsverzugFristlos || !!manuellSperre}');
    expect(dialog).toContain('begruendung.trim().length < MIN_BEGRUENDUNG');
    expect(dialog).not.toContain('value="Modernisierung"');
  });
});

describe('mailadressenDerMieter mit zwei Adressen im Hauptfeld', () => {
  it('zerlegt auch die Hauptadresse und verwirft Unlesbares', () => {
    // 27.10.2026: „a@x.de, b@y.de“ im Hauptfeld ließ den Versand der BKA scheitern
    expect(mailadressenDerMieter([{ hauptmail: 'A@x.de, b@y.de', weitere_mails: 'kein, c@z.de' }])).toEqual(['a@x.de', 'b@y.de', 'c@z.de']);
    expect(mailadressenDerMieter([{ hauptmail: 'nur@', weitere_mails: null }])).toEqual([]);
  });

  it('nimmt die Adresse aus „Name <adresse>“ ohne Klammern und keine mit Punkt am Ende', () => {
    expect(mailadressenDerMieter([{ hauptmail: 'Max <a@b.de>', weitere_mails: '<c@d.de>; e@f.de.' }])).toEqual(['a@b.de', 'c@d.de']);
  });

  it('zerlegt in send-mahnung und send-kuendigungsbestaetigung genauso, sonst lehnt die Function ab', () => {
    for (const fn of ['send-mahnung', 'send-kuendigungsbestaetigung']) {
      const quelle = readFileSync(`supabase/functions/${fn}/index.ts`, 'utf-8');
      expect(quelle).toContain("`${m?.hauptmail ?? ''} ${m?.weitere_mails ?? ''}`.split(/[,;\\s<>]+/)");
    }
  });
});

describe('anredeFuerSchreiben mit leeren Feldern aus der Datenbank', () => {
  it('stürzt bei null nicht ab', () => {
    expect(anredeFuerSchreiben(null, [{ vorname: 'Max', nachname: null }]).gruss).toBe('Guten Tag Max,');
    expect(anredeFuerSchreiben('Herr', [{ vorname: null, nachname: 'Probe' }]).gruss).toBe('Sehr geehrter Herr Probe,');
  });
});

/**
 * Prüfung 28.10.2026: Vorausgewählt war der rohe hauptmail-Text. Bei „a@x.de, b@y.de“ war in
 * der Liste nichts angehakt, „Speichern & senden“ trotzdem aktiv und die Mail ging an beide —
 * auch an a, wenn der Nutzer nur b anhakte. Ein zweiter Klick verschickte sie erneut.
 */
describe('Kündigungsbestätigung: Empfänger aus der sichtbaren Liste', () => {
  it('hakt jede Adresse aus dem Hauptfeld einzeln an, weitere Adressen nicht', () => {
    const mieter = [
      { hauptmail: 'A@x.de, b@y.de', weitere_mails: 'c@z.de' },
      { hauptmail: null, weitere_mails: 'd@z.de' },
    ];
    const vorauswahl = vorausgewaehlteEmpfaenger(mieter);
    expect(vorauswahl).toEqual(['a@x.de', 'b@y.de']);
    const liste = mailadressenDerMieter(mieter);
    expect(vorauswahl.every(a => liste.includes(a))).toBe(true);
  });

  it('versendet nur, was angehakt und in der Liste sichtbar ist', () => {
    const liste = ['a@x.de', 'b@y.de'];
    expect(empfaengerDerAuswahl(['b@y.de'], liste)).toEqual(['b@y.de']);
    expect(empfaengerDerAuswahl(['a@x.de, b@y.de'], liste)).toEqual([]);
    expect(empfaengerDerAuswahl(['a@x.de', 'a@x.de'], liste)).toEqual(['a@x.de']);
  });

  it('sperrt den Versandknopf nach erfolgreichem Versand', () => {
    const dialog = readFileSync('src/components/dashboard/termination/KuendigungsbestaetigungDialog.tsx', 'utf-8');
    expect(dialog).toContain('setAusgewaehlt(vorausgewaehlteEmpfaenger(vertrag.mieter));');
    expect(dialog).toContain('const empfaenger = [...versandEmpfaenger];');
    // Seit 30.11.2026 zusätzlich gesperrt, solange die Kündigungsfrist nicht passt (fristSperre)
    expect(dialog).toMatch(/disabled=\{!vorschauAktuell \|\| beschaeftigt \|\| versandEmpfaenger\.length === 0 \|\| versendetAn !== null \|\| !!fristSperre\}/);
  });
});

/**
 * Prüfung 28.10.2026: Im Reiter „Wir kündigen“ wurde das Auszugsdatum nur übernommen, solange es
 * leer war — ein Chrome-Zwischenwert „0002-…“ blieb stehen; fristlos lag die Räumung dann vor der Kündigung.
 */
describe('Wir kündigen: Auszugs- und Räumungsdatum', () => {
  it('zieht das Datum nach, solange es dem bisherigen Kündigungsdatum entspricht', () => {
    // Chrome meldet beim Tippen der Jahreszahl Zwischenwerte
    let auszug = '';
    let kuendigung = '';
    for (const zwischenwert of ['0002-11-30', '0020-11-30', '0202-11-30', '2026-11-30']) {
      auszug = auszugNachKuendigungsdatum(auszug, kuendigung, zwischenwert);
      kuendigung = zwischenwert;
    }
    expect(auszug).toBe('2026-11-30');
    expect(auszugNachKuendigungsdatum('2026-11-30', '2026-11-30', '2026-12-31')).toBe('2026-12-31');
  });

  it('lässt ein eigens eingetragenes Datum stehen', () => {
    expect(auszugNachKuendigungsdatum('2027-01-15', '2026-11-30', '2026-12-31')).toBe('2027-01-15');
  });

  it('lehnt fristlos eine Räumung vor dem Kündigungsdatum ab', () => {
    expect(raeumungVorKuendigung('ausserordentlich_fristlos', '2026-11-10', '2026-11-01')).toMatch(/vor dem Kündigungsdatum/);
    expect(raeumungVorKuendigung('ausserordentlich_fristlos', '2026-11-10', '2026-11-10')).toBeNull();
    expect(raeumungVorKuendigung('ausserordentlich_fristlos', '2026-11-10', '')).toBeNull();
    expect(raeumungVorKuendigung('ordentlich', '2026-11-10', '2026-11-01')).toBeNull();
  });

  it('der Dialog nutzt beides und sperrt die Kündigung', () => {
    const dialog = readFileSync('src/components/dashboard/termination/TerminationDialog.tsx', 'utf-8');
    expect(dialog).not.toContain('if (!auszugsdatum) setAuszugsdatum(e.target.value);');
    expect(dialog).toContain('setAuszugsdatum(auszugNachKuendigungsdatum(auszugsdatum, kuendigungsdatum, e.target.value));');
    // Seit 31.10.2026 nur mit einer Vorschau zu den jetzigen Eingaben (Unterzeichner eingeschlossen)
    expect(dialog).toContain('disabled={isSubmitting || !kuendigungsdatum || !vorschauAktuell || !!raeumungsFehler || zahlungsverzugFristlos || !!manuellSperre}');
    // Fristlos wegen Zahlungsverzug nur über die Mahnung Stufe 3 (Prüfung 29.10.2026)
    expect(dialog).toContain("kuendigungstyp === 'ausserordentlich_fristlos' && kuendigungsgrund === 'Zahlungsverzug'");
    expect(dialog).toMatch(/if \(raeumungsFehler\) \{\s*toast\(/);
  });
});
