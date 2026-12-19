// Gemeinsamer Rahmen der Mails an Mieter (19.12.2026): Kopf mit Logo, Text nach der Schreibvorlage, Gruß, Fußzeile mit
// den Pflichtangaben (§ 35a GmbHG). Bis dahin hatten Mahnung, Kündigungsbestätigung und Betriebskostenabrechnung je eine
// eigene Kopie. Was im Text steht, bestimmt die Vorlage; Rahmen, Farben und Pflichtangaben stehen hier.
// Ohne Bibliotheksimporte.
import { FIRMA, pflichtangabenHtml, pflichtangabenText } from './firma.ts';
import type { GerendertesSchreiben, PlatzhalterEintrag, VorlagenKatalog, VorlagenKontext } from './schreibvorlage.ts';

export interface FertigeMail {
  betreff: string;
  html: string;
  /** Textteil der Mail; ihn zeigt auch die Vorschau im Konnektor */
  text: string;
}

/** Ein Block der Mail (Tabelle, Kasten) als HTML und als Zeilen des Textteils; der Titel ist noch nicht maskiert */
export interface MailBlock {
  html(titel: string | undefined): string;
  text(titel: string | undefined): string[];
}

export function escapeHtml(wert: unknown): string {
  return String(wert ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Text der Vorlage als HTML: maskiert, **fett**, Zeilenumbrüche. Ein einzeln stehendes „**“ fällt weg. */
export function mailHtmlText(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*\*/g, '')
    .replace(/\n/g, '<br>');
}

/** Text der Vorlage ohne Auszeichnung */
export function mailKlartext(text: string): string {
  return text.replace(/\*\*/g, '');
}

/**
 * Werte für den Mailtext: einzeilig (sie stehen auch im Betreff, ein Umbruch dürfte dort keine Kopfzeile beginnen) und
 * ohne „**“, das sonst als fett gälte.
 */
export function mailWerte(werte: Record<string, string | undefined>): VorlagenKontext['werte'] {
  return Object.fromEntries(
    Object.entries(werte).map(([n, w]) => [n, w === undefined ? undefined : String(w).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()]),
  );
}

/** Platzhalter mit den Firmendaten, in jeder Mail */
export const FIRMA_PLATZHALTER: Record<string, PlatzhalterEintrag> = {
  firma_name: { beschreibung: 'Name der Firma', beispiel: FIRMA.name },
  firma_email: { beschreibung: 'E-Mail der Verwaltung', beispiel: FIRMA.email },
  firma_telefon: { beschreibung: 'Telefon der Verwaltung', beispiel: FIRMA.telefon },
};
export const firmaWerte = () => ({ firma_name: FIRMA.name, firma_email: FIRMA.email, firma_telefon: FIRMA.telefon });

/** Feste Texte, die jede Mailvorlage hat */
export const MAIL_TEXTE: VorlagenKatalog['texte'] = {
  kopfzeile: { beschreibung: 'Überschrift im farbigen Kopf der E-Mail', pflicht: true },
  fusszeile: { beschreibung: 'Kleiner Text ganz unten, nach den Pflichtangaben der Firma (die setzt die Software)', pflicht: false },
};

/** Hervorgehobener Kasten; sein Text ist der Titel des Abschnitts */
export const KASTEN_BESCHREIBUNG = 'Hervorgehobener Kasten. Sein Text ist der Titel des Abschnitts (Feld titel), **fett** und Zeilenumbrüche gehen.';

export function kasten(stil: string): MailBlock {
  return {
    html: (titel) => (titel ? `<div style="${stil}"><p style="margin:0;font-size:15px;">${mailHtmlText(titel)}</p></div>` : ''),
    text: (titel) => (titel ? [mailKlartext(titel)] : []),
  };
}

/** Setzt die Mail aus der gefüllten Vorlage */
export function setzeMail(s: GerendertesSchreiben, o: { farbe: string; bloecke?: Record<string, MailBlock> }): FertigeMail {
  const bloecke = o.bloecke ?? {};
  const p = (inhalt: string) => `<p style="margin:0 0 16px;">${inhalt}</p>`;
  const html: string[] = [p(mailHtmlText(s.anrede))];
  const text: string[] = [mailKlartext(s.anrede)];
  for (const t of s.teile) {
    if (t.art === 'block') {
      const block = Object.prototype.hasOwnProperty.call(bloecke, t.block) ? bloecke[t.block] : undefined;
      if (!block) throw new Error(`Den Block „${t.block}“ gibt es in dieser E-Mail nicht.`);
      html.push(block.html(t.titel));
      text.push(block.text(t.titel).join('\n'));
      continue;
    }
    const titel = t.titel ? `<strong>${mailHtmlText(mailKlartext(t.titel))}</strong>` : '';
    if (t.art === 'liste') {
      if (titel) html.push(p(titel));
      html.push(`<ul style="margin:0 0 16px;padding-left:20px;">${t.punkte.map((x) => `<li>${mailHtmlText(x)}</li>`).join('')}</ul>`);
      text.push([...(t.titel ? [mailKlartext(t.titel)] : []), ...t.punkte.map((x) => `- ${mailKlartext(x)}`)].join('\n'));
    } else {
      const inhalt = mailHtmlText(t.fett ? mailKlartext(t.text) : t.text);
      html.push(p(`${titel ? `${titel}<br>` : ''}${t.fett ? `<strong>${inhalt}</strong>` : inhalt}`));
      text.push([...(t.titel ? [mailKlartext(t.titel)] : []), mailKlartext(t.text)].join('\n'));
    }
  }
  if (s.schlusssatz) {
    html.push(p(mailHtmlText(s.schlusssatz)));
    text.push(mailKlartext(s.schlusssatz));
  }
  const fusszeile = s.texte.fusszeile ?? '';
  const kontakt = `Tel. ${FIRMA.telefon} · ${FIRMA.email}`;
  return {
    betreff: mailKlartext(s.betreff).replace(/\s+/g, ' ').trim(),
    html: `<!DOCTYPE html>
<html lang="de">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:#333;">
<table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:20px 0;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
  <tr><td style="background-color:${o.farbe};padding:24px 32px;text-align:center;">
    <img src="https://dashboard.niimmo.de/nilimmo-logo.png" alt="${escapeHtml(FIRMA.nameKurz)}" height="40" style="margin-bottom:12px;display:inline-block;" />
    <h1 style="color:#ffffff;margin:0;font-size:20px;font-weight:700;">${escapeHtml(mailKlartext(s.texte.kopfzeile ?? ''))}</h1>
  </td></tr>
  <tr><td style="padding:32px;font-size:15px;line-height:1.6;">
    ${html.filter(Boolean).join('\n    ')}
    <p style="margin:24px 0 0;">${mailHtmlText(s.gruss)}<br><strong>${escapeHtml(FIRMA.name)}</strong></p>
  </td></tr>
  <tr><td style="background-color:#f8f9fa;padding:16px 32px;border-top:1px solid #eee;text-align:center;">
    ${pflichtangabenHtml()}
    <p style="margin:4px 0 0;font-size:12px;color:#888;">${escapeHtml(kontakt)}</p>${
      fusszeile ? `\n    <p style="margin:8px 0 0;font-size:11px;color:#888;">${mailHtmlText(fusszeile)}</p>` : ''
    }
  </td></tr>
</table>
</td></tr>
</table>
</body>
</html>`,
    text: [
      ...text.filter(Boolean),
      `${mailKlartext(s.gruss)}\n${FIRMA.name}`,
      `--\n${kontakt}\n${pflichtangabenText()}`,
      ...(fusszeile ? [mailKlartext(fusszeile)] : []),
    ].join('\n\n'),
  };
}
