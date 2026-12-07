// Mail zur Kündigungsbestätigung: Betreff, Textteil, HTML und Anhangname. Seit 06.12.2026 hier statt in
// send-kuendigungsbestaetigung: Der MCP-Server zeigt dem Nutzer vor dem Versand genau die Mail, die die Function danach
// verschickt. Ohne Bibliotheksimporte.
import { FIRMA, pflichtangabenHtml, pflichtangabenText } from './firma.ts';
import { mietobjekt } from './kuendigungsbestaetigung.ts';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function datumDeutsch(iso: string): string {
  const [jahr, monat, tag] = iso.slice(0, 10).split('-');
  return `${tag}.${monat}.${jahr}`;
}

/** Lage der Mietsache in Betreff und Text: Bezeichnung der Einheit und Anschrift des Objekts */
export function lageDerMietsache(bezeichnung: string | null | undefined, adresse: string | null | undefined): string {
  // Einzeilig: Die Lage steht im Betreff, ein Zeilenumbruch aus den Stammdaten darf dort keine Kopfzeile beginnen
  return [bezeichnung, adresse]
    .map(t => (t ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(', ');
}

/**
 * Die Anrede ist die einzige Textstelle vom Client — einzeilig, begrenzt (im HTML maskiert); sonst die neutrale Anrede.
 */
export function anredeDerMail(roh: unknown): string {
  const anrede = typeof roh === 'string' ? roh.replace(/[\r\n\t]+/g, ' ').trim() : '';
  return anrede.length > 0 && anrede.length <= 200 && anrede.endsWith(',') ? anrede : 'Sehr geehrte Damen und Herren,';
}

export interface BestaetigungsMail {
  betreff: string;
  text: string;
  html: string;
  anhangName: string;
}

/**
 * Die Mail zur Bestätigung. `vertragsende` ist das maßgebliche Ende (JJJJ-MM-TT); `objekt` folgt dem Einheitentyp,
 * die Vertragsart zählt nur, wenn sie bewusst anders gesetzt ist (mietobjekt).
 */
export function bestaetigungsMail(p: {
  anrede: string;
  vertragsart: string | null | undefined;
  einheitentyp: string | null | undefined;
  lage: string;
  vertragsende: string;
}): BestaetigungsMail {
  const ende = datumDeutsch(p.vertragsende);
  const objekt = mietobjekt(p.vertragsart, p.einheitentyp).akkusativ;
  const { anrede, lage } = p;
  const betreff = `Bestätigung Ihrer Kündigung${lage ? ` – ${lage}` : ''}`;
  const text =
    `${anrede}\n\n` +
    `anbei erhalten Sie unsere schriftliche Bestätigung Ihrer Kündigung. ` +
    `Das Mietverhältnis über ${objekt}${lage ? ` ${lage}` : ''} endet zum ${ende}.\n\n` +
    `Das Bestätigungsschreiben mit allen Hinweisen zur Rückgabe ist dieser E-Mail als PDF beigefügt. ` +
    `Für die Übergabe vereinbaren wir rechtzeitig vorher einen Termin mit Ihnen.\n\n` +
    `Mit freundlichen Grüßen\n${FIRMA.name}\n\n` +
    `Tel. ${FIRMA.telefon} · ${FIRMA.email}\n` +
    `${pflichtangabenText()}\n`;
  return {
    betreff,
    text,
    html: mailHtml({ anrede, objekt, lage, ende }),
    anhangName: `Kuendigungsbestaetigung_${ende.replace(/\./g, '-')}.pdf`,
  };
}

function mailHtml(p: { anrede: string; objekt: string; lage: string; ende: string }): string {
  const logoUrl = 'https://dashboard.niimmo.de/nilimmo-logo.png';
  const lage = escapeHtml(p.lage);
  return `<!DOCTYPE html>
<html lang="de">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:#333;">
<table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:20px 0;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
  <tr><td style="background-color:#3a3a3a;padding:24px 32px;text-align:center;">
    <img src="${logoUrl}" alt="NiImmo" height="40" style="margin-bottom:12px;display:inline-block;" />
    <h1 style="color:#ffffff;margin:0;font-size:20px;font-weight:700;">Bestätigung Ihrer Kündigung</h1>
  </td></tr>
  <tr><td style="padding:32px;font-size:15px;line-height:1.6;">
    <p style="margin:0 0 16px;">${escapeHtml(p.anrede)}</p>
    <p style="margin:0 0 16px;">anbei erhalten Sie unsere schriftliche Bestätigung Ihrer Kündigung. Das Mietverhältnis über ${p.objekt}${lage ? ` ${lage}` : ''} endet zum <strong>${p.ende}</strong>.</p>
    <p style="margin:0 0 16px;">Das Bestätigungsschreiben mit allen Hinweisen zur Rückgabe ist dieser E-Mail als PDF beigefügt. Für die Übergabe vereinbaren wir rechtzeitig vorher einen Termin mit Ihnen.</p>
    <p style="margin:24px 0 0;">Mit freundlichen Grüßen<br><strong>${FIRMA.name}</strong></p>
  </td></tr>
  <tr><td style="background-color:#f8f9fa;padding:16px 32px;border-top:1px solid #eee;text-align:center;">
    <p style="margin:0 0 6px;font-size:12px;color:#999;">Tel. ${FIRMA.telefon} • ${FIRMA.email}</p>
    ${pflichtangabenHtml()}
  </td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
