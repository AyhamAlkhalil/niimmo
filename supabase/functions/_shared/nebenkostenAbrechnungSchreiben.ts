// Betriebskostenabrechnung als PDF (drei Seiten: Anschreiben, Gesamtaufstellung, Einzelabrechnung). Seit 11.12.2026 in
// _shared (vorher src/utils/nebenkostenAbrechnungPdfGenerator.ts): Der MCP-Server erstellt dieselbe Abrechnung für Claude.
// jsPDF und das Logo kommen als AbrechnungsMittel von außen. Ohne Bibliotheksimporte.
import { ANSPRECHPARTNER, anschriftEinzeilig, FIRMA, rechtlichesZeilen } from './firma.ts';
import type { PdfDokument } from './briefbogen.ts';
import {
  bezugsgroesseFuerSchluessel,
  berechneAnteil,
  istAlleinnutzung,
  kostenAnteilImZeitraum,
  positionenImZeitraum,
  rechnerischePersonen,
  type Nutzungsperiode,
  type VerteilerSchluessel,
} from './nebenkostenBerechnung.ts';
import { BETRKV_KATEGORIEN } from './nebenkostenKategorien.ts';
import { verbrauchFuer } from './nebenkostenVerbrauch.ts';
import { ausschlussText, type ForderbareNachzahlung } from './nebenkostenFrist.ts';
import {
  kategorieDerKostenart,
  mieterNamenText,
  type KostenpositionFuerAbrechnung,
  type MieterAbrechnung,
  type NebenkostenAbrechnung,
} from './nebenkostenAbrechnung.ts';

/** Was der Satz der Abrechnung über PdfDokument hinaus braucht: gefüllte Kopfzeilen und umbrochener Text */
export interface AbrechnungsPdf extends Omit<PdfDokument, 'text'> {
  setFillColor(r: number, g: number, b: number): unknown;
  rect(x: number, y: number, b: number, h: number, stil?: string): unknown;
  text(text: string | string[], x: number, y: number, optionen?: { align?: 'left' | 'center' | 'right' | 'justify'; maxWidth?: number }): unknown;
}

export interface AbrechnungsMittel {
  /** new jsPDF('p', 'mm', 'a4') */
  neuesPdf: () => AbrechnungsPdf;
  /** Logo als Data-URL (public/nilimmo-logo.png); null druckt ohne Logo */
  logo: string | null;
}

export interface NebenkostenKostenDetail {
  betrkvNummer?: string;
  kategorieName: string;
  gesamtKosten: number;
  verteilerschluessel: string;
  anteilProzent: number;
  anteilBetrag: number;
  einheitenGesamt?: number;
  ihreEinheiten?: number;
  nutzungsdauerProzent?: number;
}

export interface NebenkostenImmobilieKostenRow {
  betrkvNummer: string;
  name: string;
  verteilerschluessel: string;
  /** Kosten der Art nach Abzug der Gutschriften. */
  betragGesamt: number;
  einheitenLabel: string;
  /**
   * Darin verrechnete Gutschriften der Versorger (<= 0). Seit 28.10.2026: Eine
   * Erstattung mindert die Kosten ihrer Art; damit der Mieter das nachrechnen
   * kann, weist Seite 2 sie je Kostenart aus.
   */
  gutschriften?: number;
}

export interface NebenkostenAbrechnungPdfData {
  immobilieAdresse: string;

  // Seite 1 – Anschreiben
  /** Alle Vertragspartner, zusammengefasst. */
  empfaengerName: string;
  /** Zustelladresse: Nachsendeadresse nach Auszug, sonst Objektadresse. */
  empfaengerAdresse: string[];

  // Seite 2 – Gesamtaufstellung Immobilie
  gesamtFlaeche: number;
  anzahlWohneinheiten: number;
  /** null, wenn keine Personenzahl gepflegt ist — dann steht im Druck ein Strich. */
  gesamtPersonentage: number | null;
  /**
   * Darin enthaltene Personentage des Leerstands (fiktive Person je Tag, seit 30.11.2026). Ihr Anteil bleibt beim
   * Vermieter; Seite 2 und 3 weisen ihn aus, wie bei Fläche und Einheit die leere Einheit im Nenner steht.
   */
  leerstandPersonentage?: number | null;
  immobilieKosten: NebenkostenImmobilieKostenRow[];
  immobilieGesamtkosten: number;

  // Seite 3 – Einzelmieter
  einheitBezeichnung: string;
  qm: number;
  /** null, wenn am Mietvertrag keine Personenzahl hinterlegt ist. */
  anzahlPersonen: number | null;
  personentageEinheit: number | null;
  mieterName: string;
  abrechnungsjahr: number;
  abrechnungszeitraumVon: string;
  abrechnungszeitraumBis: string;
  nutzungVon: string;
  nutzungBis: string;
  kostenDetails: NebenkostenKostenDetail[];
  monatlicheVorauszahlung: number;
  anzahlMonate: number;
  /** Monate mit gleicher Vorauszahlung; mehrere nach einer Anpassung im Jahr (seit 30.10.2026) */
  vorauszahlungsAbschnitte?: { monate: number; monatsbetrag: number }[];
  vorauszahlungenGesamt: number;
  kostenAnteilGesamt: number;
  saldo: number;
  /**
   * Nachzahlung, die gefordert wird (seit 30.11.2026). Fehlt sie, der ganze Saldo. Nach Ablauf der Abrechnungsfrist
   * ohne rechtzeitige Mitteilung 0, nach einer rechtzeitigen höchstens der damals mitgeteilte Saldo (§ 556 Abs. 3 S. 3
   * BGB, utils/nebenkostenFrist.ts) — bis dahin verlangte das PDF die volle Nachzahlung auch nach Fristablauf.
   */
  nachzahlungGefordert?: number;
  /** Begründung, wenn weniger als der Saldo gefordert wird */
  nachzahlungHinweis?: string | null;
  abrechnungsDatum: string;
}

// ─── Konstanten ────────────────────────────────────────────────────────────────

const ORANGE: [number, number, number] = [213, 84, 38];
const DARK: [number, number, number] = [30, 30, 30];
const GRAY: [number, number, number] = [120, 120, 120];
const LIGHT: [number, number, number] = [245, 245, 245];

