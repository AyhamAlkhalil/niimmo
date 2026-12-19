import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fristloseKuendigungFelder } from './contractUtils';
import { generateMahnungPdf, mahnungStandardtext, type MahnungPdfData } from './mahnungPdfGenerator';
import { MAHNUNG_KATALOG, MAHNUNG_STARTVORLAGE, mahnungKontext } from '../../supabase/functions/_shared/mahnungVorlage';
import { rendereVorlage } from '../../supabase/functions/_shared/schreibvorlage';
import { jsPDF } from 'jspdf';
import { anredeZeilen, beginneBrief, druckBreite, freitextBloecke, geschuetzt, ladeBriefbilder } from './pdf/briefbogen';
import type { Unterzeichner } from './unterzeichner';

// Erfundene Unterzeichner; die echten stehen seit 02.11.2026 in der Tabelle briefunterzeichner
const UNTERZEICHNER_A: Unterzeichner = { email: 'muster@niimmo.de', kontaktname: 'Frau Maria Muster, M. A.', unterschrift: 'Maria Muster (M. A.)', funktion: 'Hausverwaltung', telefon: '05138 - 600 72 70' };
const UNTERZEICHNER_B: Unterzeichner = { email: 'vogel@niimmo.de', kontaktname: 'Herr Bernd Vogel', unterschrift: 'Bernd Vogel', funktion: 'Prokurist', telefon: '05138 - 600 72 77' };

/**
 * Ab Stufe 3 enthält das Mahnschreiben eine echte Kündigungserklärung
 * („Hiermit kündige ich das Mietverhältnis außerordentlich fristlos").
 * Bis zum 06.09.2026 blieb der Vertrag danach auf `aktiv`: Die Sollstellung
 * lief weiter, das Dashboard zählte die Einheit als vermietet, und keine
 * Auswertung über `status` kannte den Vorgang. Der Mieter hielt ein
 * Kündigungsschreiben, das System wusste nichts davon.
 */
