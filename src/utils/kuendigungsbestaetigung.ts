/**
 * Fachlogik der Kündigungsbestätigung.
 *
 * Kündigt der Mieter, wird sein Schreiben im Kündigungsdialog hochgeladen.
 * Bis zum 16.09.2026 endete der Vorgang dort — die Bestätigung an den Mieter
 * entstand außerhalb der Anwendung. Dieses Modul liefert Anrede und Brieftext,
 * `kuendigungPdfGenerator.ts` setzt sie ins Hauslayout.
 *
 * Personenbezogene Angaben kommen nicht aus der Datenbank: `mieter.anrede` und
 * die Postanschrift sind am 16.09.2026 bei allen 140 Mietern leer. Die Anrede
 * wird deshalb im Dialog je Mieter gewählt.
 */
import { formatDatum } from './pdf/briefLayout';

export type Anrede = 'Herr' | 'Frau' | 'ohne';

export interface BestaetigungMieter {
  vorname: string;
  nachname: string;
  anrede: Anrede;
}

export interface BestaetigungsDaten {
  mieter: BestaetigungMieter[];
  strasse: string;
  plzOrt: string;
  einheitBezeichnung: string;
  immobilieAdresse: string;
  vertragsart: string | null;
  einheitentyp: string | null;
  /** ISO-Datum */
  vertragStart: string | null;
  /** ISO-Datum, Ergebnis von getVertragsende() */
  vertragsende: string;
  /** Datum auf dem Kündigungsschreiben des Mieters, ISO */
  schreibenVom: string | null;
  /** Zugang der Kündigung, ISO */
  eingangAm: string | null;
  /** Datum des Bestätigungsschreibens, ISO */
  datum: string;
  hatKaution: boolean;
  neueAnschriftBekannt: boolean;
  /** Ersetzt den Standardtext vollständig; Absätze durch Leerzeilen getrennt. */
  freitext?: string;
  bemerkungen?: string;
  /**
   * Der Nutzer hat ausdrücklich bestätigt, dass wir mit einem Ende vor Ablauf der gesetzlichen Frist einverstanden
   * sind (Abnahmeprüfung 30.11.2026, Befund 1.2). Dann nennt der Brief das als Einverständnis mit der vorzeitigen
   * Beendigung statt „endet damit“; ohne diese Bestätigung sperrt der Dialog ein zu frühes Ende.
   */
  einvernehmlich?: boolean;
  /** Frühestes gesetzliches Ende (kuendigungsfristen.ts), nur zusammen mit `einvernehmlich` im Brief */
  fruehestesEnde?: string | null;
}

/** Aus `mieter.anrede` übernehmen, was eindeutig ist — alles andere wählt der Nutzer. */
export function anredeAusDatenbank(wert: string | null | undefined): Anrede {
  const w = (wert ?? '').trim().toLowerCase();
  if (w === 'herr') return 'Herr';
  if (w === 'frau') return 'Frau';
  return 'ohne';
}

function vollerName(m: BestaetigungMieter): string {
  return `${m.vorname} ${m.nachname}`.replace(/\s+/g, ' ').trim();
}

/** Anschriftenzeile nach DIN 5008: „Herrn" steht im Akkusativ. */
export function anschriftZeile(m: BestaetigungMieter): string {
  const name = vollerName(m);
  if (m.anrede === 'Herr') return `Herrn ${name}`;
  if (m.anrede === 'Frau') return `Frau ${name}`;
  return name;
}

/**
 * Briefanrede mit Komma. Die frühere Form „Sehr geehrte/r Herr Muster" steht
 * noch im Kündigungsschreiben; hier wird je Person korrekt gebeugt. Fehlt bei
 * einer Person die Anrede, wird für alle neutral gegrüßt, statt zu raten.
 */
export function briefanrede(mieter: BestaetigungMieter[]): string {
  const personen = mieter.filter(m => vollerName(m));
  if (personen.length === 0) return 'Sehr geehrte Damen und Herren,';

  if (personen.every(m => m.anrede !== 'ohne')) {
    const teile = personen.map(m =>
      m.anrede === 'Frau'
        ? `sehr geehrte Frau ${m.nachname.trim() || vollerName(m)}`
        : `sehr geehrter Herr ${m.nachname.trim() || vollerName(m)}`
    );
    const text = teile.join(', ');
    return `${text.charAt(0).toUpperCase()}${text.slice(1)},`;
  }

  const namen = personen.map(vollerName);
  const liste = namen.length === 1
    ? namen[0]
    : `${namen.slice(0, -1).join(', ')} und ${namen[namen.length - 1]}`;
  return `Guten Tag ${liste},`;
}

