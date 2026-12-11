/**
 * Mailtext und Zustellprüfung der Betriebskostenabrechnung — ohne Deno-Importe, damit Vitest die Datei lädt
 * (Test: src/utils/nebenkostenMailText.test.ts). Einziger Import: die Firmendaten aus _shared/firma.ts.
 *
 * Abnahmeprüfung 30.11.2026:
 * - Befund 2.1: Nach Ablauf der Abrechnungsfrist (§ 556 Abs. 3 S. 3 BGB) verlangte die Mail die volle Nachzahlung.
 *   Jetzt nur den Betrag, den die App als forderbar schickt (geforderteNachzahlung); fehlt er (Frontend vor dem
 *   30.11.2026), nach Fristende vorsichtshalber keinen.
 * - Befund 2.4: Eigene Kopie der Firmendaten ersetzt durch _shared/firma.ts, Pflichtangaben nach § 35a GmbHG in der
 *   Fußzeile, abgelehnte Empfänger werden gemeldet statt als gesendet gezählt.
 */
import { FIRMA, pflichtangabenHtml } from './firma.ts';

export interface AbrechnungsMailDaten {
  recipientName: string;
  immobilieAdresse: string;
  einheitBezeichnung: string;
  abrechnungsjahr: number;
  saldo: number;
  /** Seit 30.11.2026: Nachzahlung, die gefordert wird (0 … saldo). Fehlt bei älteren Aufrufen. */
  geforderteNachzahlung?: number | null;
  /** Seit 30.11.2026: Grund, wenn weniger als der Saldo gefordert wird */
  nachzahlungHinweis?: string | null;
}

/**
 * Ablauf des 31.12. des Folgejahres in deutscher Zeit (im Dezember MEZ = UTC+1). Dieselbe Rechnung wie
 * abrechnungsfristEnde in src/utils/nebenkostenBerechnung.ts — ein Test hält beide gleich.
 */
export function abrechnungsfristEnde(abrechnungsjahr: number): Date {
  return new Date(Date.UTC(abrechnungsjahr + 1, 11, 31, 22, 59, 59, 999));
}

