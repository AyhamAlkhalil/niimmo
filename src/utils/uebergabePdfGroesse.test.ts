/**
 * Größe des Übergabeprotokolls (Abnahmeprüfung 30.11.2026, Abschnitt 6): Upload-Grenze, Hinweise vor dem Mailversand,
 * Versand ohne Anhang ab 20 MB und abgelehnte Empfänger in send-uebergabe-email.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  mailHinweisOhneAnhang,
  nurAnVersorger,
  zustellErgebnis,
} from '../../supabase/functions/_shared/uebergabeAnhang.ts';
import {
  anhangAusAntwort,
  ohneAnhangAuswerten,
  istZuGrossFehler,
  MAIL_ANHANG_GRENZE_BYTES,
  MAIL_ANHANG_WARNUNG_BYTES,
  mailAnhangHinweis,
  mailAnhangStufe,
  megabyteText,
  protokollZuGross,
  protokollZuGrossText,
  PROTOKOLL_UPLOAD_GRENZE_BYTES,
} from './uebergabePdfGroesse';

const MB = 1024 * 1024;

describe('Grenzen', () => {
  it('liegen bei 15 MB (Warnung), 20 MB (ohne Anhang) und 50 MB (Speicher)', () => {
    expect(MAIL_ANHANG_WARNUNG_BYTES).toBe(15 * MB);
    expect(MAIL_ANHANG_GRENZE_BYTES).toBe(20 * MB);
    expect(PROTOKOLL_UPLOAD_GRENZE_BYTES).toBe(50 * MB);
  });

  it('stuft die Größe für den Mailversand ein', () => {
    expect(mailAnhangStufe(null)).toBe('ok');
    expect(mailAnhangStufe(undefined)).toBe('ok');
    expect(mailAnhangStufe(Number.NaN)).toBe('ok');
    expect(mailAnhangStufe(15 * MB - 1)).toBe('ok');
    expect(mailAnhangStufe(15 * MB)).toBe('warnung');
    expect(mailAnhangStufe(20 * MB - 1)).toBe('warnung');
    expect(mailAnhangStufe(20 * MB)).toBe('ohne_anhang');
  });

  it('erkennt ein PDF über der Upload-Grenze', () => {
    expect(protokollZuGross(50 * MB - 1)).toBe(false);
    expect(protokollZuGross(50 * MB)).toBe(true);
    expect(protokollZuGross(Number.NaN)).toBe(false);
  });

  it('schreibt Megabyte mit deutschem Komma', () => {
    expect(megabyteText(23.44 * MB)).toBe('23,4 MB');
    expect(megabyteText(0)).toBe('0,0 MB');
  });
});

describe('Hinweise', () => {
  it('warnt erst ab 15 MB und nennt ab 20 MB den Versand ohne Anhang', () => {
    expect(mailAnhangHinweis(5 * MB)).toBeNull();
    expect(mailAnhangHinweis(16 * MB)).toMatch(/16,0 MB groß.*manche Postfächer/);
    expect(mailAnhangHinweis(26 * MB)).toMatch(/26,0 MB groß.*ohne Anhang.*herunterladen/);
  });

  it('Mail ohne Anhang: kein Link, kein „anbei“, sondern der Weg, auf dem das Protokoll kommt', () => {
    const mieter = mailHinweisOhneAnhang(26 * MB);
    expect(mieter).toMatch(/^Hinweis vorab: Das Übergabeprotokoll liegt dieser E-Mail nicht bei/);
    expect(mieter).toMatch(/gesondert übermittelt/);
    expect(mieter).not.toMatch(/https?:|Link/);
    const versorger = mailHinweisOhneAnhang(26 * MB, true);
    expect(versorger).toMatch(/Zählerstände stehen in dieser Nachricht/);
    expect(versorger).toMatch(/auf Anfrage/);
  });

  it('wählt den Versorger-Text nur, wenn kein Mieter unter den Empfängern ist', () => {
    expect(nurAnVersorger([{ rolle: 'strom' }, { rolle: 'cc' }])).toBe(true);
    expect(nurAnVersorger([{ rolle: 'strom' }, { rolle: 'mieter' }])).toBe(false);
    expect(nurAnVersorger([{ rolle: 'mieter' }])).toBe(false);
    expect(nurAnVersorger([{ rolle: 'cc' }])).toBe(false);
  });

  it('meldet ein zu großes PDF mit Ursache und Abhilfe statt „erneut speichern“', () => {
    const text = protokollZuGrossText(52 * MB, 34);
    expect(text).toMatch(/52,0 MB groß; der Speicher nimmt höchstens 50,0 MB an/);
    expect(text).toMatch(/34 im Protokoll/);
    expect(text).toMatch(/Fotos .* entfernen/);
    expect(text).not.toMatch(/erneut auf „Protokoll speichern“/);
    expect(protokollZuGrossText(null, 0)).toMatch(/^Das Protokoll-PDF ist zu groß;/);
  });
});

describe('istZuGrossFehler', () => {
  it('erkennt HTTP 413 aus storage-js und vom Gateway', () => {
    expect(istZuGrossFehler({ name: 'StorageApiError', status: 413, message: 'The object exceeded the maximum allowed size' })).toBe(true);
    expect(istZuGrossFehler({ statusCode: '413', error: 'Payload too large', message: 'x' })).toBe(true);
    expect(istZuGrossFehler(new Error('Request Entity Too Large'))).toBe(true);
    expect(istZuGrossFehler({ status: 400, message: 'Bad Request' })).toBe(false);
    expect(istZuGrossFehler(new TypeError('Failed to fetch'))).toBe(false);
    expect(istZuGrossFehler(null)).toBe(false);
  });
});

describe('zustellErgebnis (nodemailer info)', () => {
  it('zählt eine Adresse in info.rejected nicht als zugestellt', () => {
    const r = zustellErgebnis(
      { accepted: [], rejected: ['Mieter@Example.de'], rejectedErrors: [{ response: '550 5.1.1 User unknown' }] },
      'mieter@example.de'
    );
    expect(r).toEqual({ angenommen: false, grund: '550 5.1.1 User unknown' });
  });

  it('liest Adressen auch als Objekt und wertet eine leere accepted-Liste als Ablehnung', () => {
    expect(zustellErgebnis({ accepted: [], rejected: [{ address: 'a@x.de' }] }, 'a@x.de').angenommen).toBe(false);
    expect(zustellErgebnis({ accepted: [], rejected: [] }, 'a@x.de').angenommen).toBe(false);
  });

  it('nimmt eine angenommene Adresse oder eine Antwort ohne Listen als zugestellt', () => {
    expect(zustellErgebnis({ accepted: ['a@x.de'], rejected: [] }, 'a@x.de')).toEqual({ angenommen: true, grund: null });
    expect(zustellErgebnis({ messageId: '<1@x>' }, 'a@x.de').angenommen).toBe(true);
    expect(zustellErgebnis(undefined, 'a@x.de').angenommen).toBe(true);
  });
});

describe('send-uebergabe-email', () => {
  const quelle = readFileSync('supabase/functions/send-uebergabe-email/index.ts', 'utf-8');

  it('wertet info.rejected aus, bevor eine Adresse als zugestellt zählt', () => {
    const pruefung = quelle.indexOf('zustellErgebnis(info, recipient.email)');
    const zugestellt = quelle.indexOf('sentEmails.push(recipient.email)');
    expect(pruefung).toBeGreaterThan(-1);
    expect(zugestellt).toBeGreaterThan(pruefung);
  });

  it('hängt ab der Grenze nicht an, setzt den Hinweis vor den Text und zählt die Mail nicht als Protokollversand', () => {
    expect(quelle).toMatch(/ohneAnhang = mailAnhangStufe\(anhangBytes\) === 'ohne_anhang'/);
    expect(quelle).toMatch(/if \(!ohneAnhang\) \{\s*const arrayBuffer/);
    expect(quelle).toMatch(/`\$\{mailHinweisOhneAnhang\(anhangBytes, nurAnVersorger\(rollen\)\)\}\\n\\n\$\{body\}`/);
    expect(quelle).toMatch(/anhang_pfad: ohneAnhang \? null : \(pdfPath \?\? null\)/);
    expect(quelle).toMatch(/text: versandText,\s*html: htmlBody,/);
  });

  it('importiert die Grenzen aus _shared, nicht als eigene Zahl', () => {
    expect(quelle).toMatch(/from "\.\.\/_shared\/uebergabeAnhang\.ts"/);
    expect(quelle).not.toMatch(/20 \* 1024 \* 1024/);
  });
});

describe('Übergabe-Dialog', () => {
  const dialog = readFileSync('src/components/dashboard/handover/UebergabeDialog.tsx', 'utf-8');

  it('prüft die PDF-Größe vor dem ersten Schreibzugriff', () => {
    const pruefung = dialog.indexOf('if (protokollZuGross(aktuellesPdf.size))');
    const ersterSchreibzugriff = dialog.indexOf('// 2. Zählernummern und Zählerwechsel');
    expect(pruefung).toBeGreaterThan(-1);
    expect(ersterSchreibzugriff).toBeGreaterThan(pruefung);
  });

  it('meldet HTTP 413 eigens', () => {
    expect(dialog).toMatch(/if \(istZuGrossFehler\(error\)\)/);
  });
});

describe('anhangAusAntwort', () => {
  it('liest Weglassen und Hinweis aus der Antwort von send-uebergabe-email', () => {
    expect(anhangAusAntwort({ success: true, anhangWeggelassen: true, hinweis: ' zu groß ' })).toEqual({ weggelassen: true, hinweis: 'zu groß' });
    expect(anhangAusAntwort({ success: true, anhangWeggelassen: false, hinweis: null })).toEqual({ weggelassen: false, hinweis: null });
  });

  it('eine ältere Function ohne die Felder: angehängt, kein Hinweis', () => {
    expect(anhangAusAntwort({ success: true, sentEmails: ['a@x.de'] })).toEqual({ weggelassen: false, hinweis: null });
    expect(anhangAusAntwort(null)).toEqual({ weggelassen: false, hinweis: null });
    expect(anhangAusAntwort({ anhangWeggelassen: 'ja' })).toEqual({ weggelassen: false, hinweis: null });
  });
});

describe('Mail-Dialoge', () => {
  const mieterDialog = readFileSync('src/components/dashboard/handover/UebergabeEmailDialog.tsx', 'utf-8');
  // Seit 17.12.2026 kein Dialog mehr, sondern ein Bereich im Abschluss
  const versorgerBereich = readFileSync('src/components/dashboard/handover/VersorgerAbmeldung.tsx', 'utf-8');
  const versorgerRegeln = readFileSync('src/utils/versorgerAbmeldung.ts', 'utf-8');
  const versand = readFileSync('src/components/dashboard/handover/UebergabeProtokollVersand.tsx', 'utf-8');
  const uebergabe = readFileSync('src/components/dashboard/handover/UebergabeDialog.tsx', 'utf-8');

  it('behaupten den Anhang nicht mehr fest, sondern zeigen ihn aus der Größe', () => {
    expect(mieterDialog).toMatch(/<AnhangHinweis bytes=\{pdfBytes\} \/>/);
    // Seit 30.11.2026 über lib/uebergabeMailSenden.ts: die Antwort heißt dort `daten`
    expect(mieterDialog).toMatch(/anhangAusAntwort\((versand|ergebnis)\.daten\)/);
    // Der Versorger-Bereich steht unter dem Größenhinweis des Abschlusses und meldet, was die Function tat
    // (ausgewertet in utils/versorgerAbmeldung.ts, versorgerAusgang)
    expect(versorgerBereich).toMatch(/versorgerAusgang\(antwort,/);
    expect(versorgerRegeln).toMatch(/anhangAusAntwort\(ergebnis\.daten\)/);
    expect(versand.match(/pdfBytes=\{pdfBytes\}/g)).toHaveLength(1);
    expect(uebergabe.match(/pdfBytes=\{savedPdfBytes\}/g)).toHaveLength(1);
  });

  it('meldet den Mieter ohne Anhang nicht als beliefert', () => {
    expect(mieterDialog).toMatch(/onVersendet\?\.\(gesendet, anMieter && !anhang\.weggelassen, anhang\.weggelassen\)/);
    expect(uebergabe).toMatch(/if \(ohneAnhang\) \{\s*setMailOhneProtokollAn/);
  });
});

describe('ohneAnhangAuswerten (Mails ohne das zu große Protokoll)', () => {
  const P = 'uebergabeprotokolle/v1/Uebergabeprotokoll_Auszug_2026-11-30_101010.pdf';
  const mail = (teil: Record<string, unknown>) => ({
    anhang_pfad: null,
    status: 'gesendet',
    empfaenger: ['mieter@x.de', 'kopie@x.de', 'strom@werk.de'],
    gesendet_am: '2026-11-30T10:00:00Z',
    erstellt_am: '2026-11-30T09:59:00Z',
    fehler: null,
    nutzlast: {
      protokoll_pfad: P,
      anhang_weggelassen: true,
      empfaenger: [
        { email: 'mieter@x.de', rolle: 'mieter' },
        { email: 'kopie@x.de', rolle: 'cc' },
        { email: 'strom@werk.de', rolle: 'strom' },
      ],
      zugestellt: ['mieter@x.de', 'kopie@x.de', 'strom@werk.de'],
    },
    ...teil,
  });

  it('wertet Versorger als benachrichtigt, Mieter und Kopien als ohne Protokoll angeschrieben', () => {
    const { versorgerMails, ohneProtokoll } = ohneAnhangAuswerten([mail({})]);
    expect(versorgerMails).toHaveLength(1);
    expect(versorgerMails[0].anhang_pfad).toBe(P);
    expect(versorgerMails[0].empfaenger).toEqual(['strom@werk.de']);
    expect((versorgerMails[0].nutzlast as { zugestellt: string[] }).zugestellt).toEqual(['strom@werk.de']);
    expect(ohneProtokoll[P].adressen).toEqual(['mieter@x.de', 'kopie@x.de']);
    expect(ohneProtokoll[P].am?.toISOString()).toBe('2026-11-30T10:00:00.000Z');
  });

  it('zählt abgelehnte Adressen und nicht abgeschlossene Läufe nicht als angeschrieben', () => {
    const abgelehnt = mail({ nutzlast: { ...(mail({}).nutzlast as object), zugestellt: ['strom@werk.de'] } });
    expect(ohneAnhangAuswerten([abgelehnt]).ohneProtokoll).toEqual({});
    const offen = mail({ status: 'entwurf' });
    const r = ohneAnhangAuswerten([offen]);
    expect(r.ohneProtokoll).toEqual({});
    // Der offene Lauf bleibt für die Versorger als „unklar“ sichtbar
    expect(r.versorgerMails.map((m) => m.status)).toEqual(['entwurf']);
  });

  it('übergeht Mails ohne Protokollpfad und reine Mieter-Mails ergeben keine Versorgerzeile', () => {
    expect(ohneAnhangAuswerten([mail({ nutzlast: { anhang_weggelassen: true } })])).toEqual({ versorgerMails: [], ohneProtokoll: {} });
    const nurMieter = mail({
      empfaenger: ['mieter@x.de'],
      nutzlast: { protokoll_pfad: P, empfaenger: [{ email: 'mieter@x.de', rolle: 'mieter' }], zugestellt: ['mieter@x.de'] },
    });
    const r = ohneAnhangAuswerten([nurMieter]);
    expect(r.versorgerMails).toEqual([]);
    expect(r.ohneProtokoll[P].adressen).toEqual(['mieter@x.de']);
  });
});

describe('Versandstand ohne Anhang', () => {
  const hook = readFileSync('src/hooks/useUebergabeVersand.ts', 'utf-8');
  const abschluss = readFileSync('src/components/dashboard/handover/UebergabeAbschluss.tsx', 'utf-8');

  it('liest die Mails ohne Anhang über nutzlast->>protokoll_pfad', () => {
    expect(hook).toMatch(/\.is\("anhang_pfad", null\)\s*\.in\("nutzlast->>protokoll_pfad", gruppe\)/);
    expect(hook).toMatch(/mails: \[\.\.\.mails, \.\.\.versorgerMails\]/);
  });

  it('zeigt „ohne Protokoll versendet“ statt „der Mieter selbst hat die Mail noch nicht“', () => {
    expect(abschluss).toMatch(/Ohne Protokoll versendet an/);
    const ohne = abschluss.indexOf('ohneProtokollAn.length > 0 ? (');
    const kopie = abschluss.indexOf('der Mieter selbst hat die Mail noch nicht');
    expect(ohne).toBeGreaterThan(-1);
    expect(kopie).toBeGreaterThan(ohne);
  });
});
