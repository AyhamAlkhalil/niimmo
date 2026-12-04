/**
 * Ausschlussfrist der Betriebskostenabrechnung (§ 556 Abs. 3 S. 2 und 3 BGB) und was als Nachzahlung gefordert und
 * eingetragen werden darf.
 *
 * Abnahmeprüfung 30.11.2026, Befund 2.1: Bis dahin hing der Ausschluss am Tag, an dem jemand „Alle BKA-Salden
 * eintragen“ klickte. Eine Abrechnung, die am 15.12. rechtzeitig per Mail rausging, verlor am 04.01. still alle
 * Nachzahlungen; nur die Guthaben wurden eingetragen, und die Meldung danach nannte die übersprungenen nicht.
 * Maßgeblich ist, ob die Abrechnung dem Mieter vor Fristende mitgeteilt wurde.
 *
 * Als Mitteilung zählt (Review 30.11.2026):
 * - ein E-Mail-Versand, den der Mailserver angenommen hat (versandt_am; die Function meldet abgelehnte Empfänger),
 * - ein PDF erst, wenn der Zugang per Post oder Bote ausdrücklich bestätigt ist (post_zugestellt_am, das bestätigte
 *   Zugangsdatum zählt, nicht der Tag der Bestätigung). Ein heruntergeladenes PDF allein ist eine Vorschau.
 * Den ersten Zeitpunkt und den Saldo der letzten rechtzeitigen Mitteilung hält ein Trigger fest (Spalten
 * erstmals_mitgeteilt_am und fristgerechter_saldo, Migration 20261130150000).
 *
 * Eingetragen wird eine Nachzahlung nur, wenn sie mitgeteilt wurde, und höchstens in der mitgeteilten Höhe — nach
 * Fristende darf eine Korrektur die Nachforderung nicht mehr erhöhen.
 */
import { abrechnungsfristEnde, istAbrechnungsfristAbgelaufen } from './nebenkostenBerechnung.ts';

/** Zeile aus nebenkosten_abrechnungen, soweit sie für die Frist zählt. */
export interface AbrechnungsMitteilung {
  versandt_am?: string | null;
  pdf_erstellt_am?: string | null;
  /** Vom Nutzer bestätigter Zugang per Post oder Bote (Datum, seit 30.11.2026) */
  post_zugestellt_am?: string | null;
  /** Erste Mitteilung, vom Trigger gesetzt und nie überschrieben (seit 30.11.2026) */
  erstmals_mitgeteilt_am?: string | null;
  /** Saldo der letzten Mitteilung vor Fristende; null = nicht rechtzeitig mitgeteilt (seit 30.11.2026) */
  fristgerechter_saldo?: number | string | null;
  saldo?: number | string | null;
}

export interface Mitteilungsstand {
  /** Erste Mitteilung (angenommene E-Mail oder bestätigter Zugang), null = noch nie */
  erstmalsAm: Date | null;
  /** Vor Ablauf der Frist mitgeteilt */
  fristgerecht: boolean;
  /** Saldo der letzten rechtzeitigen Mitteilung — Obergrenze dessen, was eingetragen wird */
  fristgerechterSaldo: number | null;
  /** Für die Anzeige: letzter E-Mail-Versand, letztes erstelltes PDF, bestätigter Zugang per Post */
  perMailAm: Date | null;
  pdfErstelltAm: Date | null;
  perPostAm: string | null;
}

function zeitpunkt(wert: string | null | undefined): Date | null {
  if (!wert) return null;
  const d = new Date(wert);
  return Number.isNaN(d.getTime()) ? null : d;
}

function zahl(wert: number | string | null | undefined): number | null {
  if (wert === null || wert === undefined || wert === '') return null;
  const n = Number(wert);
  return Number.isFinite(n) ? n : null;
}

const KEINE: Mitteilungsstand = {
  erstmalsAm: null,
  fristgerecht: false,
  fristgerechterSaldo: null,
  perMailAm: null,
  pdfErstelltAm: null,
  perPostAm: null,
};

/**
 * Mitteilungsstand einer Abrechnung. Maßgeblich sind die Spalten des Triggers; fehlen sie (Migration noch nicht
 * eingespielt), zählt ersatzweise nur versandt_am mit dem gespeicherten Saldo — nie ein bloß erstelltes PDF.
 */
export function mitteilungsstand(
  abrechnungsjahr: number,
  zeile: AbrechnungsMitteilung | null | undefined
): Mitteilungsstand {
  if (!zeile) return KEINE;
  const anzeige = {
    perMailAm: zeitpunkt(zeile.versandt_am),
    pdfErstelltAm: zeitpunkt(zeile.pdf_erstellt_am),
    perPostAm: zeile.post_zugestellt_am ?? null,
  };

  if ('fristgerechter_saldo' in zeile || 'erstmals_mitgeteilt_am' in zeile) {
    const fristgerechterSaldo = zahl(zeile.fristgerechter_saldo);
    return {
      erstmalsAm: zeitpunkt(zeile.erstmals_mitgeteilt_am),
      fristgerecht: fristgerechterSaldo !== null,
      fristgerechterSaldo,
      ...anzeige,
    };
  }

  const erstmalsAm = anzeige.perMailAm;
  const fristgerecht = erstmalsAm !== null && erstmalsAm <= abrechnungsfristEnde(abrechnungsjahr);
  return { erstmalsAm, fristgerecht, fristgerechterSaldo: fristgerecht ? zahl(zeile.saldo) : null, ...anzeige };
}

