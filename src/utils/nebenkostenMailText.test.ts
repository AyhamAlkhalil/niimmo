import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  ABRECHNUNG_MAIL_STARTVORLAGE,
  abrechnungsfristEnde,
  absenderAdresse,
  abrechnungsAnhangName,
  abrechnungsMail,
  fremdeEmpfaenger,
  type AbrechnungsMailDaten,
  geforderteNachzahlung,
  zustellung,
} from '../../supabase/functions/_shared/nebenkostenabrechnungMail';
import { abrechnungsfristEnde as fristEndeApp } from './nebenkostenBerechnung';
import { FIRMA } from '../../supabase/functions/_shared/firma';

// Abnahmeprüfung 30.11.2026, Befunde 2.1 und 2.4: Mail der Betriebskostenabrechnung
const DATEN = {
  recipientName: 'Anna Beispiel',
  immobilieAdresse: 'Musterweg 1, 31319 Sehnde',
  einheitBezeichnung: 'EG links',
  abrechnungsjahr: 2025,
  saldo: 300,
};
// Seit 19.12.2026 nach der Schreibvorlage; geprüft wird die Startfassung
const mail = (d: AbrechnungsMailDaten, jetzt: Date) => abrechnungsMail(d, ABRECHNUNG_MAIL_STARTVORLAGE, jetzt);
const VOR = new Date('2026-12-20T10:00:00+01:00');
const NACH = new Date('2027-01-04T10:00:00+01:00');

describe('Frist in der Function', () => {
  it('rechnet das Fristende wie die App', () => {
    for (const jahr of [2024, 2025, 2026, 2030]) {
      expect(abrechnungsfristEnde(jahr).getTime()).toBe(fristEndeApp(jahr).getTime());
    }
  });

  it('fordert nur, was die App als forderbar schickt', () => {
    expect(geforderteNachzahlung({ ...DATEN, geforderteNachzahlung: 0 }, VOR)).toBe(0);
    expect(geforderteNachzahlung({ ...DATEN, geforderteNachzahlung: 200 }, NACH)).toBe(200);
    expect(geforderteNachzahlung({ ...DATEN, geforderteNachzahlung: 999 }, NACH)).toBe(300);
    expect(geforderteNachzahlung({ ...DATEN, saldo: -50, geforderteNachzahlung: 10 }, NACH)).toBe(0);
  });

  it('verlangt bei einem älteren Aufruf ohne Angabe nach Fristende nichts', () => {
    expect(geforderteNachzahlung(DATEN, VOR)).toBe(300);
    expect(geforderteNachzahlung(DATEN, NACH)).toBe(0);
  });
});

describe('Mailtext', () => {
  it('trägt die Pflichtangaben nach § 35a GmbHG und die Adresse der Verwaltung', () => {
    const { html } = mail(DATEN, VOR);
    expect(html).toContain(FIRMA.register.nummer);
    expect(html).toContain('Geschäftsführer');
    expect(html).toContain(FIRMA.email);
    expect(html).not.toContain('mikyas@niimmo.de');
    expect(html).toContain('Nachzahlungsbetrag: 300,00 €');
  });

  it('fordert nach Fristablauf ohne rechtzeitige Mitteilung keine Nachzahlung', () => {
    const { html } = mail({ ...DATEN, geforderteNachzahlung: 0, nachzahlungHinweis: 'Frist <abgelaufen>' }, NACH);
    expect(html).toContain('Diese machen wir nicht geltend');
    expect(html).toContain('Frist &lt;abgelaufen&gt;');
    expect(html).not.toContain('Bitte überweisen');
  });

  it('nennt bei begrenzter Nachforderung beide Beträge', () => {
    const { html } = mail({ ...DATEN, saldo: 450, geforderteNachzahlung: 300 }, NACH);
    expect(html).toContain('Nachzahlung laut Abrechnung: 450,00 €');
    expect(html).toContain('nur 300,00 €');
  });
});

