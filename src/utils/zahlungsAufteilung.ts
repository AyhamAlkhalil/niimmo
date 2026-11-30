/**
 * Fingerabdruck einer aufgeteilten Originalbuchung (Abnahmeprüfung 30.11.2026, Befund 3.5; befundliste.md:151).
 *
 * Beim Aufteilen löscht `PaymentSplitModal` die Originalbuchung und legt Teilzahlungen mit anderem Betrag an. Die
 * Duplikatprüfung in `process-payments` sucht aber nach gleichem Betrag — ein späterer Kontoauszug mit demselben Tag
 * legte die Originalbuchung ein zweites Mal an. Jetzt merkt sich `zahlungen_aufteilungen` (Migration
 * 20261130130100) Buchungstag, Betrag, IBAN, Verwendungszweck und Empfänger; `process-payments` bildet daraus
 * denselben Hash wie für jede Bestandsbuchung (`computePaymentHash`) und meldet die Buchung als vorhanden.
 */
export interface OriginalBuchung {
  buchungsdatum: string;
  betrag: number;
  iban?: string | null;
  verwendungszweck?: string | null;
  empfaengername?: string | null;
}

export interface AufteilungsEintrag {
  split_gruppe: string;
  buchungsdatum: string;
  betrag: number;
  iban: string;
  verwendungszweck: string;
  empfaengername: string;
  teilzahlung_ids: string[];
}

/** Abweichung, ab der eine zusammengeführte Summe nicht mehr die Originalbuchung ist (halber Cent). */
export const SUMMEN_TOLERANZ = 0.005;

/**
 * Zeile für `zahlungen_aufteilungen`. `null`, wenn sich die Originalbuchung nicht beschreiben lässt (Kennung ohne
 * Ziffern, kein Buchungstag, kein Betrag) — dann bleibt es beim bisherigen Verhalten.
 */
export function aufteilungsEintrag(
  splitGruppe: string | null | undefined,
  original: Partial<OriginalBuchung> | null | undefined,
  teilzahlungIds: readonly string[]
): AufteilungsEintrag | null {
  if (!splitGruppe || !/^\d+$/.test(splitGruppe)) return null;
  if (!original?.buchungsdatum || !/^\d{4}-\d{2}-\d{2}$/.test(original.buchungsdatum)) return null;
  if (original.betrag === null || original.betrag === undefined) return null;
  const betrag = Number(original.betrag);
  if (!Number.isFinite(betrag)) return null;
  return {
    split_gruppe: splitGruppe,
    buchungsdatum: original.buchungsdatum,
    betrag,
    iban: original.iban ?? '',
    verwendungszweck: original.verwendungszweck ?? '',
    empfaengername: original.empfaengername ?? '',
    teilzahlung_ids: [...teilzahlungIds],
  };
}

/**
 * Beim Aufheben einer Aufteilung: Ist die zusammengeführte Summe die Originalbuchung, steht diese wieder in
 * `zahlungen` und der Fingerabdruck entfällt. Weicht sie ab (Teilzahlung inzwischen gelöscht oder geändert, beim
 * Aufteilen bis 2 Cent Rundung zugelassen), bleibt er — sonst käme die Originalbuchung beim nächsten Import doppelt
 * (Review 30.11.2026, S2).
 */
export function aufteilungEntfaellt(zusammengefuehrt: number, original: number | string | null | undefined): boolean {
  if (original === null || original === undefined) return false;
  const o = Number(original);
  return Number.isFinite(o) && Number.isFinite(zusammengefuehrt) && Math.abs(zusammengefuehrt - o) < SUMMEN_TOLERANZ;
}