export type Ausschlussgrund = 'noch_nicht_mitgeteilt' | 'frist_abgelaufen' | 'begrenzt_auf_mitteilung';

export interface ForderbareNachzahlung {
  /** Betrag, der als Nachzahlung gefordert bzw. eingetragen werden darf (>= 0) */
  betrag: number;
  /** Warum weniger als der Saldo; null = voll oder kein Nachzahlungsfall */
  grund: Ausschlussgrund | null;
}

const runde = (b: number) => Math.round(b * 100) / 100;

/**
 * Was das Schreiben (PDF, Mail), das gerade entsteht, als Nachzahlung fordert. Bis Fristende alles — das Schreiben ist
 * selbst die Mitteilung. Danach nur, wenn die Abrechnung rechtzeitig mitgeteilt wurde, und höchstens der damals
 * mitgeteilte Saldo. Ein Guthaben (saldo <= 0) fällt nicht unter den Ausschluss; hier ergibt es 0.
 */
export function forderbareNachzahlung(
  abrechnungsjahr: number,
  saldo: number,
  mitteilung: Mitteilungsstand,
  jetzt: Date = new Date()
): ForderbareNachzahlung {
  if (!(saldo > 0.01)) return { betrag: 0, grund: null };
  if (!istAbrechnungsfristAbgelaufen(abrechnungsjahr, jetzt)) return { betrag: saldo, grund: null };
  return begrenztAufMitteilung(saldo, mitteilung, 'frist_abgelaufen');
}

/**
 * Was als BKA-Forderung eingetragen werden darf (Review 30.11.2026): nur eine mitgeteilte Nachzahlung, und höchstens
 * der zuletzt rechtzeitig mitgeteilte Saldo — auch vor Fristende. Eine danach geänderte, höhere Abrechnung muss erst
 * versendet werden.
 */
export function eintragbareNachzahlung(
  abrechnungsjahr: number,
  saldo: number,
  mitteilung: Mitteilungsstand,
  jetzt: Date = new Date()
): ForderbareNachzahlung {
  if (!(saldo > 0.01)) return { betrag: 0, grund: null };
  if (!mitteilung.erstmalsAm) {
    return {
      betrag: 0,
      grund: istAbrechnungsfristAbgelaufen(abrechnungsjahr, jetzt) ? 'frist_abgelaufen' : 'noch_nicht_mitgeteilt',
    };
  }
  return begrenztAufMitteilung(saldo, mitteilung, 'frist_abgelaufen');
}

function begrenztAufMitteilung(
  saldo: number,
  mitteilung: Mitteilungsstand,
  ohneRechtzeitige: Ausschlussgrund
): ForderbareNachzahlung {
  if (!mitteilung.fristgerecht || mitteilung.fristgerechterSaldo === null) return { betrag: 0, grund: ohneRechtzeitige };
  // Mitgeteilt war weniger (auch ein Guthaben): mehr darf nicht gefordert werden
  if (saldo > mitteilung.fristgerechterSaldo + 0.01) {
    return { betrag: Math.max(0, runde(mitteilung.fristgerechterSaldo)), grund: 'begrenzt_auf_mitteilung' };
  }
  return { betrag: saldo, grund: null };
}

/** Fristende als Text, z. B. „31.12.2026“. */
export function fristEndeText(abrechnungsjahr: number): string {
  return `31.12.${abrechnungsjahr + 1}`;
}

/** Kalendertag in deutscher Zeit als JJJJ-MM-TT. */
export function tagBerlin(jetzt: Date = new Date()): string {
  return jetzt.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
}

/**
 * Ist heute der letzte Tag der Frist (31.12. des Folgejahres)? Dann geht eine spät am Abend versandte Mail ggf. erst
 * am 01.01. zu (Review 30.11.2026) — der Versand zeigt einen Hinweis.
 */
export function istLetzterFristtag(abrechnungsjahr: number, jetzt: Date = new Date()): boolean {
  return tagBerlin(jetzt) === `${abrechnungsjahr + 1}-12-31`;
}