describe('Absender und Zustellung', () => {
  it('nimmt MAHNUNG_SMTP_FROM_EMAIL, NEBENKOSTEN_SMTP_FROM geht vor', () => {
    const env = (werte: Record<string, string>) => (name: string) => werte[name];
    expect(absenderAdresse(env({ MAHNUNG_SMTP_FROM_EMAIL: 'post@x.de' }), 'login@x.de')).toBe('post@x.de');
    expect(absenderAdresse(env({ NEBENKOSTEN_SMTP_FROM: 'bk@x.de', MAHNUNG_SMTP_FROM_EMAIL: 'post@x.de' }), 'login@x.de')).toBe('bk@x.de');
    expect(absenderAdresse(env({}), 'login@x.de')).toBe('login@x.de');
  });

  it('zählt abgelehnte Empfänger nicht als zugestellt', () => {
    expect(zustellung(['a@x.de', 'B@x.de'], { accepted: ['a@x.de'], rejected: ['b@x.de'] })).toEqual({
      angenommen: ['a@x.de'],
      abgelehnt: ['B@x.de'],
    });
    expect(zustellung(['a@x.de'], { rejected: [{ address: 'a@x.de' }] }).angenommen).toEqual([]);
    expect(zustellung(['a@x.de'], {}).angenommen).toEqual(['a@x.de']);
  });

  it('die Function setzt Reply-To und wertet die Ablehnung aus', () => {
    const quelle = readFileSync('supabase/functions/send-nebenkostenabrechnung/index.ts', 'utf-8');
    expect(quelle).toContain('replyTo: FIRMA.email');
    expect(quelle).toContain('zustellung(empfaenger, info)');
    expect(quelle).not.toContain("'mahnung@niimmo.de'");
    expect(quelle).not.toMatch(/const COMPANY\s*=/);
  });
});

// 11.12.2026: Claude versendet die Abrechnung über dieselbe Function (MCP bka_abrechnung_versenden)
describe('Versand der Abrechnung über Claude', () => {
  it('Betreff und Anhang wie bisher in der Function', () => {
    expect(mail(DATEN, VOR).betreff).toBe('Betriebskostenabrechnung 2025 – EG links');
    expect(abrechnungsAnhangName(2025, 'Anna Beispiel & Jörg Müller-Lüdenscheidt')).toBe('Betriebskostenabrechnung_2025_Anna_Beispiel_Jörg_Müller-Lüdenscheidt.pdf');
  });

  it('erkennt Empfänger, die am Vertrag nicht hinterlegt sind (Groß-/Kleinschreibung egal)', () => {
    expect(fremdeEmpfaenger(['Anna@Example.org', ' b@example.org'], ['anna@example.org', 'b@example.org'])).toEqual([]);
    expect(fremdeEmpfaenger(['anna@example.org', 'fremd@example.org'], ['anna@example.org'])).toEqual(['fremd@example.org']);
  });

  it('Klartext der Mail für Protokoll und Vorschau', () => {
    const { text } = mail(DATEN, new Date('2026-06-01T10:00:00Z'));
    expect(text).toContain('Nachzahlungsbetrag: 300,00 €');
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it('die Function prüft das Recht für Claude und die Empfänger am Vertrag', () => {
    const quelle = readFileSync('supabase/functions/send-nebenkostenabrechnung/index.ts', 'utf-8');
    expect(quelle).toContain("const vonClaude = kiTokenAusKopf(authHeader);");
    expect(quelle).toContain("authClient.rpc('hat_ki_recht', { p_recht: 'schreiben_versenden' })");
    expect(quelle).toContain('if (vonClaude && !mietvertragId)');
    expect(quelle).toContain('fremdeEmpfaenger(empfaenger, hinterlegt).length > 0');
    // Die App gibt den Vertrag mit
    const schritt3 = readFileSync('src/components/dashboard/nebenkosten/NebenkostenStep3Abrechnung.tsx', 'utf-8');
    expect(schritt3).toContain('mietvertragId: abrechnung.mietvertragId ?? undefined,');
  });
});