const SCHLUESSEL_LABEL: Record<string, string> = {
  qm: 'Wohnfläche',
  personen: 'Personentage',
  // Kein eigener Schlüssel, nur eine Beschriftung: Der einzige Mieter im Zeitraum hat keine Personenzahl und zählt
  // wie eine Person — seine Einheiten sind seine Nutzungstage (seit 30.11.2026; vorher pauschal 100 %).
  alleinnutzung: 'Alleinnutzung',
  gleich: 'Einheit',
  verbrauch: 'Verbrauch',
  individuell: 'Individuell',
};

/** Zahl oder Gedankenstrich — nie eine erfundene Null im Schriftstück. */
function zahlOderStrich(wert: number | null | undefined): string {
  return wert === null || wert === undefined ? '—' : `${wert}`;
}

/** „549 (davon 181 Leerstand)“ — der Leerstandsanteil im Personenschlüssel (seit 30.11.2026). */
export function personentageText(gesamt: number | null | undefined, leerstand: number | null | undefined): string {
  if (gesamt === null || gesamt === undefined) return '—';
  return leerstand && leerstand > 0 ? `${gesamt} (davon ${leerstand} Leerstand)` : `${gesamt}`;
}

/** Hinweis unter der Gesamtaufstellung, wenn Leerstand in den Personentagen steckt. */
export function leerstandHinweis(leerstand: number | null | undefined): string | null {
  return leerstand && leerstand > 0
    ? `Personentage: Leerstehende Einheiten zählen mit einer Person je Tag (${leerstand} Personentage). ` +
      'Der darauf entfallende Anteil wird nicht umgelegt, ihn trägt der Vermieter.'
    : null;
}

/**
 * Absatz im Anschreiben zur Nachzahlung. Seit 30.11.2026 mit Ausschlussfrist: Ist nichts oder weniger zu fordern,
 * nennt das Schreiben den Saldo laut Abrechnung, den geforderten Betrag und den Grund.
 */
export function nachzahlungAbsatz(saldo: number, gefordert: number | undefined, frist: string, hinweis?: string | null): string {
  const verlangt = gefordert === undefined ? saldo : Math.max(0, Math.min(gefordert, saldo));
  if (verlangt >= saldo - 0.005) {
    return `Wir bitten um Ausgleich des ausgewiesenen Nachzahlungsbetrags bis spätestens ${frist} auf das bekannte Mietkonto.`;
  }
  const grund = hinweis ? ` (${hinweis})` : '';
  if (verlangt <= 0.005) {
    return `Die Abrechnung weist eine Nachzahlung von ${formatEur(saldo)} aus. Diese machen wir nicht geltend${grund}.`;
  }
  return (
    `Die Abrechnung weist eine Nachzahlung von ${formatEur(saldo)} aus. Wir fordern davon nur ${formatEur(verlangt)}${grund} ` +
    `und bitten um Ausgleich bis spätestens ${frist} auf das bekannte Mietkonto.`
  );
}

function formatEur(v: number): string {
  if (v === 0) return '–';
  return v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}

/**
 * Zeilen, die auf Seite 2 die verrechneten Gutschriften je Kostenart belegen:
 * Kosten, Gutschrift, verbleibender Betrag. Leer, wenn es keine gibt.
 */
export function gutschriftZeilen(zeilen: readonly NebenkostenImmobilieKostenRow[]): string[] {
  return zeilen
    .filter(z => (z.gutschriften ?? 0) < -0.005)
    .map(z => {
      const gutschrift = z.gutschriften as number;
      const kosten = z.betragGesamt - gutschrift;
      const nummer = z.betrkvNummer && z.betrkvNummer !== '—' ? `${z.betrkvNummer} ` : '';
      return `${nummer}${z.name}: Kosten ${formatEur(kosten)}, Gutschrift ${formatEur(gutschrift)}, verbleiben ${formatEur(z.betragGesamt)}`;
    });
}

/**
 * Hinweis zum Rechenweg unter der Kostentabelle von Seite 3.
 *
 * Bis zum 28.10.2026 stand dort für jede Zeile „Preis/E × Ihre Einheiten ×
 * Zeitanteil“. Beim Schlüssel Personentage steckt der Zeitanteil aber schon in
 * den Einheiten (Personen × Tage), bei Alleinnutzung gibt es keine Einheiten —
 * dort ging die gedruckte Rechnung nicht auf. Multipliziert wird der Zeitanteil
 * nur bei Wohnfläche, Einheit und den ersatzweise nach Fläche gerechneten
 * Altschlüsseln (berechneAnteil in nebenkostenBerechnung.ts).
 */
export function rechenwegHinweis(details: readonly NebenkostenKostenDetail[]): string | null {
  // Seit 10.11.2026 auch Verbrauch: Er ist für den Nutzungszeitraum erfasst, der Zeitanteil steckt schon darin
  const ohneZeitfaktor = new Set(['personen', 'alleinnutzung', 'verbrauch']);
  const mitZeitanteil = details.filter(r => !ohneZeitfaktor.has(r.verteilerschluessel));
  const personentage = details.some(r => r.verteilerschluessel === 'personen');
  const alleinnutzung = details.some(r => r.verteilerschluessel === 'alleinnutzung');
  const verbrauch = details.some(r => r.verteilerschluessel === 'verbrauch');

  const zeitanteile = [...new Set(mitZeitanteil
    .map(r => r.nutzungsdauerProzent)
    .filter((w): w is number => typeof w === 'number' && Number.isFinite(w))
    .map(w => Math.round(w * 100) / 100))];

  const saetze: string[] = [];
  if (zeitanteile.length > 0) {
    const anteilText = zeitanteile.length === 1
      ? `${zeitanteile[0].toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`
      : 'je Kostenart verschieden';
    const fuer = personentage || alleinnutzung || verbrauch ? ' bei Wohnfläche und Einheit' : '';
    saetze.push(`Ihr Zeitanteil am Abrechnungszeitraum: ${anteilText}. Ihre Kosten${fuer} = Preis/E × Ihre Einheiten × Zeitanteil.`);
  }
  if (personentage) {
    saetze.push('Bei Personentagen ist der Zeitanteil schon in Ihren Einheiten enthalten: Ihre Kosten = Preis/E × Ihre Einheiten.');
  }
  if (alleinnutzung) {
    // Seit 30.11.2026 nach Nutzungstagen: Leerstand im Jahr trägt der Vermieter (vorher pauschal 100 %)
    saetze.push('Bei Alleinnutzung zählen Sie wie eine Person: Ihre Einheiten sind Ihre Nutzungstage, Leerstandstage trägt der Vermieter.');
  }
  if (verbrauch) {
    saetze.push('Beim Verbrauch gilt der in Ihrem Nutzungszeitraum erfasste Verbrauch: Ihre Kosten = Preis/E × Ihr Verbrauch.');
  }
  if (saetze.length === 0) return null;
  return `${saetze.join(' ')} Auf ganze Cent verteilt.`;
}