interface Mietobjekt {
  /** „über die Wohnung" */
  akkusativ: string;
  /** „Rückgabe der Wohnung" */
  genitiv: string;
  /** Zählerstände und Versorgerverträge gibt es nur bei Räumen. */
  mitVersorgung: boolean;
}

const WOHNUNG: Mietobjekt = { akkusativ: 'die Wohnung', genitiv: 'der Wohnung', mitVersorgung: true };
const GEWERBE: Mietobjekt = { akkusativ: 'die Gewerbeeinheit', genitiv: 'der Gewerbeeinheit', mitVersorgung: true };
const STELLPLATZ: Mietobjekt = { akkusativ: 'den Stellplatz', genitiv: 'des Stellplatzes', mitVersorgung: false };
const SONSTIGES: Mietobjekt = { akkusativ: 'das Mietobjekt', genitiv: 'des Mietobjekts', mitVersorgung: false };

const NACH_EINHEITENTYP: Record<string, Mietobjekt> = {
  'Wohnung': WOHNUNG,
  'Haus (Doppelhaushälfte, Reihenhaus)': { akkusativ: 'das Haus', genitiv: 'des Hauses', mitVersorgung: true },
  'Gewerbe': GEWERBE,
  'Büro': GEWERBE,
  'Lager': { akkusativ: 'die Lagerfläche', genitiv: 'der Lagerfläche', mitVersorgung: false },
  'Stellplatz': STELLPLATZ,
  'Garage': { akkusativ: 'die Garage', genitiv: 'der Garage', mitVersorgung: false },
  'Sonstiges': SONSTIGES,
};

/**
 * Der Kündigungsgenerator schreibt immer „Wohnung" — auch für Gewerbe und
 * Stellplätze (docs/offene-punkte.md D3). `mietvertrag.vertragsart` hilft
 * dabei kaum: Am 16.09.2026 steht sie bei allen 138 Verträgen auf `wohnraum`,
 * auch bei 18 Gewerbeeinheiten, 12 Garagen und 10 Stellplätzen — das ist der
 * Spaltenvorgabewert. Maßgeblich ist deshalb der Einheitentyp; die Vertragsart
 * zählt nur, wenn sie bewusst anders gesetzt wurde.
 */
export function mietobjekt(
  vertragsart: string | null | undefined,
  einheitentyp?: string | null
): Mietobjekt {
  if (vertragsart === 'gewerbe') return GEWERBE;
  if (vertragsart === 'stellplatz') return STELLPLATZ;
  if (vertragsart === 'sonstiges') return SONSTIGES;
  return (einheitentyp && NACH_EINHEITENTYP[einheitentyp]) || WOHNUNG;
}