describe('Kündigungsmahnung setzt den Vertragsstatus', () => {
  const modal = readFileSync('src/components/dashboard/MahnungErstellungModal.tsx', 'utf-8');

  it('das Schreiben kündigt ab Stufe 3 tatsächlich', () => {
    // Seit 19.12.2026 steht der Text in der Schreibvorlage; die Kündigungserklärung ist dort Pflichtangabe der Stufe 3
    const daten = {
      anrede: '', mieterName: 'Erika Muster', mieterNachname: 'Muster', mieterAdresse: '', mieterPlzOrt: '', einheitBezeichnung: 'WE', immobilieAdresse: 'Weg 1',
      vertragStart: '01.03.2024', datum: '30.10.2026', offeneForderungen: [], gesamtRueckstand: 100, anzahlMonatsmieten: 2, verzugszinsenDetails: [],
      verzugszinsenGesamt: 0, mahnkostenProSchreiben: 0, anzahlMahnschreiben: 0, mahnkostenGesamt: 0, zahlungsfristDatum: '', zahlungsfristTage: 7,
      raeumungsfristDatum: '13.11.2026', unterzeichner: UNTERZEICHNER_A,
    };
    const text = (mahnstufe: number) => JSON.stringify(rendereVorlage(MAHNUNG_STARTVORLAGE, mahnungKontext({ ...daten, mahnstufe }), MAHNUNG_KATALOG));
    expect(text(3)).toContain('außerordentlich fristlos');
    expect(text(2)).not.toContain('außerordentlich fristlos');
  });

  it('der Versand setzt den Vertrag auf gekündigt', () => {
    expect(modal).toMatch(/mahnstufe >= 3/);
    expect(modal).toContain('...fristloseKuendigungFelder(');
    expect(fristloseKuendigungFelder(14).status).toBe('gekuendigt');
  });

  it('schreibt ende_datum und kuendigungsdatum gleich, auf das Räumungsende', () => {
    // ende_datum ist die führende Quelle des Vertragsendes (contractUtils.ts).
    // Wer nur kuendigungsdatum setzt, erzeugt den am 03.09.2026 bereinigten
    // Zustand aus zwei widersprüchlichen Feldern neu. Stand kuendigungsdatum auf
    // dem Versandtag, beendete der Nachtlauf den Vertrag in der Folgenacht (27.10.2026).
    const felder = fristloseKuendigungFelder(14, new Date(2026, 9, 27));
    expect(felder.ende_datum).toBe('2026-11-10');
    expect(felder.kuendigungsdatum).toBe(felder.ende_datum);
  });

  it('meldet Warnungen sichtbar statt der Erfolgsmeldung', () => {
    // Nur ein Toast zugleich (TOAST_LIMIT = 1): Die Erfolgsmeldung darf die Warnung nicht
    // verdrängen (27.10.2026) — sie kommt nur, wenn nichts zu melden ist
    expect(modal).toMatch(/if \(probleme\.length > 0\) \{[\s\S]*?\} else \{[\s\S]*?title: "E-Mail versendet"/);
  });

  it('warnt vor der Postbuchung, dass gekündigt wird, und verlangt die Schriftform (30.11.2026)', () => {
    expect(modal).toContain('Fristlose Kündigung als per Post versandt buchen?');
    expect(modal).toContain('543 Abs. 2');
    expect(modal).toContain('eigenhändig unterschrieben zugestellt');
    // Kein Mailversand der Stufe 3 mehr
    expect(modal).not.toContain('Fristlose Kündigung versenden?');
    expect(modal).toContain("disabled={adressen.length === 0 || isSendingEmail || !mailversandErlaubt(mahnstufe)}");
  });
});

/**
 * Layout nach der Briefvorlage des Kunden (30.10.2026). Bis dahin fiel der Text auf Seite 2 in die 6-pt-Schrift der
 * Fußzeile (addFooter verstellte die Schrift, der Umbruch zeichnete damit weiter), und eine Mahnung der Stufe 2
 * brauchte zwei Seiten.
 */
describe('Mahnung im Layout der Briefvorlage', () => {
  const basis: MahnungPdfData = {
    anrede: '',
    mieterName: 'Erika Mustermann & Max Beispiel',
    mieterNachname: 'Mustermann',
    mieter: [{ vorname: 'Erika', nachname: 'Mustermann' }, { vorname: 'Max', nachname: 'Beispiel' }],
    mieterAdresse: 'Musterweg 12 B',
    mieterPlzOrt: '29221 Celle',
    einheitBezeichnung: 'WE',
    immobilieAdresse: 'Musterweg 12 B, 29221 Celle',
    vertragStart: '01.03.2024',
    mahnstufe: 2,
    datum: '30.10.2026',
    offeneForderungen: [{ monat: '09/2026', betrag: 924 }, { monat: '10/2026', betrag: 1638 }],
    gesamtRueckstand: 2562,
    anzahlMonatsmieten: 1.5,
    verzugszinsenDetails: [{ monat: '09/2026', betrag: 7.12 }, { monat: '10/2026', betrag: 0, laufend: true }],
    verzugszinsenGesamt: 7.12,
    mahnkostenProSchreiben: 5,
    anzahlMahnschreiben: 2,
    mahnkostenGesamt: 10,
    zahlungsfristDatum: '13.11.2026',
    zahlungsfristTage: 14,
    raeumungsfristDatum: '30.11.2026',
    unterzeichner: UNTERZEICHNER_A,
  };

  /** Seiteninhalte mit Schriftgröße je Textstück; in Node lädt kein Bild, die Streams sind nur Seiten */
  async function seiten(daten: MahnungPdfData): Promise<Array<Array<{ text: string; groesse: number }>>> {
    return seitenAus(await generateMahnungPdf(daten, MAHNUNG_STARTVORLAGE));
  }

  async function seitenAus(pdf: Blob): Promise<Array<Array<{ text: string; groesse: number }>>> {
    const roh = Buffer.from(await pdf.arrayBuffer()).toString('latin1');
    return [...roh.matchAll(/stream\r?\n([\s\S]*?)endstream/g)].map(([, inhalt]) => {
      const stuecke: Array<{ text: string; groesse: number }> = [];
      let groesse = 0;
      for (const [, tf, text] of inhalt.matchAll(/\/F\d+ ([\d.]+) Tf|\(((?:\\.|[^\\()])*)\) Tj/g)) {
        if (tf) groesse = Number(tf);
        else {
          // Oktal-Escapes sind WinAnsi-Bytes (Umlaute, „–“ = 0x96), sonst nur maskierte Zeichen wie „\(“
          const bytes = text.replace(/\\(\d{3}|.)/g, (_, e: string) => (e.length === 3 ? String.fromCharCode(parseInt(e, 8)) : e));
          stuecke.push({ text: new TextDecoder('windows-1252').decode(Uint8Array.from(bytes, (z) => z.charCodeAt(0))), groesse });
        }
      }
      return stuecke;
    }).filter((s) => s.length > 0);
  }

  it('Betreff wie in der Vorlage: Art des Schreibens – Anschrift', () => {
    const mahnungBetreff = (d: Partial<MahnungPdfData>) =>
      rendereVorlage(MAHNUNG_STARTVORLAGE, mahnungKontext({ ...basis, ...d }), MAHNUNG_KATALOG).betreff;
    expect(mahnungBetreff({ mahnstufe: 1, immobilieAdresse: 'Musterweg 12 B, 29221 Celle' }))
      .toBe('Erste Mahnung wegen Mietrückstand – Musterweg 12 B, 29221 Celle');
    expect(mahnungBetreff({ mahnstufe: 2, immobilieAdresse: ' ' })).toBe('Zweite Mahnung wegen Mietrückstand');
    expect(mahnungBetreff({ mahnstufe: 3, immobilieAdresse: 'A' })).toContain('fristlose Kündigung');
  });

  it('„Freitext“ beginnt mit dem Text der Vorlage, ohne Summen und Fristen, die das Schreiben selbst ergänzt', () => {
    const text = mahnungStandardtext(basis, MAHNUNG_STARTVORLAGE);
    expect(text).toContain('  09/2026: 924,00');
    expect(text).not.toContain('{{');
    const geaendert = { ...MAHNUNG_STARTVORLAGE, abschnitte: MAHNUNG_STARTVORLAGE.abschnitte.map((a) => ('text' in a && a.text?.startsWith('trotz unserer') ? { ...a, text: 'Neuer Einstieg.' } : a)) };
    expect(mahnungStandardtext(basis, geaendert)).toContain('Neuer Einstieg.');
  });

  it('mehrere Personen in der Anrede stehen je auf einer Zeile', () => {
    expect(anredeZeilen('Sehr geehrte Frau A, sehr geehrter Herr B, sehr geehrte Frau C,'))
      .toEqual(['Sehr geehrte Frau A,', 'sehr geehrter Herr B,', 'sehr geehrte Frau C,']);
    expect(anredeZeilen('Guten Tag A, B und C,')).toEqual(['Guten Tag A, B und C,']);
  });

  it('Betrag und Währung, Paragraph und Zahl bleiben zusammen', () => {
    expect(geschuetzt('insgesamt 2.562,00 € nach §§ 543 und § 288 BGB'))
      .toBe('insgesamt 2.562,00 € nach §§ 543 und § 288 BGB');
  });

  it('misst das geschützte Leerzeichen so breit, wie es gedruckt wird', () => {
    const doc = new jsPDF('p', 'mm', 'a4');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    // jsPDF selbst misst es fast doppelt so breit — daher die eigene Messung im Blocksatz und in der Tabelle
    expect(doc.getTextWidth('§\u00A0558')).toBeGreaterThan(doc.getTextWidth('§ 558') + 0.5);
    expect(druckBreite(doc, '§\u00A0558')).toBeCloseTo(doc.getTextWidth('§ 558'), 1);
    // „m²“: Helvetica setzt die Hochzahl mit 333/1000 em, jsPDF misst sie mit seinem Ersatzwert
    const em = 11 * 25.4 / 72;
    expect(druckBreite(doc, 'm²')).toBeCloseTo(doc.getTextWidth('m') + 0.333 * em, 1);
    doc.setFont('helvetica', 'bold');
    expect(druckBreite(doc, '1\u00A0€')).toBeCloseTo(doc.getTextWidth('1 €'), 1);
    const quelle = readFileSync('supabase/functions/_shared/briefbogen.ts', 'utf-8');
    expect(quelle).not.toMatch(/getTextWidth\(w(ort)?\)/);
  });

  it('Freitext: eingerückte Zeilen werden zur Aufzählung, Leerzeilen fallen weg', () => {
    expect(freitextBloecke('Erster Satz.\n  09/2026: 1,00 €\n  10/2026: 2,00 €\n\nLetzter Satz.')).toEqual([
      { art: 'absatz', zeilen: ['Erster Satz.'] },
      { art: 'liste', zeilen: ['09/2026: 1,00 €', '10/2026: 2,00 €'] },
      { art: 'absatz', zeilen: ['Letzter Satz.'] },
    ]);
  });

  it('eine Tabelle bleibt mit ihrem Einleitungssatz auf einer Seite, gleich wo sie hinfällt', async () => {
    for (let fuellung = 0; fuellung < 24; fuellung++) {
      const brief = beginneBrief(new jsPDF('p', 'mm', 'a4'), { logo: null, ihk: null, creditreform: null }, {
        name: 'Erika Mustermann', zeilen: ['Musterweg 1', '29221 Celle'], datum: '31.10.2026', betreff: 'Test',
        unterzeichner: UNTERZEICHNER_A,
      });
      for (let i = 0; i < fuellung; i++) brief.absatz('Füllabsatz mit genug Text, damit er eine ganze Zeile einnimmt und umbricht, zwei Zeilen lang insgesamt.');
      brief.tabelle(['', 'Alt', 'Neu'], [
        { zellen: ['Erste', '1,00 €', '2,00 €'] },
        { zellen: ['Zweite', '3,00 €', '4,00 €'] },
        { zellen: ['Summe', '4,00 €', '6,00 €'], fett: true },
      ], { einleitung: 'Die Werte stellen sich wie folgt dar:' });
      const seite = (await seitenAus(brief.fertig())).find((s) => s.some((t) => t.text === 'Summe'));
      expect(seite?.some((t) => t.text === 'Die Werte stellen sich wie folgt dar:'), `Füllung ${fuellung}`).toBe(true);
      expect(seite?.some((t) => t.text === 'Erste'), `Füllung ${fuellung}`).toBe(true);
    }
  });

  it('ein beschädigtes Bild verhindert das Schreiben nicht', () => {
    const doc = new jsPDF('p', 'mm', 'a4');
    const kaputt = 'data:image/png;base64,PGh0bWw+';
    const brief = beginneBrief(doc, { logo: kaputt, ihk: kaputt, creditreform: kaputt }, {
      name: 'Erika Mustermann', zeilen: ['Musterweg 1', '29221 Celle'], datum: '30.10.2026', betreff: 'Erste Mahnung',
      unterzeichner: UNTERZEICHNER_A,
    });
    brief.anrede('Guten Tag Erika Mustermann,');
    expect(brief.fertig().size).toBeGreaterThan(0);
  });

  it('liefert der Server index.html statt eines Bildes, bleibt die Stelle leer', async () => {
    vi.stubGlobal('fetch', async () => new Response('<!doctype html><html></html>', { status: 200 }));
    try {
      expect(await ladeBriefbilder()).toEqual({ logo: null, ihk: null, creditreform: null });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ein Freitext nur aus Leerzeichen gilt als leer', async () => {
    const text = (await seiten({ ...basis, freitext: '  \n ' })).flat().map((s) => s.text).join(' ');
    expect(text).toContain('Zu zahlen sind insgesamt');
  });

  it('Rückfragenblock und Unterschrift nennen den gewählten Unterzeichner, nicht einen festen', async () => {
    const [eins, zwei] = [UNTERZEICHNER_A, UNTERZEICHNER_B];
    for (const [gewaehlt, anderer] of [[eins, zwei], [zwei, eins]]) {
      const texte = (await seiten({ ...basis, unterzeichner: gewaehlt })).flat().map((s) => s.text);
      for (const wert of [gewaehlt.kontaktname, gewaehlt.telefon, gewaehlt.email, gewaehlt.unterschrift, gewaehlt.funktion]) {
        expect(texte).toContain(wert);
      }
      for (const wert of [anderer.kontaktname, anderer.telefon, anderer.email, anderer.unterschrift]) {
        expect(texte).not.toContain(wert);
      }
    }
  });

  it('der Dialog belegt mit dem Angemeldeten vor und erzeugt ohne Wahl kein Schreiben', () => {
    const modal = readFileSync('src/components/dashboard/MahnungErstellungModal.tsx', 'utf-8');
    expect(modal).toContain('useUnterzeichnerWahl(isOpen)');
    expect(modal).toContain('if (!contractData || !unterzeichner) return null;');
    // Herunterladen nur, was zu den jetzigen Eingaben passt; beim Öffnen wird das alte Schreiben verworfen
    expect(modal).toContain('disabled={!pdfBlobUrl || !vorschauAktuell}');
    // Ohne ladbare Schreibvorlage auch keins, und der Stand der Vorschau trägt deren Version (19.12.2026)
    expect(modal).toContain('if (!pdfData || !vorlage) return;');
    expect(modal).toContain('const aktuellerStand = vorschauStand(buildPdfData(), vorlage);');
    expect(modal).toMatch(/setGespeichert\(null\);[\s\S]{0,400}vorschauLauf\.current\+\+;[\s\S]{0,200}setPdfBlobUrl\(null\);/);
  });

  it('die Kündigung in Stufe 3 nennt die Mietsache ohne „in der“ (passte nur zu einer Straße)', async () => {
    const text = (await seiten({ ...basis, mahnstufe: 3 })).flat().map((s) => s.text).join(' ');
    expect(text).not.toContain('in der Musterweg');
    expect(text).toMatch(/über die Wohnung Musterweg 12 B, 29221 Celle, WE außerordentlich/);
    expect(text).toMatch(/Wir fordern Sie auf, die Wohnung/);
  });

  it('eine übliche zweite Mahnung passt auf eine Seite', async () => {
    expect(await seiten(basis)).toHaveLength(1);
  });

  it('der Text auf Folgeseiten bleibt in Briefschrift, der Gruß steht nie allein', async () => {
    const lang = await seiten({
      ...basis,
      mahnstufe: 3,
      offeneForderungen: Array.from({ length: 12 }, (_, i) => ({ monat: `${i + 1}/2026`, betrag: 812.5 })),
    });
    expect(lang.length).toBeGreaterThan(1);
    const letzte = lang[lang.length - 1];
    const gruss = letzte.find((s) => s.text === 'Mit freundlichem Gruß');
    expect(gruss?.groesse).toBe(11);
    expect(letzte.some((s) => s.text.startsWith('Für Rückfragen') || s.text === 'Für')).toBe(true);
    // Nichts kleiner als die Fußzeile selbst (6,5 pt)
    expect(lang.flat().filter((s) => s.groesse < 6.5)).toEqual([]);
  });
});
