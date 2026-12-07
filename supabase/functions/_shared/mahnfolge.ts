// Seit 06.12.2026 hier statt in src/utils/mahnfolge.ts: Der MCP-Server erstellt und versendet Mahnungen nach denselben
// Regeln wie der Mahndialog. Ohne Bibliotheksimporte, damit Vite und Deno die Datei gleich laden.
/**
 * Mahnfolge nach einem Ausgleich (Abnahmeprüfung 30.11.2026, Befund 1.7).
 *
 * Die Mahnstufe fiel nach einem Ausgleich nie zurück: Stand ein Vertrag im März auf Stufe 2, zahlte der Mieter alles,
 * und entstand im November ein neuer Rückstand, war das erste Schreiben sofort die fristlose Kündigung — mit „Trotz
 * meiner Mahnung …“ und den Mahnkosten von drei Schreiben. Die Stufe steigt nur durch Versand und wird nie automatisch
 * gesenkt (CLAUDE.md Regel 6); der Mahndialog erkennt deshalb eine ausgeglichene Folge und bietet deutlich an, eine neue
 * Folge zu beginnen (Stufe von Hand auf 0, wie in der Vertragsansicht erlaubt).
 *
 * Ausgeglichen ist die Folge, wenn alle Posten, die bei der letzten Mahnung fällig waren, nach der Monatszuordnung
 * (offenePosten, wie im Schreiben) gedeckt sind — ein neuer Rückstand aus späteren Monaten gehört dann zu einer neuen
 * Folge. Die erste Fassung prüfte den Kontostand nach jedem Zahltag: Wer die Oktobermiete ausließ und am 02.11. die
 * Novembermiete vorab zahlte, stand an diesem Tag auf 0 und galt als ausgeglichen, obwohl der Oktober offen war
 * (Review 30.11.2026). Ohne Tag der letzten Mahnung zählt nur, ob heute nichts offen ist.
 */
import {
  berechneMietkontostand,
  nurFaelligeForderungen,
  offenBisFaelligkeit,
  RUECKLASTSCHRIFT_FENSTER_TAGE,
  zaehltImMietkonto,
  type KontoForderung,
  type KontoZahlung,
  type SollVertrag,
} from './mietkonto.ts';
import { tagPlus } from './mahnungVersand.ts';

const zweistellig = (n: number) => String(n).padStart(2, '0');
const lokalerTag = (d: Date) => `${d.getFullYear()}-${zweistellig(d.getMonth() + 1)}-${zweistellig(d.getDate())}`;

export interface MahnfolgeStand {
  ausgeglichen: boolean;
  /** Zahltag (JJJJ-MM-TT), an dem die gemahnten Posten gedeckt waren; null, wenn nicht ausgeglichen oder unbekannt */
  ausgeglichenAm: string | null;
}

/**
 * Was von den bis `bisTag` fälligen Posten am Ende von `tag` offen war: Forderungen bis zum Monat von `tag` (auch eine
 * dort noch nicht fällige Monatsmiete — eine vorab gezahlte Miete deckt ihren Monat, nicht einen älteren), Zahlungen bis
 * dahin und Rücklastschriften der Folgetage; ohne Angleichung an den Kontostand jenes Tages.
 */
function offenAm(
  forderungen: readonly KontoForderung[],
  zahlungen: readonly KontoZahlung[],
  tag: string,
  bisTag: string,
): number {
  const fensterEnde = tagPlus(tag, RUECKLASTSCHRIFT_FENSTER_TAGE);
  const gebucht = zahlungen.filter((z) => {
    const am = (z.buchungsdatum ?? '').slice(0, 10);
    return !!am && (am <= tag || (z.kategorie === 'Rücklastschrift' && am <= fensterEnde));
  });
  const bisMonat = forderungen.filter((f) => !!f.sollmonat && (f.sollmonat as string).slice(0, 7) <= tag.slice(0, 7));
  return offenBisFaelligkeit(bisMonat, null, gebucht, bisTag);
}

export function mahnfolgeAusgeglichen(p: {
  vertrag: SollVertrag;
  forderungen: readonly KontoForderung[];
  zahlungen: readonly KontoZahlung[];
  /** Kalendertag JJJJ-MM-TT der letzten Mahnung; null, wenn unbekannt */
  letzteMahnungAm: string | null;
  stichtag?: Date;
}): MahnfolgeStand {
  const stichtag = p.stichtag ?? new Date();
  const heute = lokalerTag(stichtag);
  const seit = p.letzteMahnungAm?.slice(0, 10);
  const konto = berechneMietkontostand(p.vertrag, p.forderungen, p.zahlungen, stichtag).rueckstand;
  if (!seit || !/^\d{4}-\d{2}-\d{2}$/.test(seit)) {
    return konto <= 0.005 ? { ausgeglichen: true, ausgeglichenAm: null } : { ausgeglichen: false, ausgeglichenAm: null };
  }
  // Heute: Sind die bei der letzten Mahnung fälligen Posten gedeckt?
  const heuteOffen = offenBisFaelligkeit(
    nurFaelligeForderungen(p.forderungen.filter((f) => f.sollmonat), stichtag),
    Math.max(0, konto),
    p.zahlungen,
    seit,
  );
  if (heuteOffen > 0.005) return { ausgeglichen: false, ausgeglichenAm: null };
  // Seit wann: der erste Zahltag nach der Mahnung, an dem sie gedeckt waren
  const zahltage = [
    ...new Set(
      p.zahlungen
        .filter((z) => zaehltImMietkonto(z) && (Number(z.betrag) || 0) > 0)
        .map((z) => (z.buchungsdatum as string).slice(0, 10))
        .filter((tag) => tag >= seit && tag <= heute)
    ),
  ].sort();
  const am = zahltage.find((tag) => offenAm(p.forderungen, p.zahlungen, tag, seit) <= 0.005) ?? null;
  return { ausgeglichen: true, ausgeglichenAm: am };
}