/** Absätze des Brieftextes zwischen Anrede und Schlussformel. */
export function bestaetigungsAbsaetze(d: BestaetigungsDaten): string[] {
  const absaetze: string[] = [];

  if (d.freitext?.trim()) {
    absaetze.push(
      ...d.freitext
        .split(/\n\s*\n/)
        .map(a => a.replace(/\s*\n\s*/g, ' ').trim())
        .filter(Boolean)
    );
  } else {
    const objekt = mietobjekt(d.vertragsart, d.einheitentyp);
    const vom = d.schreibenVom ? ` vom ${formatDatum(d.schreibenVom)}` : '';
    const zugang = d.eingangAm ? `, die uns am ${formatDatum(d.eingangAm)} zugegangen ist` : '';
    absaetze.push(`wir bestätigen den Eingang Ihrer Kündigung${vom}${zugang}.`);

    const lage = [d.einheitBezeichnung.trim(), d.immobilieAdresse.trim()].filter(Boolean).join(', ');
    const begruendet = d.vertragStart
      ? `, begründet durch den Mietvertrag vom ${formatDatum(d.vertragStart)},`
      : '';
    // Der Widerspruch nach § 545 BGB steht bewusst hier: Ohne ihn verlängert
    // sich das Verhältnis, wenn der Mieter nach dem Ende weiter nutzt und
    // niemand binnen zwei Wochen widerspricht. Die Wohnraumvorlage schließt
    // § 545 BGB nicht aus (nur Gewerbe- und Nebenverträge tun das), die
    // Altverträge ebenso wenig.
    const vorzeitig = Boolean(d.einvernehmlich && d.fruehestesEnde && d.fruehestesEnde > d.vertragsende);
    absaetze.push(
      vorzeitig
        // Bewusst als Einverständnis formuliert: Die Bestätigung eines Endes vor Ablauf der Frist ist eine
        // Aufhebungsvereinbarung, kein Hinweis auf eine wirksame Kündigung (Abnahmeprüfung 30.11.2026)
        ? `Nach der gesetzlichen Kündigungsfrist endete das Mietverhältnis über ${objekt.akkusativ}${lage ? ` ${lage}` : ''}${begruendet} ` +
          `frühestens zum ${formatDatum(d.fruehestesEnde)}. Mit der von Ihnen gewünschten vorzeitigen Beendigung zum ` +
          `${formatDatum(d.vertragsende)} sind wir einverstanden; das Mietverhältnis endet damit im gegenseitigen Einvernehmen ` +
          `zum ${formatDatum(d.vertragsende)}. Einer stillschweigenden Verlängerung nach § 545 BGB widersprechen wir bereits jetzt.`
        : `Das Mietverhältnis über ${objekt.akkusativ}${lage ? ` ${lage}` : ''}${begruendet} endet damit zum ${formatDatum(d.vertragsende)}. ` +
          'Einer stillschweigenden Verlängerung nach § 545 BGB widersprechen wir bereits jetzt.'
    );

    absaetze.push(
      `Bitte geben Sie ${objekt.akkusativ} spätestens zu diesem Termin geräumt, in ordnungsgemäßem Zustand und mit sämtlichen Schlüsseln zurück. ` +
      'Für die Übergabe vereinbaren wir rechtzeitig vorher einen Termin mit Ihnen' +
      (objekt.mitVersorgung
        ? '; dabei lesen wir gemeinsam die Zählerstände ab. Ihre eigenen Versorgungsverträge (etwa Strom, Gas, Internet) kündigen Sie bitte selbst zum Auszugstermin.'
        : '.')
    );

    // Kaution und neue Anschrift in einem Absatz — die Bestätigung soll auf
    // eine Seite passen.
    const abrechnung: string[] = [];
    if (d.hatKaution) {
      abrechnung.push(`Die Mietkaution rechnen wir nach Rückgabe ${objekt.genitiv} und Prüfung der Ansprüche aus dem Mietverhältnis ab.`);
    }
    if (!d.neueAnschriftBekannt) {
      abrechnung.push('Bitte teilen Sie uns rechtzeitig Ihre neue Anschrift mit, damit wir Ihnen die abschließenden Abrechnungen zusenden können.');
    }
    if (abrechnung.length > 0) absaetze.push(abrechnung.join(' '));
  }

  if (d.bemerkungen?.trim()) {
    absaetze.push(`Ergänzende Hinweise: ${d.bemerkungen.trim()}`);
  }

  return absaetze;
}

/**
 * Alle Mailadressen der Vertragsmieter, klein geschrieben und ohne Dubletten.
 * `send-kuendigungsbestaetigung` lässt nur diese Adressen zu — dieselbe
 * Zerlegung von `weitere_mails` wie in `send-mahnung`.
 */
