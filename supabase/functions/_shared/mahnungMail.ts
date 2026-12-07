// Mail zur Mahnung (Stufe 1 und 2): Betreff, HTML und Textteil. Seit 06.12.2026 hier statt in send-mahnung: Der
// MCP-Server zeigt dem Nutzer vor dem Versand genau die Mail, die send-mahnung danach verschickt. Ohne Bibliotheksimporte.
import { FIRMA, pflichtangabenHtml, pflichtangabenText } from './firma.ts';

/** Was die Mail aus Anfrage und Vormerkung braucht (Teil von MahnungEmailRequest in send-mahnung) */
export interface MahnungMailDaten {
  recipientName: string;
  mahnstufe: number;
  gesamtbetrag: number;
  rueckstandBetrag: number;
  mahngebuehren: number;
  verzugszinsen: number;
  zusaetzlicheKosten: number;
  zahlungsfristTage: number;
  immobilieName: string;
  immobilieAdresse: string;
  forderungen?: Array<{ sollmonat: string; sollbetrag: number }>;
}

/** Beträge eines gespeicherten Schreibens (mahnung_versand.betraege) */
export interface SchreibenBetraegeMail {
  gesamtRueckstand: number;
  mahnkostenGesamt: number;
  verzugszinsenGesamt: number;
  zahlungsfristTage: number;
}

/**
 * Mit Vormerkung nennt die Mail Stufe und Beträge des gespeicherten Schreibens, nicht die der Anfrage (28.10.2026) --
 * beim späteren Versand hat der Dialog die Beträge gar nicht mehr.
 */
export function mailDatenAusVormerkung<T extends MahnungMailDaten>(anfrage: T, stufe: number, b: SchreibenBetraegeMail | null): T {
  return b
    ? {
        ...anfrage,
        mahnstufe: stufe,
        rueckstandBetrag: b.gesamtRueckstand,
        mahngebuehren: b.mahnkostenGesamt,
        verzugszinsen: b.verzugszinsenGesamt,
        zusaetzlicheKosten: 0,
        gesamtbetrag: b.gesamtRueckstand + b.mahnkostenGesamt + b.verzugszinsenGesamt,
        zahlungsfristTage: b.zahlungsfristTage,
      }
    : { ...anfrage, mahnstufe: stufe };
}

/** Betreff der Mail */
export function mahnungMailBetreff(stufe: number, immobilieName: string): string {
  return `${stufe}. Mahnung — Mietrückstand | ${immobilieName}`;
}

/**
 * Kalendertag in deutscher Zeit, um versatzTage verschoben, als TT.MM.JJJJ. Die Function laeuft
 * in UTC: Zwischen 0 und 2 Uhr nannte die Mail bis zum 27.10.2026 Datum und Frist einen Tag
 * frueher als das Schreiben, das im Browser entsteht.
 */
export function berlinerTag(versatzTage: number): string {
  const [tag, monat, jahr] = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(new Date())
    .split('.')
    .map(Number);
  // UTC-Mittag: Addieren von Tagen ueber eine Zeitumstellung hinweg bleibt auf dem Kalendertag
  const ziel = new Date(Date.UTC(jahr, monat - 1, tag + versatzTage, 12));
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(ziel);
}