/**
 * Monatszahl der Vorauszahlungen: volle Monate ohne Nachkommastelle, angebrochene
 * mit zwei. Bis zum 28.10.2026 nur eine Stelle — „5,5 Mon. × 240,00 €“ bei
 * berechneten 5,48 Monaten passte nicht zum gedruckten Betrag.
 */
export function monateText(monate: number): string {
  return Number.isInteger(monate)
    ? `${monate}`
    : monate.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ─── PDF-Generator ──────────────────────────────────────────────────────────────

/**
 * Setzt die Abrechnung (drei Seiten). Seit 11.12.2026 hier statt in src/utils: Der MCP-Server setzt sie mit denselben
 * Bytes; jsPDF und das Logo kommen von außen (App: generateNebenkostenAbrechnungPdf, Server: mcp/briefmittel.ts).
 */
export function nebenkostenAbrechnungSetzen(data: NebenkostenAbrechnungPdfData, mittel: AbrechnungsMittel): Blob {
  const doc = mittel.neuesPdf();
  const logo = mittel.logo;
  const PW = 210;
  const ML = 15;
  const MR = 15;
  const CW = PW - ML - MR;

  seite1(doc, data, logo, PW, ML, MR, CW);

  doc.addPage();
  seite2(doc, data, PW, ML, MR, CW);

  doc.addPage();
  seite3(doc, data, logo, PW, ML, MR, CW);

  return doc.output('blob');
}

// ─── Seite 1: Anschreiben ────────────────────────────────────────────────────

function seite1(
  doc: AbrechnungsPdf,
  data: NebenkostenAbrechnungPdfData,
  logo: string | null,
  PW: number,
  ML: number,
  MR: number,
  CW: number
) {
  const FOOTER_Y = 272;

  if (logo) {
    doc.addImage(logo, 'PNG', PW / 2 - 22, 8, 44, 14);
  }

  doc.setFontSize(8);
  doc.setTextColor(...GRAY);
  doc.setFont('helvetica', 'normal');
  doc.text('— Gruppe —', PW / 2, 25, { align: 'center' });

  doc.setDrawColor(...ORANGE);
  doc.setLineWidth(0.6);
  doc.line(ML, 28, PW - MR, 28);

  let y = 36;

  // Absender-Zeile (klein, unterstrichen)
  doc.setFontSize(7);
  doc.setTextColor(...GRAY);
  doc.text(anschriftEinzeilig(), ML, y);
  doc.setDrawColor(...GRAY);
  doc.setLineWidth(0.2);
  doc.line(ML, y + 1, ML + 120, y + 1);

  y += 9;

  // Empfängerblock: Name aller Vertragspartner + Zustelladresse
  doc.setFontSize(10);
  doc.setTextColor(...DARK);
  doc.setFont('helvetica', 'bold');
  const nameZeilen = doc.splitTextToSize(data.empfaengerName, 100);
  doc.text(nameZeilen, ML, y);
  y += nameZeilen.length * 5;

  doc.setFont('helvetica', 'normal');
  data.empfaengerAdresse.forEach(zeile => {
    doc.text(zeile, ML, y);
    y += 5;
  });

  // Kontakt-Box rechts
  const kontaktX = 130;
  doc.setFontSize(7.5);
  doc.setTextColor(...GRAY);
  doc.text('Rückfragen richten Sie bitte an:', kontaktX, 37);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...DARK);
  doc.text(ANSPRECHPARTNER.name, kontaktX, 43);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...GRAY);
  doc.text(`Tel.  ${ANSPRECHPARTNER.telefon}`, kontaktX, 49);
  doc.text(`Fax  ${ANSPRECHPARTNER.fax}`, kontaktX, 54);
  doc.text(`${FIRMA.strasse}, ${FIRMA.plzOrt}`, kontaktX, 59);
  doc.text(ANSPRECHPARTNER.email, kontaktX, 64);

  y = Math.max(y, 72) + 3;

  doc.setFontSize(9.5);
  doc.setTextColor(...DARK);
  doc.setFont('helvetica', 'normal');
  doc.text(`${FIRMA.ort}, ${data.abrechnungsDatum}`, PW - MR, y, { align: 'right' });

  y += 12;

  // Betreff
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...DARK);
  doc.text(`MV ${data.immobilieAdresse} – ${data.einheitBezeichnung}`, ML, y, { maxWidth: CW });
  y += 6;
  doc.text(`Betriebskostenabrechnung ${data.abrechnungsjahr}`, ML, y);

  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('Sehr geehrte Damen und Herren,', ML, y);

  y += 8;

  const p1 = doc.splitTextToSize(
    `anliegend erhalten Sie die Betriebskostenabrechnung für das Kalenderjahr ${data.abrechnungsjahr}. ` +
    `Der Abrechnungszeitraum umfasst den Zeitraum vom ${data.abrechnungszeitraumVon} bis ${data.abrechnungszeitraumBis}. ` +
    `Ihr persönlicher Nutzungszeitraum lag vom ${data.nutzungVon} bis ${data.nutzungBis}.`,
    CW
  );
  doc.text(p1, ML, y);
  y += p1.length * 5.5 + 5;

  const isNachzahlung = data.saldo > 0.01;
  const isGuthaben = data.saldo < -0.01;
  const deadline = zahlungsfristAus(data.abrechnungsDatum);

  let p2Text =
    'Die Abrechnung wurde nach bestem Wissen und Gewissen sowie auf Grundlage der uns vorliegenden ' +
    'Unterlagen erstellt. ';
  if (isGuthaben) {
    p2Text += 'Das ausgewiesene Guthaben wird Ihnen umgehend überwiesen.';
  } else if (isNachzahlung) {
    p2Text += nachzahlungAbsatz(data.saldo, data.nachzahlungGefordert, deadline, data.nachzahlungHinweis);
  } else {
    p2Text += 'Vorauszahlungen und Kosten gleichen sich aus, es ergibt sich kein Saldo.';
  }

  const p2 = doc.splitTextToSize(p2Text, CW);
  doc.text(p2, ML, y);
  y += p2.length * 5.5 + 5;

  const p3 = doc.splitTextToSize(
    'Für Rückfragen zur Abrechnung oder zu den einzelnen Positionen stehen wir Ihnen ' +
    'selbstverständlich gerne zur Verfügung. Die zugrunde liegenden Belege können Sie nach ' +
    'Terminvereinbarung in unseren Geschäftsräumen einsehen.',
    CW
  );
  doc.text(p3, ML, y);
  y += p3.length * 5.5 + 12;

  doc.text('Mit freundlichem Gruß', ML, y);
  y += 18;

  doc.setDrawColor(180, 180, 180);
  doc.setLineWidth(0.3);
  doc.line(ML, y, ML + 55, y);
  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(ANSPRECHPARTNER.unterschrift, ML, y);
  y += 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...GRAY);
  doc.text(ANSPRECHPARTNER.funktion, ML, y);

  doc.setDrawColor(...ORANGE);
  doc.setLineWidth(0.6);
  doc.line(ML, FOOTER_Y - 4, PW - MR, FOOTER_Y - 4);

  doc.setFontSize(6.5);
  doc.setTextColor(...GRAY);
  doc.setFont('helvetica', 'normal');
  rechtlichesZeilen().forEach((line, i) => {
    doc.text(line, ML, FOOTER_Y + i * 4);
  });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...ORANGE);
  doc.text('IHK', PW - MR - 28, FOOTER_Y + 4);
  doc.text('Creditreform', PW - MR, FOOTER_Y + 4, { align: 'right' });
}