export function mailadressenDerMieter(
  mieter: { hauptmail?: string | null; weitere_mails?: string | null }[]
): string[] {
  // Auch die Hauptadresse wird zerlegt und auf Form geprüft: „a@x.de, b@y.de“ in einem Feld ließ
  // bis zum 27.10.2026 den Versand der Betriebskostenabrechnung scheitern (live zwei Verträge)
  const adressen = new Set<string>();
  for (const m of mieter) {
    // Spitze Klammern trennen mit („Max <a@b.de>“ ergibt a@b.de) — dieselbe Zerlegung in
    // send-mahnung und send-kuendigungsbestaetigung, sonst lehnt die Function die Adresse ab
    for (const adresse of `${m.hauptmail ?? ''} ${m.weitere_mails ?? ''}`.split(/[,;\s<>]+/)) {
      if (/^[^\s@<>"()]+@[^\s@<>"()]+\.[^\s@<>"()]+$/.test(adresse) && !adresse.endsWith('.')) adressen.add(adresse.toLowerCase());
    }
  }
  return [...adressen];
}

/**
 * Vorauswahl im Versand der Kündigungsbestätigung: die Hauptadressen, zerlegt wie die
 * angezeigte Liste. Bis zum 28.10.2026 stand der rohe hauptmail-Text in der Auswahl — bei
 * „a@x.de, b@y.de“ war in der Liste nichts angehakt, gesendet wurde trotzdem an beide.
 */
export function vorausgewaehlteEmpfaenger(
  mieter: { hauptmail?: string | null }[]
): string[] {
  return mailadressenDerMieter(mieter.map(m => ({ hauptmail: m.hauptmail })));
}

/**
 * Was tatsächlich versendet wird: nur ausgewählte Adressen, die auch in der Liste stehen.
 * Ein Eintrag, den der Nutzer nicht sehen und abwählen kann, bekommt keine Mail (28.10.2026).
 */
export function empfaengerDerAuswahl(ausgewaehlt: string[], adressen: string[]): string[] {
  const erlaubt = new Set(adressen);
  return [...new Set(ausgewaehlt)].filter(a => erlaubt.has(a));
}

/**
 * Anschriftzeile und Briefanrede für Erhöhungs- und Kündigungsschreiben.
 *
 * Bis zum 27.10.2026 stand fest „Sehr geehrter ${anrede} …“ (Erhöhung) bzw. „Sehr geehrte/r ${anrede} …“
 * (Kündigung), jeweils mit dem Nachnamen des ersten Mieters: Mit „Frau“ entstand „Sehr geehrter Frau …“, bei mehreren Mietern wurde nur der erste angesprochen, und über
 * zwei Namen stand „Herr“. Jetzt: genau ein Mieter mit Herr/Frau wird gebeugt angesprochen
 * („Herrn“ in der Anschrift), sonst alle Mieter neutral beim Namen (briefanrede).
 */
export function anredeFuerSchreiben(
  anrede: string | null | undefined,
  mieter: Array<{ vorname: string | null; nachname: string | null }>
): { anschrift: string; gruss: string } {
  // Leere Namensfelder kommen aus der Datenbank als null (QA 27.10.2026: TypeError beim Erzeugen)
  const personen = mieter
    .map((m) => ({ vorname: m.vorname ?? '', nachname: m.nachname ?? '' }))
    .filter((m) => `${m.vorname} ${m.nachname}`.trim());
  anrede = anrede ?? '';
  const art = anrede.trim().toLowerCase();
  if (personen.length === 1 && (art === 'herr' || art === 'frau')) {
    const p = personen[0];
    const name = p.nachname.trim() || `${p.vorname} ${p.nachname}`.replace(/\s+/g, ' ').trim();
    return art === 'frau'
      ? { anschrift: 'Frau', gruss: `Sehr geehrte Frau ${name},` }
      : { anschrift: 'Herrn', gruss: `Sehr geehrter Herr ${name},` };
  }
  return {
    anschrift: art === 'herr' || art === 'frau' ? '' : anrede.trim(),
    gruss: briefanrede(personen.map((m) => ({ ...m, anrede: 'ohne' as const }))),
  };
}

/**
 * „Musterweg 12 B, 29221 Celle, WE 3“: Anschrift und Einheit der Mietsache ohne leere Teile. Bis zum 31.10.2026
 * stand in Kündigung und Mahnung „über die Wohnung in der ${Anschrift}“ — das passte nur zu einer „…straße“.
 */
export function anschriftDerMietsache(adresse: string | null | undefined, einheit: string | null | undefined): string {
  return [adresse, einheit].map((teil) => (teil ?? '').trim()).filter(Boolean).join(', ');
}

/**
 * Auszugs- bzw. Räumungsdatum im Reiter „Wir kündigen“, wenn sich das Kündigungsdatum ändert.
 *
 * Bis zum 28.10.2026 wurde es nur übernommen, solange es leer war. Ein zuerst gewähltes Datum oder
 * ein Zwischenwert, den Chrome beim Tippen der Jahreszahl meldet („0002-…“), blieb stehen. Jetzt zieht
 * es nach, solange es leer ist oder noch dem bisherigen Kündigungsdatum entspricht; ein eigens
 * eingetragenes Datum bleibt.
 */
export function auszugNachKuendigungsdatum(
  auszug: string,
  bisherigesKuendigungsdatum: string,
  neuesKuendigungsdatum: string
): string {
  return !auszug || auszug === bisherigesKuendigungsdatum ? neuesKuendigungsdatum : auszug;
}

/**
 * Fristlose Kündigung mit Räumung vor dem Kündigungsdatum: Das Schreiben nannte eine Räumung vor
 * der Kündigung, der Vertrag endete trotzdem am Kündigungstag (vertragsendeDerKuendigung). Ein
 * solcher Stand wird abgelehnt (28.10.2026); null heißt in Ordnung.
 */
export function raeumungVorKuendigung(
  typ: string | null | undefined,
  kuendigungsdatum: string,
  raeumungBis: string
): string | null {
  if (typ !== 'ausserordentlich_fristlos' || !kuendigungsdatum || !raeumungBis) return null;
  return raeumungBis.slice(0, 10) < kuendigungsdatum.slice(0, 10)
    ? 'Die Räumungsfrist endet vor dem Kündigungsdatum. Bitte ein Räumungsdatum ab dem Kündigungsdatum wählen.'
    : null;
}