/** Text in HTML einsetzen: Name und Objekt kommen aus der Anfrage */
export function htmlText(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * HTML der Mahnungsmail samt Fusszeile mit den Pflichtangaben. Nur Stufe 1 und 2: Stufe 3 kuendigt fristlos und
 * geht seit dem 30.11.2026 nicht mehr per Mail (STUFE3_NUR_SCHRIFTLICH) -- der Satz „Mit dem beigefuegten Schreiben
 * kuendigen wir …“ ist deshalb entfallen.
 */
export function generateMahnungHtml(data: MahnungMailDaten, fristDatum: string | null): string {
  // Bei leerem Fristfeld kam null an -- die Mail nannte dann den heutigen Tag als Frist,
  // das PDF heute + 7 (27.10.2026). Gleiche Vorgabe wie im PDF.
  const fristTage = Number.isFinite(Number(data.zahlungsfristTage)) && Number(data.zahlungsfristTage) > 0
    ? Number(data.zahlungsfristTage)
    : 7;
  // Geprueftes Datum aus dem Schreiben; ohne (aeltere App-Fassung) wie bisher ab heute gerechnet
  const fristFormatted = fristDatum ? fristDatum.split('-').reverse().join('.') : berlinerTag(fristTage);
  const heute = berlinerTag(0);

  const eskalationsText = data.mahnstufe === 1
    ? 'Wir bitten Sie höflich, den ausstehenden Betrag bis zum genannten Datum zu begleichen. Sollte die Zahlung bereits unterwegs sein, betrachten Sie dieses Schreiben als gegenstandslos.'
    : 'Trotz unserer ersten Mahnung haben wir bislang keinen Zahlungseingang feststellen können. Wir fordern Sie daher nachdrücklich auf, den offenen Betrag umgehend zu begleichen. Sollten Sie nicht innerhalb der genannten Frist zahlen, behalten wir uns die Einleitung weiterer Maßnahmen vor.';
  const headerColor = data.mahnstufe === 1 ? '#E67E22' : '#E74C3C';

  let forderungenRows = '';
  if (data.forderungen && data.forderungen.length > 0) {
    forderungenRows = data.forderungen.map(f => {
      const monat = new Date(f.sollmonat).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
      return `<tr><td style="padding:8px 12px;border-bottom:1px solid #eee;">${htmlText(monat)}</td><td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:right;">${f.sollbetrag.toFixed(2)} €</td></tr>`;
    }).join('');
  }

  const logoUrl = 'https://dashboard.niimmo.de/nilimmo-logo.png';
  // Absender und Fusszeile aus _shared/firma.ts: Pflichtangaben nach § 35a GmbHG (Abnahmepruefung 30.11.2026, 1.9 --
  // bis dahin mit falsch geschriebenem Firmennamen und ohne Registergericht, HRB und Geschaeftsfuehrer). Der Dateiname
  // des Logos bleibt.

  return `<!DOCTYPE html>
<html lang="de">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:#333;">
<table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:20px 0;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
<tr><td style="background-color:${headerColor};padding:24px 32px;text-align:center;">
  <img src="${logoUrl}" alt="${htmlText(FIRMA.nameKurz)}" height="40" style="margin-bottom:12px;display:inline-block;" />
  <h1 style="color:#ffffff;margin:0;font-size:22px;font-weight:700;">${data.mahnstufe}. Mahnung — Mietrückstand</h1>
</td></tr>
<tr><td style="padding:32px;">
  <p style="margin:0 0 16px;font-size:15px;">Datum: ${heute}</p>
  <p style="margin:0 0 8px;font-size:15px;">Sehr geehrte/r <strong>${htmlText(data.recipientName)}</strong>,</p>
  <p style="margin:0 0 20px;font-size:15px;">bezüglich Ihres Mietvertrags für das Objekt <strong>${htmlText(data.immobilieName)}</strong>, ${htmlText(data.immobilieAdresse)}, besteht folgender Zahlungsrückstand:</p>
  ${forderungenRows ? `
  <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;border:1px solid #ddd;border-radius:4px;overflow:hidden;">
    <tr style="background-color:#f8f8f8;">
      <th style="padding:10px 12px;text-align:left;font-size:14px;border-bottom:2px solid #ddd;">Monat</th>
      <th style="padding:10px 12px;text-align:right;font-size:14px;border-bottom:2px solid #ddd;">Betrag</th>
    </tr>
    ${forderungenRows}
  </table>` : ''}
  <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;background-color:#fdf2f0;border-radius:6px;padding:4px;">
    <tr><td style="padding:8px 16px;font-size:14px;">Mietrückstand</td><td style="padding:8px 16px;text-align:right;font-size:14px;">${data.rueckstandBetrag.toFixed(2)} €</td></tr>
    <tr><td style="padding:8px 16px;font-size:14px;">Mahngebühren</td><td style="padding:8px 16px;text-align:right;font-size:14px;">${data.mahngebuehren.toFixed(2)} €</td></tr>
    ${data.verzugszinsen > 0 ? `<tr><td style="padding:8px 16px;font-size:14px;">Verzugszinsen</td><td style="padding:8px 16px;text-align:right;font-size:14px;">${data.verzugszinsen.toFixed(2)} €</td></tr>` : ''}
    ${data.zusaetzlicheKosten > 0 ? `<tr><td style="padding:8px 16px;font-size:14px;">Zusätzliche Kosten</td><td style="padding:8px 16px;text-align:right;font-size:14px;">${data.zusaetzlicheKosten.toFixed(2)} €</td></tr>` : ''}
    <tr style="border-top:2px solid ${headerColor};">
      <td style="padding:12px 16px;font-size:16px;font-weight:700;color:${headerColor};">Gesamtbetrag</td>
      <td style="padding:12px 16px;text-align:right;font-size:18px;font-weight:700;color:${headerColor};">${data.gesamtbetrag.toFixed(2)} €</td>
    </tr>
  </table>
  <div style="background-color:#fff3cd;border-left:4px solid #ffc107;padding:12px 16px;margin-bottom:20px;border-radius:0 4px 4px 0;">
    <p style="margin:0;font-size:14px;font-weight:600;">Bitte überweisen Sie den Gesamtbetrag von ${data.gesamtbetrag.toFixed(2)} € bis spätestens zum <strong>${fristFormatted}</strong>.</p>
  </div>
  <p style="margin:0 0 24px;font-size:14px;line-height:1.6;">${eskalationsText}</p>
  <p style="margin:0 0 8px;font-size:14px;">Das Mahnungsschreiben ist dieser E-Mail als PDF beigefügt.</p>
  <p style="margin:0 0 4px;font-size:14px;">Mit freundlichen Grüßen</p>
  <p style="margin:0 0 0;font-size:14px;font-weight:600;">${htmlText(FIRMA.name)}</p>
</td></tr>
<tr><td style="background-color:#f8f8f8;padding:20px 32px;border-top:1px solid #eee;">
  <!-- Pflichtangaben -->
  ${pflichtangabenHtml()}
  <p style="margin:8px 0 4px;font-size:11px;color:#888;text-align:center;">Diese E-Mail wurde automatisch generiert. Bei Fragen wenden Sie sich bitte an ${htmlText(FIRMA.email)} oder ${htmlText(FIRMA.telefon)}.</p>
  <p style="margin:0;font-size:11px;color:#888;text-align:center;">Mahnstufe: ${data.mahnstufe} | Datum: ${heute}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/**
 * Textteil der Mail (30.11.2026): der Brief als Klartext, die Pflichtangaben nach § 35a GmbHG aus _shared/firma.ts.
 * Die Fusszeile des HTML wird dafuer weggelassen, sonst stuenden die Angaben doppelt da.
 */
export function mahnungText(html: string): string {
  const ohneFuss = html.replace(/<!-- Pflichtangaben[\s\S]*$/, '');
  return `${htmlZuText(ohneFuss)}\n\n--\n${pflichtangabenText()}`;
}

/** Grobe Klartextfassung des HTML-Briefs, damit das Protokoll lesbar ist. */
export function htmlZuText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    // &amp; zuletzt, sonst würde aus dem Text „&lt;“ (maskiert &amp;lt;) ein „<“
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
