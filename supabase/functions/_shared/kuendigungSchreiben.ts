// Seit 06.12.2026 in _shared (vorher src/utils/kuendigungPdfGenerator.ts): Der MCP-Server erzeugt dasselbe Schreiben unter Deno. jsPDF und
// die Bilder kommen als BriefMittel von außen; die App reicht sie in src/utils/kuendigungPdfGenerator.ts herein. Ohne Bibliotheksimporte.
import { beginneBrief, type BriefMittel, type Unterzeichner } from './briefbogen.ts';
import type { Mietart } from './kuendigungsfristen.ts';
import {
  anschriftDerMietsache,
  anschriftZeile,
  briefanrede,
  anredeFuerSchreiben,
  bestaetigungsAbsaetze,
  type BestaetigungsDaten,
} from './kuendigungsbestaetigung.ts';

export type KuendigungsTyp = 'ordentlich' | 'ausserordentlich_fristlos' | 'ausserordentlich_mit_frist';

export interface KuendigungPdfData {
  // Empfaenger
  anrede: string;
  mieterName: string;
  mieterNachname: string;
  /** Alle Mieter des Vertrags; ohne Angabe gilt nur mieterNachname. */
  mieter?: Array<{ vorname: string; nachname: string }>;
  mieterAdresse: string;
  mieterPlzOrt: string;
  /**
   * Anschrift unter dem Namen, je Zeile (seit 17.12.2026, auch für Anschriften im Ausland mit mehr als zwei Zeilen).
   * Gesetzt geht sie vor mieterAdresse/mieterPlzOrt.
   */
  anschriftZeilen?: string[];

  // Vertrag
  einheitBezeichnung: string;
  immobilieAdresse: string;
  vertragStart: string;

  // Kuendigung
  kuendigungsdatum: string;
  /** Stichwort aus der Auswahl, z. B. „Eigenbedarf“ */
  kuendigungsgrund: string;
  /**
   * Die konkreten Gründe als Text. Bei Wohnraum Pflicht (§ 573 Abs. 3, § 569 Abs. 4 BGB): Bis zum 30.11.2026 stand
   * im Schreiben nur das Stichwort, und der Vertrag wurde trotzdem gekündigt (Abnahmeprüfung 30.11.2026, Befund 1.8).
   */
  begruendung?: string;
  /** Für die Fundstelle im Begründungsabsatz; ohne Angabe Wohnraum */
  mietart?: Mietart;
  kuendigungstyp: KuendigungsTyp;
  datum: string;

  // Fristen
  auszugsdatum: string;

  // Freitext
  freitext?: string;

  // Bemerkungen
  bemerkungen?: string;

  /** Rückfragenblock und Unterschrift; im Dialog vorbelegt mit dem Angemeldeten (31.10.2026) */
  unterzeichner: Unterzeichner;
}

/** Die Bestätigung trägt dieselbe Person wie Rückfragenblock und Unterschrift. */
export type KuendigungsbestaetigungPdfData = BestaetigungsDaten & { unterzeichner: Unterzeichner };

const RUECKFRAGEN = 'Für Rückfragen stehen wir Ihnen gerne unter den oben genannten Kontaktdaten zur Verfügung.';

/** Betreff wie in der Briefvorlage: Art des Schreibens – Anschrift des Objekts */
function betreff(art: string, adresse: string | null | undefined): string {
  return adresse?.trim() ? `${art} – ${adresse.trim()}` : art;
}

export function kuendigungBetreff(data: Pick<KuendigungPdfData, 'kuendigungstyp' | 'immobilieAdresse'>): string {
  const art = data.kuendigungstyp === 'ausserordentlich_fristlos'
    ? 'Außerordentliche fristlose Kündigung des Mietvertrages'
    : data.kuendigungstyp === 'ausserordentlich_mit_frist'
      ? 'Außerordentliche Kündigung des Mietvertrages'
      : 'Kündigung des Mietvertrages';
  return betreff(art, data.immobilieAdresse);
}