// ─── Seite 2: Gesamtaufstellung ───────────────────────────────────────────────

function seite2(
  doc: AbrechnungsPdf,
  data: NebenkostenAbrechnungPdfData,
  PW: number,
  ML: number,
  MR: number,
  CW: number
) {
  let y = 15;

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...DARK);
  doc.text(`Betriebskostenabrechnung ${data.abrechnungsjahr}`, ML, y);

  y += 6;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...GRAY);
  doc.text(`Liegenschaft    ${data.immobilieAdresse}`, ML, y);

  y += 10;

  const metaRows: [string, string][] = [
    ['Abrechnungszeitraum', `${data.abrechnungszeitraumVon}  –  ${data.abrechnungszeitraumBis}`],
    ['Gesamt-Fläche', `${data.gesamtFlaeche.toFixed(0)} m²`],
    ['Gesamtanzahl d. Wohneinheiten', `${data.anzahlWohneinheiten}`],
    ['Gesamt-Personentage', personentageText(data.gesamtPersonentage, data.leerstandPersonentage)],
  ];
  doc.setFontSize(8.5);
  metaRows.forEach(([label, value]) => {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...GRAY);
    doc.text(label, ML, y);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...DARK);
    doc.text(value, ML + 75, y);
    y += 5;
  });

  y += 8;

  const colX = [ML, ML + 100, ML + 134, ML + 158];
  const headerH = 7;
  doc.setFillColor(...ORANGE);
  doc.rect(ML, y - 5, CW, headerH, 'F');

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(255, 255, 255);
  doc.text('KOSTENART', colX[0] + 2, y);
  doc.text('Verteilerschlüssel', colX[1] + 2, y);
  doc.text('Betrag gesamt', colX[2] + 27, y, { align: 'right' });
  doc.text('Einheiten gesamt', colX[3] + 27, y, { align: 'right' });

  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);

  let shade = false;
  data.immobilieKosten.forEach(row => {
    if (shade) {
      doc.setFillColor(...LIGHT);
      doc.rect(ML, y - 4, CW, 6, 'F');
    }
    shade = !shade;

    doc.setTextColor(...DARK);
    doc.text(`${row.betrkvNummer}  ${row.name}`, colX[0] + 2, y, { maxWidth: 96 });

    doc.setTextColor(...GRAY);
    doc.text(SCHLUESSEL_LABEL[row.verteilerschluessel] || row.verteilerschluessel, colX[1] + 2, y);

    doc.setTextColor(...DARK);
    doc.setFont('helvetica', row.betragGesamt > 0 ? 'bold' : 'normal');
    doc.text(formatEur(row.betragGesamt), colX[2] + 27, y, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.text(row.einheitenLabel, colX[3] + 27, y, { align: 'right' });

    y += 6;
  });

  doc.setDrawColor(...ORANGE);
  doc.setLineWidth(0.5);
  doc.line(ML, y, PW - MR, y);
  y += 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...DARK);
  doc.text('Gesamtkosten', ML + 2, y);
  doc.text(formatEur(data.immobilieGesamtkosten), colX[2] + 27, y, { align: 'right' });

  y += 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...GRAY);
  const hinweis = doc.splitTextToSize(
    'Jahresübergreifende Rechnungen (z. B. Heizperioden) sind zeitanteilig mit dem auf diesen ' +
    'Abrechnungszeitraum entfallenden Anteil berücksichtigt.',
    CW
  );
  doc.text(hinweis, ML, y);
  y += hinweis.length * 3.5 + 2;

  // Leerstand im Personenschlüssel (30.11.2026): Sein Anteil steckt im Nenner und bleibt beim Vermieter
  const leerstand = leerstandHinweis(data.leerstandPersonentage);
  if (leerstand) {
    const zeilen = doc.splitTextToSize(leerstand, CW);
    doc.text(zeilen, ML, y);
    y += zeilen.length * 3.5 + 2;
  }

  // Gutschriften der Versorger je Kostenart (28.10.2026): „Betrag gesamt“ steht
  // netto, hier lässt sich nachrechnen, was abgezogen wurde.
  const gutschriften = gutschriftZeilen(data.immobilieKosten);
  if (gutschriften.length > 0) {
    const zeilen = doc.splitTextToSize(
      ['Verrechnete Gutschriften der Versorger:', ...gutschriften].join('\n'),
      CW
    );
    if (y + zeilen.length * 3.5 > 285) {
      doc.addPage();
      y = 20;
    }
    doc.text(zeilen, ML, y);
  }
}