/** Nachzahlung, die die Mail fordert: der Wert der App, begrenzt auf 0 … Saldo. */
export function geforderteNachzahlung(daten: AbrechnungsMailDaten, jetzt: Date = new Date()): number {
  const saldo = Number(daten.saldo) || 0;
  if (!(saldo > 0.01)) return 0;
  const angefragt = daten.geforderteNachzahlung;
  if (typeof angefragt === 'number' && Number.isFinite(angefragt)) {
    return Math.min(saldo, Math.max(0, angefragt));
  }
  // Älteres Frontend ohne Angabe: Nach Fristende weiß die Function nicht, ob rechtzeitig mitgeteilt wurde — dann
  // lieber keine Nachzahlung verlangen als eine ausgeschlossene
  return jetzt > abrechnungsfristEnde(daten.abrechnungsjahr) ? 0 : saldo;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const euro = (b: number) => b.toFixed(2).replace('.', ',');

export function generateEmailHtml(daten: AbrechnungsMailDaten, jetzt: Date = new Date()): string {
  const saldo = Number(daten.saldo) || 0;
  const isNachzahlung = saldo > 0.01;
  const isGuthaben = saldo < -0.01;
  const gefordert = geforderteNachzahlung(daten, jetzt);
  const nichtsGefordert = isNachzahlung && gefordert <= 0.005;
  const teilweise = isNachzahlung && !nichtsGefordert && gefordert < saldo - 0.005;
  const headerColor = nichtsGefordert ? '#555555' : isNachzahlung ? '#C0392B' : isGuthaben ? '#27AE60' : '#555555';
  const logoUrl = 'https://dashboard.niimmo.de/nilimmo-logo.png';
  // Edge Functions laufen in UTC: Zwischen Mitternacht und 1 bzw. 2 Uhr deutscher Zeit stand
  // bis zum 28.10.2026 noch das Datum des Vortags in der Mail. Deshalb fest Europe/Berlin.
  const heute = jetzt.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' });
  const hinweis = daten.nachzahlungHinweis
    ? escapeHtml(String(daten.nachzahlungHinweis).slice(0, 300))
    : 'Ablauf der Abrechnungsfrist, § 556 Abs. 3 S. 3 BGB';

  const ergebnisText = nichtsGefordert
    ? `<strong>Laut Abrechnung ergibt sich eine Nachzahlung von ${euro(saldo)} €.</strong><br>Diese machen wir nicht geltend (${hinweis}).`
    : teilweise
    ? `<strong>Nachzahlung laut Abrechnung: ${euro(saldo)} €</strong><br>Gefordert werden davon nur ${euro(gefordert)} € (${hinweis}). Bitte überweisen Sie diesen Betrag innerhalb von 30 Tagen auf das bekannte Mietkonto.`
    : isNachzahlung
    ? `<strong>Nachzahlungsbetrag: ${euro(saldo)} €</strong><br>Bitte überweisen Sie diesen Betrag innerhalb von 30 Tagen auf das bekannte Mietkonto.`
    : isGuthaben
    ? `<strong>Guthaben: ${euro(Math.abs(saldo))} €</strong><br>Das Guthaben wird Ihnen umgehend erstattet.`
    : `<strong>Die Abrechnung ist ausgeglichen.</strong><br>Es ergibt sich weder eine Nachzahlung noch ein Guthaben.`;

  const name = escapeHtml(daten.recipientName);
  const adresse = escapeHtml(daten.immobilieAdresse);
  const einheit = escapeHtml(daten.einheitBezeichnung);
  const jahr = Number(daten.abrechnungsjahr);
  const hintergrund = nichtsGefordert ? '#F7F7F7' : isNachzahlung ? '#FFF5F5' : isGuthaben ? '#F0FFF4' : '#F7F7F7';

  return `<!DOCTYPE html>
<html lang="de">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:#333;">
<table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:20px 0;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">

  <tr><td style="background-color:${headerColor};padding:24px 32px;text-align:center;">
    <img src="${logoUrl}" alt="NiImmo" height="40" style="margin-bottom:12px;display:inline-block;" />
    <h1 style="color:#ffffff;margin:0;font-size:20px;font-weight:700;">Betriebskostenabrechnung ${jahr}</h1>
  </td></tr>

  <tr><td style="padding:32px;">
    <p style="margin:0 0 16px;">Sehr geehrte/r ${name},</p>
    <p style="margin:0 0 20px;">anbei erhalten Sie Ihre Betriebskostenabrechnung für das Jahr <strong>${jahr}</strong> für die Einheit <strong>${einheit}</strong>, ${adresse}.</p>

    <div style="background-color:${hintergrund};border:2px solid ${headerColor};border-radius:8px;padding:20px;margin:20px 0;text-align:center;">
      <p style="margin:0;font-size:15px;color:${headerColor};">${ergebnisText}</p>
    </div>

    <p style="margin:0 0 16px;">Die vollständige Abrechnung mit allen Einzelpositionen finden Sie im beigefügten PDF.</p>
    <p style="margin:0 0 16px;">Einwendungen gegen die Abrechnung können Sie innerhalb von zwölf Monaten nach Zugang geltend machen (§ 556 Abs. 3 BGB). Die zugrunde liegenden Belege können Sie nach Terminvereinbarung einsehen. Antworten auf diese E-Mail erreichen uns unter ${escapeHtml(FIRMA.email)}.</p>

    <p style="margin:24px 0 0;">Mit freundlichen Grüßen,<br>
    <strong>${escapeHtml(FIRMA.name)}</strong></p>
  </td></tr>

  <tr><td style="background-color:#f8f9fa;padding:16px 32px;border-top:1px solid #eee;text-align:center;">
    ${pflichtangabenHtml()}
    <p style="margin:4px 0 0;font-size:12px;color:#999;">Tel. ${escapeHtml(FIRMA.telefon)} • ${escapeHtml(FIRMA.email)}</p>
    <p style="margin:4px 0 0;font-size:12px;color:#bbb;">Erstellt am ${heute}</p>
  </td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;
}

/**
 * Absender: eigenes Postfach, wenn eingerichtet (NEBENKOSTEN_SMTP_FROM), sonst die Absenderadresse des Mahnungs-
 * Postfachs, mit dem sich die Function anmeldet (MAHNUNG_SMTP_FROM_EMAIL, wie send-mahnung). Bis zum 30.11.2026 stand
 * hier der falsche Name MAHNUNG_SMTP_FROM — live nicht gesetzt, der Absender war fest mahnung@niimmo.de.
 */
export function absenderAdresse(env: (name: string) => string | undefined, smtpUser: string): string {
  return env('NEBENKOSTEN_SMTP_FROM') || env('MAHNUNG_SMTP_FROM_EMAIL') || env('MAHNUNG_SMTP_FROM') || smtpUser;
}

/**
 * Wer die Mail angenommen hat. nodemailer wirft nur, wenn KEIN Empfänger angenommen wurde; einzelne Ablehnungen
 * stehen in info.rejected. Bis zum 30.11.2026 galten auch sie als „gesendet“.
 */
export function zustellung(
  empfaenger: readonly string[],
  info: { accepted?: unknown[]; rejected?: unknown[] } | null | undefined
): { angenommen: string[]; abgelehnt: string[] } {
  const adresse = (e: unknown) =>
    (typeof e === 'string' ? e : (e as { address?: string } | null)?.address ?? String(e)).trim().toLowerCase();
  const abgelehnt = new Set((info?.rejected ?? []).map(adresse));
  return {
    angenommen: empfaenger.filter((e) => !abgelehnt.has(e.trim().toLowerCase())),
    abgelehnt: empfaenger.filter((e) => abgelehnt.has(e.trim().toLowerCase())),
  };
}

/**
 * Betreff und Name des Anhangs. Seit 11.12.2026 hier statt in der Function, damit die Versand-Vorschau des
 * MCP-Servers genau die Mail zeigt, die send-nebenkostenabrechnung verschickt.
 */
export function abrechnungsMailBetreff(abrechnungsjahr: number, einheitBezeichnung: string): string {
  return `Betriebskostenabrechnung ${abrechnungsjahr} – ${einheitBezeichnung}`;
}

export function abrechnungsAnhangName(abrechnungsjahr: number, recipientName: string): string {
  const safeName = String(recipientName ?? '').replace(/[^\wÄÖÜäöüß -]/g, '').replace(/\s+/g, '_');
  return `Betriebskostenabrechnung_${abrechnungsjahr}_${safeName}.pdf`;
}

/**
 * Empfänger, die am Vertrag nicht hinterlegt sind (seit 11.12.2026). Erlaubt sind nur die Adressen der Vertragsmieter,
 * zerlegt wie mailadressenDerMieter() — dieselbe Liste, die die App als Empfänger vorschlägt.
 */
export function fremdeEmpfaenger(empfaenger: readonly string[], hinterlegt: readonly string[]): string[] {
  const erlaubt = new Set(hinterlegt.map((a) => a.trim().toLowerCase()));
  return empfaenger.filter((a) => !erlaubt.has(a.trim().toLowerCase()));
}

/** Grobe Klartextfassung des HTML-Briefs, damit das Protokoll lesbar ist. */
export function htmlZuText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
