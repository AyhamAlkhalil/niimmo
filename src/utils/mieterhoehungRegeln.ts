/**
 * Gesetzliche Grenzen der Mieterhöhung bis zur ortsüblichen Vergleichsmiete.
 *
 * Bis zum 06.09.2026 rechnete der Erhöhungsdialog mit 20 % bzw. 30 %
 * (RentIncreaseModal.tsx:59) — beide Werte zu hoch. Eine Erhöhung über die
 * Kappungsgrenze hinaus ist nach § 558 Abs. 3 BGB in Höhe des Überschusses
 * unwirksam; die Buchhaltung bekam die zu hohe Grenze grün bestätigt.
 *
 * Die übrigen Stellen im System rechneten bereits richtig: der Hinweis an der
 * Immobilie und die Vertragsklausel in wohnraumKlauseln.ts. Diese Datei ist ab
 * jetzt die Quelle für das Frontend (die Deno-Kopie im Telegram-Assistenten
 * entfiel mit ihm am 28.10.2026).
 */

import { format } from 'date-fns';
import { leseKautionsbetrag } from './vertragKaution';
import {
  uebernahmeMeldung,
  UEBERLEGUNGSFRIST_MONATE,
  vereinbarungVerlangtAmTag,
  wirksamAbAusZugang,
  zugangFehler,
  type ErhoehungsVorgang,
} from '../../supabase/functions/_shared/mieterhoehung.ts';

// Seit 06.12.2026 in _shared/mieterhoehung.ts (Claude erstellt das Erhöhungsverlangen über den MCP-Server)
export {
  KAPPUNGSGRENZE_ANGESPANNT_PROZENT,
  KAPPUNGSGRENZE_REGEL_PROZENT,
  kappungsBasis,
  kappungsgrenzeProzent,
  maximaleKaltmiete,
  offeneVerlangenIds,
  offenesVerlangen,
  SPERRFRIST_MONATE,
  UEBERLEGUNGSFRIST_MONATE,
  vereinbarteErhoehung,
  wirksamAbAusZugang,
  ZUGANG_HOECHSTENS_TAGE,
  zugangFehler,
  zugangVorgabe,
} from '../../supabase/functions/_shared/mieterhoehung.ts';
export type { ErhoehungsVorgang } from '../../supabase/functions/_shared/mieterhoehung.ts';

/**
 * Der erste Monat, für den die erhöhte Miete geschuldet wird: Ablauf des
 * zweiten Kalendermonats nach Zugang des Verlangens (§ 558b Abs. 1, 2 BGB).
 * Beispiel: Zugang im März → erhöhte Miete ab Juni.
 */
export function wirksamAb(zugang: Date): Date {
  return new Date(zugang.getFullYear(), zugang.getMonth() + UEBERLEGUNGSFRIST_MONATE + 1, 1);
}

/**
 * Ab wann eine in der Vertragsbearbeitung als „offizielle Mieterhöhung“ erfasste Miete gefordert wird:
 * ab dem Folgemonat, am Monatsersten ab diesem Monat. So zieht es der DB-Trigger
 * update_forderungen_on_rent_change nach (Migration 20261029100000, Entscheidung des Nutzers 29.10.2026).
 * Eine reine Korrektur der Miete gilt dagegen schon für den laufenden Monat.
 */
export function offizielleErhoehungGiltAb(erfasstAm: Date = new Date()): Date {
  return erfasstAm.getDate() === 1
    ? new Date(erfasstAm.getFullYear(), erfasstAm.getMonth(), 1)
    : new Date(erfasstAm.getFullYear(), erfasstAm.getMonth() + 1, 1);
}

/**
 * Mieterhöhung aus der Vertragsbearbeitung als Vorgang (Kundenentscheidung 29.10.2026: „Eine Mieterhöhung ist ein
 * Vorgang“): Gewählt wird, ab wann sie gilt — der 1. des laufenden Monats (rückwirkend, „weil vergessen“) oder ein
 * späterer Monatserster. Die Vertragsmiete stellt die Datenbank um: rückwirkend sofort samt der schon angelegten
 * Monatsmiete (mieterhoehung_zustimmen), sonst der Nachtlauf am Wirksamkeitstag. Bis dahin setzte „offizielle
 * Mieterhöhung“ die neue Miete sofort in den Vertrag und galt fest ab dem Folgemonat.
 */
export function vereinbarungGiltAbOptionen(heute: Date = new Date(), monate = 12): string[] {
  return Array.from({ length: monate + 1 }, (_, i) =>
    format(new Date(heute.getFullYear(), heute.getMonth() + i, 1), 'yyyy-MM-dd'));
}

/** Vorgabe für „gilt ab“: der 1. des Folgemonats */
export function vereinbarungGiltAbVorgabe(heute: Date = new Date()): string {
  return format(new Date(heute.getFullYear(), heute.getMonth() + 1, 1), 'yyyy-MM-dd');
}

