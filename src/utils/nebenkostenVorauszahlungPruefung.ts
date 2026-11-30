/**
 * Passt die angerechnete Betriebskosten-Vorauszahlung zum Mietkonto? (Abnahmeprüfung 30.11.2026, Befund 2.3)
 *
 * Die Abrechnung rechnet je Monat die Vorauszahlung an, die das Mietkonto verlangt hat (docs/sonderfaelle-mietkonto.md,
 * „Vorauszahlung in der Betriebskostenabrechnung“). Änderungen am Vertrag stehen erst seit 30.10.2026 in
 * `betriebskosten_verlauf`; für ältere Monate galt still der heutige Betrag. Live wichen bei 24 von 92 Verträgen mit
 * Vorauszahlung volle Monate 2025 von Kaltmiete + heutiger Vorauszahlung ab — jede frühere Änderung schrieb zwölf
 * Monate mit dem neuen Betrag gut.
 *
 * Deshalb wird je vollem Monat verglichen: Monatsmiete im Mietkonto gegen Kaltmiete + angesetzte Vorauszahlung. Passt
 * ein Monat nicht und deckt ihn weder der Verlauf noch eine von Hand festgestellte Vorauszahlung
 * (`betriebskosten_vorauszahlung_monate`), ist er ungeklärt.
 *
 * Ausnahme (Review 30.11.2026): Live kamen fast alle Abweichungen 2025 von Kaltmieterhöhungen 2026 (Sprung im Monat
 * nach `letzte_mieterhoehung_am`, teils Indexfaktor 1,0679), nicht von geänderten Vorauszahlungen. Liegt der Monat vor
 * einer späteren Kaltmieterhöhung und ist Mietkonto − Vorauszahlung eine plausible frühere Kaltmiete, gilt die
 * Vorauszahlung wie im Vertrag (Status `kaltmiete_erhoeht`, sperrt nicht, wird angezeigt). Ein Vorschlag
 * „Mietkonto − heutige Kaltmiete“ hätte dort die Vorauszahlung um die Erhöhung gekürzt und die Nachzahlung um
 * 600–1.000 € je Vertrag zu hoch gemacht — es gibt ihn deshalb nicht mehr. Fehlende Monatsmieten und als „Miete“
 * angelegte Sonderforderungen bleiben Klärungsfälle.
 */
import { format } from 'date-fns';
import { betriebskostenImMonat, ueberlappung, type BetriebskostenAenderung } from './nebenkostenBerechnung';

/** Forderung aus dem Mietkonto, wie Schritt 3 sie lädt */
export interface MietkontoForderung {
  mietvertrag_id: string | null;
  sollmonat: string;
  sollbetrag: number | string | null;
  typ: string | null;
  ruecklastschrift_am: string | null;
}

/** Von Hand festgestellte Vorauszahlung eines Monats (Tabelle betriebskosten_vorauszahlung_monate, seit 30.11.2026) */
export interface FestgestellteVorauszahlung {
  mietvertrag_id: string;
  /** Monatserster JJJJ-MM-01 */
  monat: string;
  betrag: number | string;
}

/** Monatsmieten je Vertrag und Monat (JJJJ-MM): nur Typ Miete, ohne Rücklastschriftgebühren, BKA und Sonstiges. */
export function monatsmietenJeVertrag(forderungen: readonly MietkontoForderung[]): Map<string, Map<string, number>> {
  const je = new Map<string, Map<string, number>>();
  for (const f of forderungen) {
    if (!f.mietvertrag_id || f.ruecklastschrift_am) continue;
    if ((f.typ ?? 'Miete') !== 'Miete') continue;
    const monat = f.sollmonat.slice(0, 7);
    const monate = je.get(f.mietvertrag_id) ?? new Map<string, number>();
    monate.set(monat, (monate.get(monat) ?? 0) + (Number(f.sollbetrag) || 0));
    je.set(f.mietvertrag_id, monate);
  }
  return je;
}

/** Festgestellte Vorauszahlungen je Vertrag und Monat (JJJJ-MM). */
export function festgestellteJeVertrag(zeilen: readonly FestgestellteVorauszahlung[]): Map<string, Map<string, number>> {
  const je = new Map<string, Map<string, number>>();
  for (const z of zeilen) {
    const monate = je.get(z.mietvertrag_id) ?? new Map<string, number>();
    monate.set(z.monat.slice(0, 7), Number(z.betrag) || 0);
    je.set(z.mietvertrag_id, monate);
  }
  return je;
}