// ─── Seite 3: Einzelmieter ───────────────────────────────────────────────────

function seite3(
  doc: AbrechnungsPdf,
  data: NebenkostenAbrechnungPdfData,
  logo: string | null,
  PW: number,
  ML: number,
  MR: number,
  CW: number
) {
  let y = 15;

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...DARK);
  doc.text(`Betriebskostenabrechnung ${data.abrechnungsjahr}`, ML, y);

  if (logo) {
    doc.addImage(logo, 'PNG', PW - MR - 34, y - 10, 34, 11);
  }

  y += 6;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...GRAY);
  doc.text(`Liegenschaft    ${data.immobilieAdresse}`, ML, y);

  y += 8;

  const metaL: [string, string][] = [
    ['Wohneinheit', data.einheitBezeichnung],
    ['Nutzer', data.mieterName],
    ['Nutzerzahl', data.anzahlPersonen === null ? '—' : `${data.anzahlPersonen} Person(en)`],
    ['Personentage', zahlOderStrich(data.personentageEinheit)],
    ['Wohnfläche', `${data.qm.toFixed(0)} m²`],
    ['Nutzungszeitraum', `${data.nutzungVon}  –  ${data.nutzungBis}`],
  ];
  const metaR: [string, string][] = [
    ['Abrechnungszeitraum', `${data.abrechnungszeitraumVon}  –  ${data.abrechnungszeitraumBis}`],
    ['Gesamt-Fläche', `${data.gesamtFlaeche.toFixed(0)} m²`],
    ['Gesamtanzahl WE', `${data.anzahlWohneinheiten}`],
    ['Gesamt-Personentage', personentageText(data.gesamtPersonentage, data.leerstandPersonentage)],
  ];

  const metaStartY = y;
  const halfCW = CW / 2;

  doc.setFontSize(8);
  metaL.forEach(([label, value]) => {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...GRAY);
    doc.text(label, ML, y);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...DARK);
    doc.text(value, ML + 30, y, { maxWidth: halfCW - 32 });
    y += 4.5;
  });

  let yr = metaStartY;
  metaR.forEach(([label, value]) => {
    const x = ML + halfCW + 5;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...GRAY);
    doc.text(label, x, yr);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...DARK);
    doc.text(value, x + 37, yr);
    yr += 4.5;
  });

  y = Math.max(y, yr) + 6;

  // Kostentabelle: Kostenart | Verteil. | Betrag | Einh.ges. | Preis/E | Ihre Einh. | Kosten
  const cW = [58, 19, 22, 19, 17, 14, 21];
  const cx: number[] = [];
  let acc = ML;
  cW.forEach(w => { cx.push(acc); acc += w; });

  const headerH = 7;
  doc.setFillColor(...ORANGE);
  doc.rect(ML, y - 5, CW, headerH, 'F');

  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(255, 255, 255);
  doc.text('KOSTENART', cx[0] + 1, y);
  doc.text('Verteil.', cx[1] + 1, y);
  doc.text('Betrag ges.', cx[2] + cW[2], y, { align: 'right' });
  doc.text('Einh. ges.', cx[3] + cW[3], y, { align: 'right' });
  doc.text('Preis/E.', cx[4] + cW[4], y, { align: 'right' });
  doc.text('Ihre Einh.', cx[5] + cW[5], y, { align: 'right' });
  doc.text('Ihre Kosten', cx[6] + cW[6], y, { align: 'right' });

  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);

  let shade = false;
  data.kostenDetails.forEach(row => {
    if (shade) {
      doc.setFillColor(...LIGHT);
      doc.rect(ML, y - 4, CW, 5.5, 'F');
    }
    shade = !shade;

    const einh = row.einheitenGesamt ?? 0;
    const ihreE = row.ihreEinheiten ?? 0;
    const preisProE = einh > 0 ? row.gesamtKosten / einh : 0;
    const einheitSuffix = row.verteilerschluessel === 'qm' ? ' m²' : '';

    doc.setTextColor(...DARK);
    const nameText = row.betrkvNummer
      ? `${row.betrkvNummer}  ${row.kategorieName}`
      : row.kategorieName;
    doc.text(nameText, cx[0] + 1, y, { maxWidth: cW[0] - 2 });

    doc.setTextColor(...GRAY);
    doc.text(
      SCHLUESSEL_LABEL[row.verteilerschluessel] || row.verteilerschluessel,
      cx[1] + 1, y, { maxWidth: cW[1] - 1 }
    );

    doc.setTextColor(...DARK);
    doc.text(row.gesamtKosten > 0 ? formatEur(row.gesamtKosten) : '–', cx[2] + cW[2], y, { align: 'right' });
    // Genauer als bisher (m² ganzzahlig, Preis/E auf 2 Stellen): Aus den gedruckten Faktoren
    // ließ sich der Betrag nicht nachrechnen (27.10.2026; 1,99 × 114 m² gedruckt, 191,26 € berechnet)
    const zahl = (w: number, max: number) => w.toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: max });
    // Verbrauch mit drei Stellen wie auf Seite 2, sonst geht Preis/E × Ihr Verbrauch nicht auf (10.11.2026)
    const stellen = row.verteilerschluessel === 'verbrauch' ? 3 : 2;
    doc.text(einh > 0 ? `${zahl(einh, stellen)}${einheitSuffix}` : '–', cx[3] + cW[3], y, { align: 'right' });
    doc.text(
      // Unter 1 € je Einheit (Personentage) sechs Stellen: mit vier ergab 0,1945 × 5.475 nicht die gedruckten
      // 1.065,00 € (Prüfung 29.10.2026, Celle 2025)
      preisProE > 0
        ? preisProE.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: preisProE < 1 ? 6 : 4 })
        : '–',
      cx[4] + cW[4], y, { align: 'right' }
    );
    doc.text(ihreE > 0 ? `${zahl(ihreE, stellen)}${einheitSuffix}` : '–', cx[5] + cW[5], y, { align: 'right' });
    doc.setFont('helvetica', 'bold');
    doc.text(row.anteilBetrag > 0.01 ? formatEur(row.anteilBetrag) : '–', cx[6] + cW[6], y, { align: 'right' });
    doc.setFont('helvetica', 'normal');

    y += 5.5;
  });

  doc.setDrawColor(...ORANGE);
  doc.setLineWidth(0.5);
  doc.line(ML, y, PW - MR, y);
  y += 5;

  // Summe der Kosten
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...GRAY);
  doc.text('IHRE KOSTEN GESAMT', ML + 2, y);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...DARK);
  doc.text(formatEur(data.kostenAnteilGesamt), cx[6] + cW[6], y, { align: 'right' });

  y += 6;

  // Zeitanteil drucken. Bis zum 27.10.2026 wurde er berechnet, aber nie ausgewiesen; bei
  // unterjähriger Nutzung passten die Zeilen scheinbar nicht. Seit 28.10.2026 nur dort, wo er
  // wirklich multipliziert wird (siehe rechenwegHinweis).
  const rechenweg = rechenwegHinweis(data.kostenDetails);
  if (rechenweg) {
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...GRAY);
    const zeilen = doc.splitTextToSize(rechenweg, CW - 4);
    doc.text(zeilen, ML + 2, y);
    y += Math.max(6, zeilen.length * 3.5 + 2.5);
  }

  // Vorauszahlung
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...GRAY);
  doc.text('VORAUSZAHLUNGEN LAUT MIETVERTRAG', ML + 2, y);
  // Deutsche Schreibweise: Komma als Dezimaltrennzeichen, und volle Monate ohne
  // Nachkommastelle. Vorher stand dort "12.0 Mon. x 240.00 EUR".
  // Nach einer Anpassung im Jahr je Abschnitt eine Zeile („8 Mon. × 240,00 €“, darunter „4 Mon. × 260,00 €“),
  // damit der Betrag nachrechenbar bleibt (30.10.2026)
  const abschnitte = data.vorauszahlungsAbschnitte && data.vorauszahlungsAbschnitte.length > 0
    ? data.vorauszahlungsAbschnitte
    : [{ monate: data.anzahlMonate, monatsbetrag: data.monatlicheVorauszahlung }];
  abschnitte.forEach((a, i) => {
    doc.text(
      `${i > 0 ? '+ ' : ''}${monateText(a.monate)} Mon. × ${formatEur(a.monatsbetrag)}`,
      cx[5] + cW[5], y + i * 4.5, { align: 'right' }
    );
  });
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...DARK);
  doc.text(`– ${formatEur(data.vorauszahlungenGesamt)}`, cx[6] + cW[6], y, { align: 'right' });

  y += 6 + (abschnitte.length - 1) * 4.5;

  doc.setLineWidth(0.4);
  doc.setDrawColor(...DARK);
  doc.line(ML, y, PW - MR, y);
  doc.line(ML, y + 1.5, PW - MR, y + 1.5);
  y += 7;

  // Saldo
  const isNachzahlung = data.saldo > 0.01;
  const isGuthaben = data.saldo < -0.01;
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  if (isNachzahlung) doc.setTextColor(180, 30, 30);
  else if (isGuthaben) doc.setTextColor(20, 130, 60);
  else doc.setTextColor(...DARK);

  const saldoLabel = isNachzahlung ? 'Nachzahlung' : isGuthaben ? 'Guthaben' : 'Ausgeglichen';
  doc.text(saldoLabel, ML + 2, y);
  doc.text(
    Math.abs(data.saldo) < 0.01
      ? '0,00 €'
      : `${isNachzahlung ? '+' : ''}${formatEur(Math.abs(data.saldo))}`,
    cx[6] + cW[6], y, { align: 'right' }
  );

  // Nach Ablauf der Abrechnungsfrist wird weniger oder nichts gefordert (30.11.2026): ausdrücklich darunter
  const gefordert = data.nachzahlungGefordert;
  if (isNachzahlung && gefordert !== undefined && gefordert < data.saldo - 0.005) {
    y += 6;
    doc.setFontSize(9);
    doc.setTextColor(...DARK);
    doc.text('Davon gefordert', ML + 2, y);
    doc.text(formatEur(Math.max(0, gefordert)) === '–' ? '0,00 €' : formatEur(Math.max(0, gefordert)), cx[6] + cW[6], y, { align: 'right' });
    if (data.nachzahlungHinweis) {
      y += 4.5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(...GRAY);
      const zeilen = doc.splitTextToSize(data.nachzahlungHinweis, CW - 4);
      doc.text(zeilen, ML + 2, y);
      y += (zeilen.length - 1) * 3.5;
    }
  }

  y += 10;

  // Fußnote
  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...GRAY);
  const mitGutschrift = gutschriftZeilen(data.immobilieKosten).length > 0;
  const fn = doc.splitTextToSize(
    'Umlage nach § 2 Betriebskostenverordnung. Der Verteilerschlüssel ist je Kostenart in der ' +
    'Spalte „Verteil." ausgewiesen; bei unterjährigem Nutzungswechsel erfolgt die Umlage ' +
    'zeitanteilig. ' +
    (mitGutschrift
      ? 'Gutschriften der Versorger sind in „Betrag ges." bereits abgezogen; die Gesamtaufstellung ' +
        'weist sie je Kostenart aus. '
      : '') +
    'Gemäß § 556 BGB haben Sie das Recht, die Belege einzusehen. Einwendungen sind ' +
    'innerhalb von 12 Monaten nach Zugang dieser Abrechnung geltend zu machen (§ 556 Abs. 3 BGB).',
    CW
  );
  doc.text(fn, ML, y);
}

