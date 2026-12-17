/**
 * Zahlung aufteilen — Fachlogik liegt seit 17.12.2026 in supabase/functions/_shared/zahlungAufteilen.ts, damit App und
 * Claude (MCP) dieselben Regeln nutzen. Hier nur die Weitergabe und was allein die Oberfläche braucht.
 */
export * from '../../supabase/functions/_shared/zahlungAufteilen';
import type { Kostenanteil, Teil } from '../../supabase/functions/_shared/zahlungAufteilen';

/** Neue Kennung für eine Zeile des Dialogs; sie wird beim Speichern zur ID der Teilzahlung bzw. Kostenposition */
export function neueKennung(): string {
  return crypto.randomUUID();
}

/** Leere Kostenposition für einen Teil: Betrag = noch nicht verteilter Rest, Zeitraum = Kalenderjahr der Buchung */
export function neueKostenposition(teil: Teil, buchungsdatum: string | null): Kostenanteil {
  const jahr = (buchungsdatum ?? '').slice(0, 4) || String(new Date().getFullYear());
  const verteilt = teil.kostenpositionen.reduce((s, k) => s + Math.round((Number(k.betrag) || 0) * 100), 0);
  const rest = Math.max(0, Math.abs(Math.round(Number(teil.betrag) * 100)) - verteilt) / 100;
  return {
    id: neueKennung(),
    nebenkostenart_id: null,
    neue_kostenart: null,
    betrag: rest,
    zeitraum_von: `${jahr}-01-01`,
    zeitraum_bis: `${jahr}-12-31`,
    bezeichnung: null,
  };
}

/** Teile für die Bearbeitung kopieren (der Dialog ändert seine eigene Fassung, nie die geladene) */
export function teileKopie(teile: readonly Teil[]): Teil[] {
  return teile.map((t) => ({ ...t, kostenpositionen: t.kostenpositionen.map((k) => ({ ...k })) }));
}