/** Vorauszahlung, die die Abrechnung im Monat (JJJJ-MM) anrechnet: festgestellt vor Verlauf vor heutigem Betrag. */
export function vorauszahlungImMonat(
  aktuell: number | string | null | undefined,
  verlauf: readonly BetriebskostenAenderung[] | undefined,
  festgestellt: ReadonlyMap<string, number> | undefined,
  monat: string
): number {
  const fest = festgestellt?.get(monat);
  if (fest !== undefined) return fest;
  return betriebskostenImMonat(aktuell, verlauf, monat);
}

/** Liegt der Monat ab einer erfassten Änderung? Dann kennt der Verlauf den Betrag, den das Mietkonto verlangt hat. */
export function verlaufDecktMonatAb(verlauf: readonly BetriebskostenAenderung[] | undefined, monat: string): boolean {
  return (verlauf ?? []).some((a) => a.gueltig_ab.slice(0, 7) <= monat);
}

export type MonatsStatus =
  /** Mietkonto = Kaltmiete + Vorauszahlung */
  | 'passt'
  /** Mietkonto = frühere Kaltmiete + Vorauszahlung, die Kaltmiete wurde später erhöht — sperrt nicht */
  | 'kaltmiete_erhoeht'
  /** Mietkonto weicht ab */
  | 'abweichung'
  /** Keine Monatsmiete im Mietkonto */
  | 'fehlt'
  /** Von Hand festgestellt */
  | 'festgestellt'
  /** Ab einer erfassten Änderung im Verlauf */
  | 'verlauf'
  /** Angebrochener Monat (Ein- oder Auszug) — wird nicht verglichen */
  | 'anteilig';

export interface VorauszahlungsMonat {
  /** JJJJ-MM */
  monat: string;
  voll: boolean;
  mietkonto: number | null;
  kaltmiete: number;
  /** Angerechnete Vorauszahlung */
  vorauszahlung: number;
  /** Vorauszahlung laut Vertrag bzw. Verlauf, ohne Feststellung */
  vertraglich: number;
  status: MonatsStatus;
  /** Bei `kaltmiete_erhoeht`: Mietkonto − Vorauszahlung, die damals verlangte Kaltmiete */
  fruehereKaltmiete: number | null;
}

const runde = (b: number) => Math.round(b * 100) / 100;

export interface VorauszahlungsPruefung {
  von: Date;
  bis: Date;
  kaltmiete: number | string | null | undefined;
  betriebskosten: number | string | null | undefined;
  verlauf?: readonly BetriebskostenAenderung[];
  festgestellt?: ReadonlyMap<string, number>;
  mietkonto?: ReadonlyMap<string, number>;
  /** Späteste Kaltmieterhöhung (mietvertrag.letzte_mieterhoehung_am, mieterhoehungen.wirksam_ab), JJJJ-MM-TT */
  kaltmieteErhoehtAm?: string | null;
  /** Kaltmieten vor einer Erhöhung (mieterhoehungen.alte_kaltmiete) — gelten immer als plausibel */
  fruehereKaltmieten?: readonly number[];
}

/**
 * Höchster Faktor zwischen heutiger und früherer Kaltmiete, der ohne Beleg als Erhöhung gilt: die Kappungsgrenze von
 * 20 % (§ 558 Abs. 3 BGB) mit Spielraum für Indexanpassungen. Live lagen die Erhöhungen 2026 bei höchstens 20 %;
 * größere Sprünge (z. B. 498,20 € → 630,00 €) bleiben Klärungsfälle.
 */
export const MAX_ERHOEHUNGSFAKTOR = 1.25;

/** Ist `frueher` als Kaltmiete vor einer Erhöhung auf `heute` plausibel? */
export function istPlausibleFruehereKaltmiete(
  frueher: number,
  heute: number,
  bekannte: readonly number[] = []
): boolean {
  if (!(frueher > 0) || !(heute > 0)) return false;
  if (bekannte.some((k) => Math.abs(k - frueher) <= 0.01)) return true;
  return frueher < heute - 0.005 && heute / frueher <= MAX_ERHOEHUNGSFAKTOR + 1e-9;
}