/**
 * Zahlungsfrist der Nachzahlung: Briefdatum (TT.MM.JJJJ) plus 30 Tage, wie Mail und BKA-Forderung.
 * Bis zum 27.10.2026 stand fest „30. März des Folgejahres“ — eine heute erstellte Abrechnung 2025
 * verlangte Zahlung bis zu einem schon verstrichenen Tag, die Mail nannte 30 Tage.
 */
export function zahlungsfristAus(briefdatum: string): string {
  const [t, m, j] = (briefdatum || '').split('.').map(Number);
  const basis = t && m && j ? new Date(j, m - 1, t) : new Date();
  const frist = new Date(basis.getFullYear(), basis.getMonth(), basis.getDate() + 30);
  return frist.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
}

// ─── Daten des Schreibens und Anteile je Kostenposition ─────────────────────────
// Bis 11.12.2026 in NebenkostenStep3Abrechnung.tsx (buildPdfData, saveKostenpositionAnteile); seitdem hier, damit der
// MCP-Server dieselbe Abrechnung setzt und dieselben Anteile fortschreibt.

/** TT.MM.JJJJ eines Kalendertags (lokale Felder, wie date-fns format(d, "dd.MM.yyyy")) */
export function tagText(d: Date): string {
  const z = (n: number) => String(n).padStart(2, '0');
  return `${z(d.getDate())}.${z(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** JJJJ-MM-TT eines Kalendertags (lokale Felder, wie format(d, "yyyy-MM-dd")) */
function isoTag(d: Date): string {
  const z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

function personentageDerPeriode(r: NebenkostenAbrechnung, periode: Nutzungsperiode): number | null {
  const tage = rechnerischePersonen(periode, r.bezugsgroessen.belegtePerioden) * periode.tage;
  return tage > 0 ? tage : null;
}

/**
 * Daten des Schreibens für eine Nutzungsperiode. `forderbar` ist, was das Schreiben als Nachzahlung fordern darf
 * (forderbareNachzahlung, Ausschlussfrist § 556 Abs. 3 S. 3 BGB); `briefdatum` TT.MM.JJJJ.
 */
export function abrechnungPdfDaten(
  r: NebenkostenAbrechnung,
  abrechnung: MieterAbrechnung,
  o: { objektAdresse: string; forderbar: ForderbareNachzahlung; briefdatum: string },
): NebenkostenAbrechnungPdfData {
  const { bezugsgroessen, kostenProKategorie, verbrauchJeKategorie } = r;
  function einheitenLabelFuer(schluessel: VerteilerSchluessel, kategorieId: string): string {
    const gesamt = bezugsgroesseFuerSchluessel(
      schluessel,
      abrechnung.periode,
      bezugsgroessen,
      // Nur die Summe zählt hier, nicht der Wert einer Periode
      { eigen: null, gesamt: verbrauchJeKategorie.get(kategorieId)?.gesamt ?? 0 },
    ).gesamt;
    // Ohne Bezugsgröße wird nichts behauptet: bei einer einzigen belegten
    // Periode gibt es keine Personentage, der Anteil ist trotzdem eindeutig.
    if (gesamt <= 0) return '—';
    // Verbrauch mit Nachkommastellen (m³), sonst ginge der gedruckte Preis/E nicht auf
    if (schluessel === 'verbrauch') return gesamt.toLocaleString('de-DE', { maximumFractionDigits: 3 });
    return schluessel === 'qm' ? `${gesamt.toFixed(0)} m²` : `${gesamt.toFixed(0)}`;
  }

  // Seite 2 zeigt alle 17 BetrKV-Positionen, auch die ohne Kosten.
  const immobilieKosten: NebenkostenImmobilieKostenRow[] = BETRKV_KATEGORIEN.map((kat) => {
    const entry = kostenProKategorie.get(kat.id);
    const schluessel = (entry?.schluessel ?? kat.schluessel) as VerteilerSchluessel;
    return {
      betrkvNummer: kat.betrkvNummer ?? '',
      name: kat.pdfName ?? kat.name,
      // Nur wo tatsaechlich Kosten gebucht sind; eine leere Zeile mit "—" soll
      // nicht behaupten, jemand nutze etwas allein.
      verteilerschluessel:
        entry && istAlleinnutzung(schluessel, abrechnung.periode, bezugsgroessen)
          ? 'alleinnutzung'
          : schluessel,
      betragGesamt: entry?.total ?? 0,
      einheitenLabel: einheitenLabelFuer(schluessel, kat.id),
      gutschriften: entry?.gutschriften ?? 0,
    };
  });

  // Kostenarten ohne BetrKV-Zuordnung (im Bestand frei benannt) anhängen —
  // sonst fehlen sie in der Auflistung, zählen aber in die Gesamtsumme und
  // die Seite ginge rechnerisch nicht auf.
  const betrkvIds = new Set(BETRKV_KATEGORIEN.map((k) => k.id));
  kostenProKategorie.forEach((entry) => {
    if (betrkvIds.has(entry.kategorieId)) return;
    immobilieKosten.push({
      betrkvNummer: '—',
      name: entry.name,
      verteilerschluessel: istAlleinnutzung(entry.schluessel, abrechnung.periode, bezugsgroessen)
        ? 'alleinnutzung'
        : entry.schluessel,
      betragGesamt: entry.total,
      einheitenLabel: einheitenLabelFuer(entry.schluessel, entry.kategorieId),
      gutschriften: entry.gutschriften,
    });
  });

  return {
    immobilieAdresse: o.objektAdresse,
    empfaengerName: mieterNamenText(abrechnung.mieterNamen),
    empfaengerAdresse: abrechnung.empfaengerAdresse,
    gesamtFlaeche: bezugsgroessen.qm,
    anzahlWohneinheiten: bezugsgroessen.einheiten,
    // null statt 0: eine nicht gepflegte Personenzahl darf im Schriftstück nicht
    // wie "null Personen" aussehen. Seit 30.11.2026 nur, wenn eine Kostenart nach Personen verteilt wird: Der
    // Leerstand zählt dort mit einer Person je Tag und ist als Vermieteranteil ausgewiesen.
    gesamtPersonentage:
      r.personenSchluesselAktiv && bezugsgroessen.personentage > 0 ? Math.round(bezugsgroessen.personentage) : null,
    leerstandPersonentage:
      r.personenSchluesselAktiv && bezugsgroessen.leerstandPersonentage > 0
        ? Math.round(bezugsgroessen.leerstandPersonentage)
        : null,
    immobilieKosten,
    immobilieGesamtkosten: r.gesamtkostenUmlagefaehig,
    einheitBezeichnung: abrechnung.einheitName,
    qm: abrechnung.periode.qm,
    anzahlPersonen: abrechnung.periode.personen > 0 ? abrechnung.periode.personen : null,
    // Wie in der Kostentabelle gerechnet: der einzige Vertrag ohne Personenzahl zählt wie eine Person
    personentageEinheit: personentageDerPeriode(r, abrechnung.periode),
    mieterName: mieterNamenText(abrechnung.mieterNamen),
    abrechnungsjahr: r.jahr,
    abrechnungszeitraumVon: tagText(r.von),
    abrechnungszeitraumBis: tagText(r.bis),
    nutzungVon: tagText(abrechnung.periode.von),
    nutzungBis: tagText(abrechnung.periode.bis),
    kostenDetails: abrechnung.kostenDetails,
    monatlicheVorauszahlung: abrechnung.monatlicheVorauszahlung,
    anzahlMonate: abrechnung.anzahlMonate,
    vorauszahlungsAbschnitte: abrechnung.vorauszahlungsAbschnitte,
    vorauszahlungenGesamt: abrechnung.vorauszahlungenGesamt,
    kostenAnteilGesamt: abrechnung.kostenAnteilGesamt,
    saldo: abrechnung.saldo,
    // Nach Fristablauf nur, was noch gefordert werden darf (§ 556 Abs. 3 S. 3 BGB, 30.11.2026)
    nachzahlungGefordert: abrechnung.saldo > 0.01 ? o.forderbar.betrag : undefined,
    nachzahlungHinweis: ausschlussText(r.jahr, o.forderbar),
    abrechnungsDatum: o.briefdatum,
  };
}

/** Dateiname des Anhangs wie beim Download in Schritt 3 */
export function abrechnungDateiname(jahr: number, mieterNamen: readonly string[]): string {
  return `Betriebskostenabrechnung_${jahr}_${mieterNamenText(mieterNamen).replace(/\s+/g, '_')}.pdf`;
}

/** Eine Zeile für die RPC replace_kostenposition_anteile */
export interface KostenpositionAnteil {
  kostenposition_id: string;
  einheit_id: string;
  anteil_prozent: number;
  anteil_betrag: number;
  verteilerschluessel_art: VerteilerSchluessel;
  bezugsgroesse_einheit: number;
  bezugsgroesse_gesamt: number;
  zeitraum_von: string;
  zeitraum_bis: string;
  zeitanteil_faktor: number;
}

/**
 * Anteile je Kostenposition und Einheit für replace_kostenposition_anteile (Schritt 3 schreibt sie nach jedem PDF und
 * jeder Mail fort). `positionen`: alle Kostenpositionen des Objekts; eingerechnet werden die umlagefähigen im Jahr.
 * null, wenn nichts zu schreiben ist (wie der frühe Ausstieg im Dialog).
 */
export function kostenpositionAnteile(
  r: NebenkostenAbrechnung,
  positionen: readonly KostenpositionFuerAbrechnung[],
): { kostenpositionIds: string[]; anteile: KostenpositionAnteil[] } | null {
  const kostenpositionen = positionenImZeitraum([...positionen], r.von, r.bis).filter((kp) => kp.ist_umlagefaehig);
  if (kostenpositionen.length === 0 || r.abrechnungen.length === 0) return null;

  const kpIds = kostenpositionen.map((kp) => kp.id as string);
  const anteile: KostenpositionAnteil[] = [];

  for (const kp of kostenpositionen) {
    const art = kp.nebenkostenart;
    // Anteile nur für Positionen, deren Kostenart tatsächlich umgelegt wird — auch
    // für Gutschriften darin, sonst ergäben die Anteile nicht die abgerechnete Summe
    // (28.10.2026). Positionen ohne Kostenart oder in einer Art mit negativer Summe
    // werden nicht umgelegt und bekommen keine Anteile.
    if (!art) continue;
    const { kategorieId } = kategorieDerKostenart(art);
    const kategorie = r.kostenProKategorie.get(kategorieId);
    if (!kategorie) continue;
    // Der Schlüssel der Kostenart, nach dem oben abgerechnet wird — nicht der der einzelnen Art: Hängen zwei Arten
    // mit verschiedenen Schlüsseln an derselben Kostenart, protokollierte das hier bisher einen anderen Schlüssel
    // als den abgerechneten, und beim Verbrauch fehlten die Anteile ganz (Review 10.11.2026)
    const schluessel = kategorie.schluessel;

    const betragImZeitraum = kostenAnteilImZeitraum(kp, r.von, r.bis);
    if (betragImZeitraum === 0) continue;

    for (const [periodenIndex, abr] of r.abrechnungen.entries()) {
      const verbrauch = verbrauchFuer(r.verbrauchJeKategorie.get(kategorieId), periodenIndex);
      const anteil = berechneAnteil(abr.periode, schluessel, r.bezugsgroessen, verbrauch);
      if (anteil <= 0) continue;

      const bezug = bezugsgroesseFuerSchluessel(schluessel, abr.periode, r.bezugsgroessen, verbrauch);

      anteile.push({
        kostenposition_id: kp.id as string,
        einheit_id: abr.periode.einheitId,
        anteil_prozent: anteil * 100,
        anteil_betrag: betragImZeitraum * anteil,
        verteilerschluessel_art: schluessel,
        bezugsgroesse_einheit: bezug.anteilig,
        bezugsgroesse_gesamt: bezug.gesamt,
        zeitraum_von: isoTag(abr.periode.von),
        zeitraum_bis: isoTag(abr.periode.bis),
        zeitanteil_faktor: r.bezugsgroessen.gesamtTage > 0 ? abr.periode.tage / r.bezugsgroessen.gesamtTage : 0,
      });
    }
  }
  return { kostenpositionIds: kpIds, anteile };
}