/**
 * Einleitung des Begründungsabsatzes, null ohne Grund. Bei Wohnraum mit der Vorschrift, die die Angabe der Gründe
 * verlangt: § 573 Abs. 3 (ordentlich), § 573d Abs. 1 mit § 573 Abs. 3 (außerordentlich mit Frist), § 569 Abs. 4
 * (fristlos). Bei Gewerbe, Garage und Stellplatz braucht die ordentliche Kündigung keinen Grund.
 */
export function kuendigungsgruendeEinleitung(
  data: Pick<KuendigungPdfData, 'kuendigungsgrund' | 'begruendung' | 'kuendigungstyp' | 'mietart'>
): string | null {
  // „Sonstiges“ ist kein Grund, den der Brief nennen sollte — dann sprechen allein die ausgeführten Gründe
  const stichwort = data.kuendigungsgrund?.trim() === 'Sonstiges' ? '' : data.kuendigungsgrund?.trim();
  const text = data.begruendung?.trim();
  if (!stichwort && !text) return null;
  const wohnraum = (data.mietart ?? 'wohnraum') === 'wohnraum';
  const vorschrift = !wohnraum
    ? ''
    : data.kuendigungstyp === 'ausserordentlich_fristlos'
      ? ' (§ 569 Abs. 4 BGB)'
      : data.kuendigungstyp === 'ausserordentlich_mit_frist'
        ? ' (§ 573d Abs. 1, § 573 Abs. 3 BGB)'
        : ' (§ 573 Abs. 3 BGB)';
  if (!text) return `Grund der Kündigung: ${stichwort}`;
  return `Die Kündigung stützen wir auf folgende Gründe${vorschrift}${stichwort ? ` — ${stichwort}` : ''}:`;
}