/** Gilt die Erhöhung schon heute (rückwirkend zum Monatsersten)? Dann wird der laufende Monat sofort angehoben. */
export function erhoehungRueckwirkend(giltAbIso: string, heute: Date = new Date()): boolean {
  return giltAbIso.slice(0, 10) <= format(heute, 'yyyy-MM-dd');
}

/**
 * verlangt_am für den Vorgang: Die Datenbank verlangt verlangt_am < wirksam_ab. Rückwirkend wurde die Erhöhung
 * vorher vereinbart (der Vortag des Wirksamkeitstags), sonst heute.
 */
export function vereinbarungVerlangtAm(giltAbIso: string, heute: Date = new Date()): string {
  return vereinbarungVerlangtAmTag(giltAbIso, format(heute, 'yyyy-MM-dd'));
}

/** offizielleErhoehungGiltAb als Text für Dialoge, z. B. „1. November 2026“ */
export function offizielleErhoehungGiltAbText(erfasstAm: Date = new Date()): string {
  return offizielleErhoehungGiltAb(erfasstAm).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * wirksamAb als Kalendertag für die Datenbank (mieterhoehungen.wirksam_ab).
 * Nicht über toISOString(): Die lokale Mitternacht des Monatsersten liegt in deutscher
 * Zeit am Vortag in UTC — gespeichert wurde bis zum 27.10.2026 immer der Monatsletzte
 * davor (Zugang 27.10.2026 → '2026-12-31' statt '2027-01-01').
 */
export function wirksamAbTag(zugang: Date): string {
  return format(wirksamAb(zugang), 'yyyy-MM-dd');
}

/**
 * Wirksamkeitstag eines offenen Verlangens nach dem tatsächlichen Zugang. `geaendert`, wenn er vom gespeicherten
 * abweicht — dann setzt der Dialog wirksam_ab vor der Zustimmung neu (solange der Vorgang 'verlangt' ist, lässt der
 * Wächter mieterhoehung_status_waechter das zu; danach ist er fest).
 */
export function korrigiertesWirksamAb(
  v: Pick<ErhoehungsVorgang, 'verlangt_am' | 'wirksam_ab' | 'begruendungsart'>,
  zugangIso: string,
  heuteIso: string,
): { wirksamAb: string; geaendert: boolean } | { fehler: string } {
  if (!v.verlangt_am) return { fehler: 'Am Verlangen fehlt das Datum des Schreibens.' };
  const fehler = zugangFehler(zugangIso, v.verlangt_am, heuteIso);
  if (fehler) return { fehler };
  const wirksamAb = wirksamAbAusZugang(zugangIso, v.begruendungsart);
  return { wirksamAb, geaendert: wirksamAb !== (v.wirksam_ab ?? '').slice(0, 10) };
}

/**
 * Neue Kaltmiete und Betriebskosten aus den Eingabefeldern des Mieterhöhungsdialogs.
 *
 * Bis zum 27.10.2026 rechneten Schreiben und Speichern mit `parseFloat(...) || 0`: Ein
 * geleertes BK-Feld kam als 0 € ins Schreiben und — mit Haken „zugestimmt“ — an den Vertrag;
 * eine leere Kaltmiete wurde zu NaN. Die Kaltmiete muss ein positiver Betrag sein, die
 * Betriebskosten dürfen 0, aber nicht leer sein.
 *
 * Mit `bisherigeKaltmiete` muss die neue Kaltmiete darüber liegen (28.10.2026) — wie die
 * Datenbank es verlangt (CHECK mieterhoehungen_erhoeht_tatsaechlich) und der Generator
 * (pruefeErhoehungsdaten). Bisher sah der Nutzer bei gleicher Kaltmiete nur „Vorschau nicht
 * möglich“; geänderte Betriebskosten allein sind kein Verlangen nach § 558 BGB (sondern § 560).
 */
export function neueMieteAusEingabe(
  kaltmiete: string,
  betriebskosten: string,
  bisherigeKaltmiete?: number
): { kaltmiete: number; betriebskosten: number } | { fehler: string } {
  const unlesbar = (feld: string) => `${feld} ist nicht lesbar – bitte ohne Tausenderpunkt eingeben, z. B. 1000,50.`;
  const kalt = leseKautionsbetrag(kaltmiete);
  if (kalt === undefined) return { fehler: unlesbar('Die neue Kaltmiete') };
  if (kalt === null || kalt <= 0) return { fehler: 'Bitte eine neue Kaltmiete über 0 € eintragen.' };
  if (bisherigeKaltmiete !== undefined && !(kalt > bisherigeKaltmiete)) {
    const bisher = bisherigeKaltmiete.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return { fehler: `Die neue Kaltmiete muss über der bisherigen von ${bisher} € liegen. Geänderte Betriebskosten allein sind keine Mieterhöhung nach § 558 BGB.` };
  }
  const bk = leseKautionsbetrag(betriebskosten);
  if (bk === undefined) return { fehler: unlesbar('Die Angabe zu den Betriebskosten') };
  if (bk === null) return { fehler: 'Bitte die neuen Betriebskosten eintragen (0 € ist möglich).' };
  return { kaltmiete: kalt, betriebskosten: bk };
}

/**
 * Neue Miete aus einem gespeicherten Verlangen. Betriebskosten null heißt: die Vorauszahlung des
 * Vertrags bleibt, statt still auf 0 € zu fallen (Review 28.10.2026; die Spalte ist live NOT NULL,
 * die Regel schützt vor Altbestand und künftigen Schreibwegen). null, wenn die Kaltmiete fehlt.
 */
export function mieteAusVerlangen(v: ErhoehungsVorgang): { kaltmiete: number; betriebskosten: number | null } | null {
  const kaltmiete = Number(v.neue_kaltmiete);
  if (v.neue_kaltmiete === null || !Number.isFinite(kaltmiete) || kaltmiete <= 0) return null;
  if (v.neue_betriebskosten === null || v.neue_betriebskosten === undefined) return { kaltmiete, betriebskosten: null };
  const betriebskosten = Number(v.neue_betriebskosten);
  return Number.isFinite(betriebskosten) && betriebskosten >= 0 ? { kaltmiete, betriebskosten } : null;
}

const cent = (wert: number | string | null | undefined) => Math.round(Number(wert ?? 0) * 100);

/** Hat sich die Vertragsmiete seit dem Verlangen geändert — Kaltmiete oder Betriebskosten? */
export function mieteSeitVerlangenGeaendert(v: ErhoehungsVorgang, aktuelleKaltmiete: number, aktuelleBetriebskosten: number): boolean {
  if (cent(v.alte_kaltmiete) !== cent(aktuelleKaltmiete)) return true;
  return v.alte_betriebskosten !== null && v.alte_betriebskosten !== undefined && cent(v.alte_betriebskosten) !== cent(aktuelleBetriebskosten);
}

/**
 * Um so viel ist die Monatsforderung zu hoch, wenn die Vertragsmiete vor dem Wirksamwerden gesetzt
 * wird (§ 558b Abs. 1 BGB): neue minus heutige Miete, Betriebskosten nur, wenn sie sich ändern.
 */
export function mehrforderungProMonat(
  miete: { kaltmiete: number; betriebskosten: number | null },
  aktuelleKaltmiete: number,
  aktuelleBetriebskosten: number
): number {
  const differenz = cent(miete.kaltmiete) - cent(aktuelleKaltmiete)
    + (miete.betriebskosten === null ? 0 : cent(miete.betriebskosten) - cent(aktuelleBetriebskosten));
  return differenz / 100;
}

/*
 * Seit 28.10.2026 gilt eine Mieterhöhung erst ab wirksam_ab (§ 558b Abs. 1 BGB). Eine erfasste
 * Zustimmung macht den Vorgang 'zugestimmt'; die Vertragsmiete stellt erst die Datenbank um
 * (mieterhoehungen_anwenden im Nachtlauf vor der Sollstellung, Migration 20261028142000).
 * Bis dahin setzte der Dialog die Miete sofort, und Rückstand und Mahnung rechneten zwei bis drei
 * Monate mit einem zu hohen Soll.
 */

/**
 * Überfällig: Der Tag nach wirksam_ab ist erreicht, der Vorgang steht aber noch auf 'zugestimmt'. Der
 * Nachtlauf hat ihn dann übersprungen (meist, weil sich die Miete seit dem Verlangen geändert hat).
 * heuteIso als Kalendertag JJJJ-MM-TT in deutscher Zeit.
 *
 * Erst ab dem Folgetag (Review 28.10.2026): Die Datenbank rechnet in UTC und übernimmt um 05:00 UTC. Am
 * Monatsersten zwischen 0 und 2 Uhr deutscher Zeit ist dort noch der Vortag — „überfällig“ wäre falsch,
 * und „Trotzdem übernehmen“ endete mit NOCH_NICHT_WIRKSAM.
 */
export function erhoehungUeberfaellig(v: Pick<ErhoehungsVorgang, 'status' | 'wirksam_ab'>, heuteIso: string): boolean {
  return v.status === 'zugestimmt' && !!v.wirksam_ab && v.wirksam_ab.slice(0, 10) < heuteIso;
}

/**
 * Was eine Zustimmung von vornherein ausschließt — dieselben Regeln wie mieterhoehung_zustimmung_pruefen
 * in der Datenbank (Review 28.10.2026): Staffel- oder Indexmiete (§§ 557a Abs. 2, 557b Abs. 2 BGB) und ein
 * Vertragsende vor dem Wirksamwerden. vertragsende wie getVertragsende(): ende_datum, sonst
 * kuendigungsdatum. Gibt den Hinweis der Datenbank zurück oder null.
 * Seit 30.11.2026 ist an einem Indexvertrag die Indexanpassung selbst möglich (begruendungsart 'index',
 * Migration 20261130100000); an einem Staffelvertrag bleibt alles gesperrt.
 */
export function zustimmungHindernis(vertrag: {
  mietanpassungArt?: string | null;
  vertragsende?: string | null;
  wirksamAbIso: string;
  begruendungsart?: string | null;
}): 'STAFFEL_ODER_INDEX' | 'VERTRAG_ENDET_VORHER' | null {
  if (vertrag.mietanpassungArt === 'staffel') return 'STAFFEL_ODER_INDEX';
  if (vertrag.mietanpassungArt === 'index' && vertrag.begruendungsart !== 'index') return 'STAFFEL_ODER_INDEX';
  if (vertrag.vertragsende && vertrag.vertragsende.slice(0, 10) < vertrag.wirksamAbIso.slice(0, 10)) return 'VERTRAG_ENDET_VORHER';
  return null;
}

/** Warum eine überfällige Erhöhung (vermutlich) nicht übernommen wurde — für den Hinweis im Dialog. */
export function ueberfaelligGrund(
  v: ErhoehungsVorgang,
  aktuelleKaltmiete: number,
  aktuelleBetriebskosten: number,
  vertrag: { mietanpassungArt?: string | null; vertragsende?: string | null } = {}
): string {
  const hindernis = v.wirksam_ab ? zustimmungHindernis({ ...vertrag, wirksamAbIso: v.wirksam_ab, begruendungsart: v.begruendungsart }) : null;
  if (hindernis) return uebernahmeMeldung(hindernis);
  if (uebernahmeKonflikt(v, aktuelleKaltmiete, aktuelleBetriebskosten)) {
    return 'Die Miete am Vertrag hat sich seit dem Verlangen geändert, deshalb wurde nicht automatisch übernommen.';
  }
  return 'Der Nachtlauf hat sie nicht übernommen. Bitte die Miete am Vertrag prüfen.';
}

/**
 * Würde die Datenbank die Übernahme ablehnen (Hinweis MIETE_GEAENDERT)? Dieselbe Regel wie in
 * mieterhoehung_anwenden_intern: Die Kaltmiete am Vertrag ist weder die alte noch schon die neue des
 * Verlangens, oder das Verlangen ändert die Betriebskosten und die am Vertrag sind nicht mehr die alten.
 * Ändert das Verlangen die Betriebskosten nicht, ist eine spätere Anpassung der Vorauszahlung (§ 560 BGB)
 * kein Konflikt — sie bleibt bei der Übernahme stehen.
 */
export function uebernahmeKonflikt(v: ErhoehungsVorgang, aktuelleKaltmiete: number, aktuelleBetriebskosten: number): boolean {
  const verlangenAendertBk = cent(v.neue_betriebskosten) !== cent(v.alte_betriebskosten);
  const bkNachher = verlangenAendertBk ? cent(v.neue_betriebskosten) : cent(aktuelleBetriebskosten);
  const schonUebernommen = cent(aktuelleKaltmiete) === cent(v.neue_kaltmiete) && cent(aktuelleBetriebskosten) === bkNachher;
  if (schonUebernommen) return false;
  if (cent(aktuelleKaltmiete) !== cent(v.alte_kaltmiete)) return true;
  return verlangenAendertBk && cent(aktuelleBetriebskosten) !== cent(v.alte_betriebskosten);
}

/**
 * Wie viele Monatsforderungen eine späte Zustimmung höchstens anhebt: vom Monat des Wirksamwerdens bis
 * einschließlich des laufenden Monats. 0, wenn wirksam_ab noch nicht erreicht ist. Höchstens, weil die
 * Datenbank geminderte oder von Hand geänderte Forderungen stehen lässt.
 */
export function nachzuberechnendeMonate(wirksamAbIso: string, heute: Date): number {
  const [jahr, monat] = wirksamAbIso.slice(0, 10).split('-').map(Number);
  const anzahl = (heute.getFullYear() - jahr) * 12 + (heute.getMonth() + 1 - monat) + 1;
  return wirksamAbIso.slice(0, 10) <= format(heute, 'yyyy-MM-dd') ? Math.max(anzahl, 0) : 0;
}

// uebernahmeMeldung liegt seit dem 16.11.2026 in supabase/functions/_shared/mieterhoehung.ts (App und MCP-Server).
export { uebernahmeMeldung };