const euro = (b: number) => b.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Begründung für den Mieter und die Verwaltung, warum (nur teilweise) gefordert wird. */
export function ausschlussText(abrechnungsjahr: number, forderbar: ForderbareNachzahlung): string | null {
  switch (forderbar.grund) {
    case 'noch_nicht_mitgeteilt':
      return 'Abrechnung noch nicht mitgeteilt (E-Mail versenden oder Zugang per Post bestätigen)';
    case 'frist_abgelaufen':
      return `Abrechnungsfrist am ${fristEndeText(abrechnungsjahr)} abgelaufen, vorher nicht mitgeteilt (§ 556 Abs. 3 S. 3 BGB)`;
    case 'begrenzt_auf_mitteilung':
      return forderbar.betrag > 0.01
        ? `höchstens der rechtzeitig mitgeteilte Betrag von ${euro(forderbar.betrag)} €`
        : 'rechtzeitig ohne Nachzahlung mitgeteilt, keine höhere Forderung (§ 556 Abs. 3 S. 3 BGB)';
    default:
      return null;
  }
}

// ─── „Alle BKA-Salden eintragen“ ─────────────────────────────────────────────

export interface BkaKandidat {
  id: string;
  mietvertragId: string | null;
  name: string;
  saldo: number;
  mitteilung: Mitteilungsstand;
  /** Vorauszahlung im Mietkonto ungeklärt (Befund 2.3): weder Nachzahlung noch Guthaben stehen fest */
  vorauszahlungUngeklaert: boolean;
}

export type UebersprungGrund =
  | 'noch_nicht_mitgeteilt'
  | 'frist_abgelaufen'
  | 'ohne_nachzahlung_mitgeteilt'
  | 'schon_eingetragen'
  | 'vorauszahlung_ungeklaert';

export interface BkaPlan {
  /** betrag mit Vorzeichen: Nachzahlung positiv, Guthaben negativ */
  eintragen: { kandidat: BkaKandidat; betrag: number; begrenzt: boolean }[];
  uebersprungen: { kandidat: BkaKandidat; grund: UebersprungGrund }[];
}

/**
 * Welche Salden eingetragen werden und welche nicht, mit Grund. Dieselbe Rechnung für den Dialog vorher und die
 * Meldung danach, damit beide dieselben Mieter nennen.
 */
export function planeBkaForderungen(
  kandidaten: readonly BkaKandidat[],
  abrechnungsjahr: number,
  schonEingetragen: ReadonlySet<string>,
  jetzt: Date = new Date()
): BkaPlan {
  const plan: BkaPlan = { eintragen: [], uebersprungen: [] };
  for (const kandidat of kandidaten) {
    if (!kandidat.mietvertragId || Math.abs(kandidat.saldo) <= 0.01) continue;
    if (schonEingetragen.has(kandidat.mietvertragId)) {
      plan.uebersprungen.push({ kandidat, grund: 'schon_eingetragen' });
      continue;
    }
    if (kandidat.vorauszahlungUngeklaert) {
      plan.uebersprungen.push({ kandidat, grund: 'vorauszahlung_ungeklaert' });
      continue;
    }
    if (kandidat.saldo < 0) {
      plan.eintragen.push({ kandidat, betrag: runde(kandidat.saldo), begrenzt: false });
      continue;
    }
    const eintragbar = eintragbareNachzahlung(abrechnungsjahr, kandidat.saldo, kandidat.mitteilung, jetzt);
    if (eintragbar.betrag <= 0.01) {
      plan.uebersprungen.push({
        kandidat,
        grund:
          eintragbar.grund === 'begrenzt_auf_mitteilung'
            ? 'ohne_nachzahlung_mitgeteilt'
            : eintragbar.grund === 'noch_nicht_mitgeteilt'
            ? 'noch_nicht_mitgeteilt'
            : 'frist_abgelaufen',
      });
      continue;
    }
    plan.eintragen.push({ kandidat, betrag: runde(eintragbar.betrag), begrenzt: eintragbar.grund === 'begrenzt_auf_mitteilung' });
  }
  return plan;
}

export function uebersprungGrundText(grund: UebersprungGrund, abrechnungsjahr: number): string {
  switch (grund) {
    case 'noch_nicht_mitgeteilt':
      return 'noch nicht mitgeteilt — erst per E-Mail versenden oder den Zugang per Post bestätigen';
    case 'frist_abgelaufen':
      return `Frist am ${fristEndeText(abrechnungsjahr)} abgelaufen, nicht rechtzeitig mitgeteilt`;
    case 'ohne_nachzahlung_mitgeteilt':
      return 'rechtzeitig nur ohne Nachzahlung mitgeteilt';
    case 'schon_eingetragen':
      return `für ${abrechnungsjahr} schon als BKA-Forderung eingetragen`;
    case 'vorauszahlung_ungeklaert':
      return 'Vorauszahlung im Mietkonto ungeklärt';
  }
}

/** „Anna Beispiel: Nachzahlung 120,50 € (Grund)“ — für Dialog und Meldung. */
export function uebersprungZeile(
  eintrag: BkaPlan['uebersprungen'][number],
  abrechnungsjahr: number
): string {
  const art = eintrag.kandidat.saldo > 0 ? 'Nachzahlung' : 'Guthaben';
  return `${eintrag.kandidat.name}: ${art} ${euro(Math.abs(eintrag.kandidat.saldo))} € (${uebersprungGrundText(eintrag.grund, abrechnungsjahr)})`;
}