/** Jeder Monat der Nutzungsperiode mit Mietkonto, angerechneter Vorauszahlung und Status. */
export function pruefeVorauszahlungsMonate(p: VorauszahlungsPruefung): VorauszahlungsMonat[] {
  const kaltmiete = Number(p.kaltmiete) || 0;
  const monate: VorauszahlungsMonat[] = [];
  const cursor = new Date(p.von.getFullYear(), p.von.getMonth(), 1);

  while (cursor <= p.bis) {
    const start = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const ende = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
    const overlap = ueberlappung(start, ende, p.von, p.bis);
    if (overlap) {
      const monat = format(start, 'yyyy-MM');
      const voll = overlap.tage >= ende.getDate();
      const mietkonto = p.mietkonto?.has(monat) ? runde(p.mietkonto.get(monat) as number) : null;
      const vorauszahlung = vorauszahlungImMonat(p.betriebskosten, p.verlauf, p.festgestellt, monat);
      const vertraglich = betriebskostenImMonat(p.betriebskosten, p.verlauf, monat);
      const frueher = mietkonto !== null ? runde(mietkonto - vertraglich) : null;
      let status: MonatsStatus;
      if (p.festgestellt?.has(monat)) status = 'festgestellt';
      else if (!voll) status = 'anteilig';
      else if (verlaufDecktMonatAb(p.verlauf, monat)) status = 'verlauf';
      else if (mietkonto === null) status = 'fehlt';
      else if (Math.abs(mietkonto - runde(kaltmiete + vorauszahlung)) <= 0.01) status = 'passt';
      else if (
        // Monat vor einer späteren Kaltmieterhöhung, Mietkonto = plausible frühere Kaltmiete + Vorauszahlung
        p.kaltmieteErhoehtAm &&
        monat < p.kaltmieteErhoehtAm.slice(0, 7) &&
        frueher !== null &&
        istPlausibleFruehereKaltmiete(frueher, kaltmiete, p.fruehereKaltmieten)
      ) {
        status = 'kaltmiete_erhoeht';
      } else status = 'abweichung';
      monate.push({
        monat,
        voll,
        mietkonto,
        kaltmiete,
        vorauszahlung,
        vertraglich,
        status,
        fruehereKaltmiete: status === 'kaltmiete_erhoeht' ? frueher : null,
      });
    }
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return monate;
}

/** Monate vor einer späteren Kaltmieterhöhung — Vorauszahlung wie im Vertrag, nur als Hinweis. */
export function monateMitSpaetererErhoehung(monate: readonly VorauszahlungsMonat[]): VorauszahlungsMonat[] {
  return monate.filter((m) => m.status === 'kaltmiete_erhoeht');
}

/** Späteste Kaltmieterhöhung eines Vertrags aus Vertrag und wirksamen Erhöhungsvorgängen (JJJJ-MM-TT oder null). */
export function spaetesteKaltmieteErhoehung(
  letzteMieterhoehungAm: string | null | undefined,
  wirksamAb: readonly (string | null | undefined)[] = []
): string | null {
  const daten = [letzteMieterhoehungAm, ...wirksamAb].filter((d): d is string => !!d).map((d) => d.slice(0, 10));
  return daten.length > 0 ? daten.sort()[daten.length - 1] : null;
}

/** Monate, die die Abrechnung des Vertrags sperren, bis die Vorauszahlung festgestellt ist. */
export function ungeklaerteMonate(monate: readonly VorauszahlungsMonat[]): VorauszahlungsMonat[] {
  return monate.filter((m) => m.status === 'abweichung' || m.status === 'fehlt');
}

/** Vertragliche Vorauszahlung, wenn sie in allen Monaten gleich ist (für „wie im Vertrag (x €) bestätigen“), sonst null. */
export function einheitlicheVorauszahlung(monate: readonly VorauszahlungsMonat[]): number | null {
  if (monate.length === 0) return null;
  const erste = monate[0].vertraglich;
  return monate.every((m) => Math.abs(m.vertraglich - erste) < 0.005) ? erste : null;
}

/** „03/2025“ für die Anzeige. */
export function monatText(monat: string): string {
  return `${monat.slice(5, 7)}/${monat.slice(0, 4)}`;
}