/** Layout nach der Briefvorlage des Kunden wie die Mahnung (31.10.2026); bis dahin eigener Kopf mit Kontaktkasten. */
export function kuendigungSetzen(data: KuendigungPdfData, mittel: BriefMittel): Blob {
  const typ = data.kuendigungstyp || 'ordentlich';
  const anrede = anredeFuerSchreiben(data.anrede, data.mieter ?? [{ vorname: '', nachname: data.mieterNachname }]);
  const brief = beginneBrief(mittel.neuesPdf(), mittel.bilder, {
    anschrift: anrede.anschrift,
    name: data.mieterName,
    zeilen: data.anschriftZeilen?.length ? data.anschriftZeilen : [data.mieterAdresse, data.mieterPlzOrt],
    datum: data.datum,
    betreff: kuendigungBetreff({ ...data, kuendigungstyp: typ }),
    unterzeichner: data.unterzeichner,
  });
  brief.anrede(anrede.gruss);

  if (data.freitext?.trim()) {
    brief.freitext(data.freitext);
    // Auch mit eigenem Brieftext stehen die Gründe im Schreiben (§ 573 Abs. 3 BGB) — sie kommen aus ihrem eigenen Feld
    const einleitung = data.begruendung?.trim() ? kuendigungsgruendeEinleitung({ ...data, kuendigungstyp: typ }) : null;
    if (einleitung) {
      brief.absatz(einleitung);
      brief.freitext((data.begruendung as string).trim());
    }
  } else {
    const mietsache = anschriftDerMietsache(data.immobilieAdresse, data.einheitBezeichnung);
    // „hilfsweise zum nächstzulässigen Termin“ (30.11.2026, Abnahmeprüfung Befund 1.8): Ist der genannte Termin doch
    // zu früh, wirkt die Kündigung ausdrücklich zum nächsten zulässigen — ohne den Zusatz ist die Umdeutung umstritten.
    const art = typ === 'ausserordentlich_fristlos'
      ? 'außerordentlich fristlos'
      : typ === 'ausserordentlich_mit_frist'
        ? `außerordentlich zum ${data.kuendigungsdatum}, hilfsweise zum nächstzulässigen Termin`
        : `ordentlich zum ${data.kuendigungsdatum}, hilfsweise zum nächstzulässigen Termin`;
    brief.absatz(`hiermit kündigen wir das bestehende Mietverhältnis über die Wohnung${mietsache ? ` ${mietsache}` : ''}, begründet durch den Mietvertrag vom ${data.vertragStart}, ${art}.`);

    const einleitung = kuendigungsgruendeEinleitung({ ...data, kuendigungstyp: typ });
    if (einleitung) {
      brief.absatz(einleitung);
      if (data.begruendung?.trim()) brief.freitext(data.begruendung.trim());
    }

    if (typ === 'ausserordentlich_fristlos') {
      brief.absatz(`Wir fordern Sie auf, die Wohnung unverzüglich, spätestens jedoch bis zum ${data.auszugsdatum}, zu räumen und in ordnungsgemäßem Zustand zu übergeben.`);
    } else {
      brief.absatz(`Wir bitten Sie, die Wohnung bis zum ${data.auszugsdatum} geräumt und in ordnungsgemäßem Zustand zu übergeben. Bitte vereinbaren Sie rechtzeitig einen Übergabetermin mit uns.`);
      // Hinweis auf den Widerspruch (§ 568 Abs. 2 BGB) gehört zur Kündigung mit Frist; bei einer berechtigten fristlosen
      // Kündigung gibt es ihn nicht (§ 574 Abs. 1 S. 2 BGB). Bis zum 29.10.2026 stand er umgekehrt nur dort (Prüfung).
      brief.absatz('Der Kündigung können Sie gemäß §§ 574 bis 574b BGB schriftlich widersprechen und die Fortsetzung des Mietverhältnisses verlangen, wenn dessen Beendigung für Sie oder Ihre Familie eine nicht zu rechtfertigende Härte bedeuten würde. Der Widerspruch muss uns spätestens zwei Monate vor der Beendigung des Mietverhältnisses zugehen.');
    }

    brief.absatz('Die Abrechnung der Mietkaution erfolgt nach Beendigung des Mietverhältnisses und Prüfung des Wohnungszustandes gemäß den gesetzlichen Bestimmungen.');
    brief.absatz('Wir bitten Sie, am Tag der Übergabe alle Zählerstände (Strom, Gas, Wasser) abzulesen und uns mitzuteilen. Bitte kündigen Sie eigenständig Ihre Versorgungsverträge (Strom, Gas, Internet, etc.) zum Auszugsdatum.');
  }

  if (data.bemerkungen?.trim()) {
    brief.freitext(`Ergänzende Hinweise: ${data.bemerkungen.trim()}`);
  }

  brief.schluss({ satz: RUECKFRAGEN });
  return brief.fertig();
}

/**
 * Bestätigung einer Kündigung durch den Mieter. Text aus
 * `kuendigungsbestaetigung.ts`, Layout wie das Kündigungsschreiben.
 */
export function kuendigungsbestaetigungSetzen(data: KuendigungsbestaetigungPdfData, mittel: BriefMittel): Blob {
  const [jahr, monat, tag] = data.datum.slice(0, 10).split('-');
  const brief = beginneBrief(mittel.neuesPdf(), mittel.bilder, {
    // Jede Person mit ihrer Anrede auf einer eigenen Zeile
    name: data.mieter.map(anschriftZeile),
    zeilen: data.anschriftZeilen?.length ? data.anschriftZeilen : [data.strasse, data.plzOrt],
    datum: `${tag}.${monat}.${jahr}`,
    betreff: betreff('Bestätigung Ihrer Kündigung', data.immobilieAdresse),
    unterzeichner: data.unterzeichner,
  });
  brief.anrede(briefanrede(data.mieter));
  for (const absatz of bestaetigungsAbsaetze(data)) brief.absatz(absatz);
  brief.schluss({ satz: RUECKFRAGEN });
  return brief.fertig();
}
