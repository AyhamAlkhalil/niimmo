// Die VPI-Reihe des Statistischen Bundesamts, gelesen von fetch-marktdaten (Deno) und getestet mit Vitest.
// Ohne Importe, damit Vite und Deno die Datei gleich laden.

/** Ab diesem Monat speichert fetch-marktdaten die Reihe (wie VPI_FRUEHESTER_MONAT der Korrektur auf der Startseite). */
export const VPI_REIHE_AB = '2000-01';

/**
 * Plausible Indexstände. Seit 2000 lag der VPI (2020 = 100) zwischen 75 und 127; auch nach einer Umstellung des
 * Basisjahrs bleibt er weit innerhalb. Ein Wert außerhalb heißt: Das Format der Datei hat sich geändert.
 */
export const VPI_PLAUSIBEL = { min: 20, max: 500 } as const;

export interface VpiMonatswert {
  /** JJJJ-MM */
  monat: string;
  /** Indexstand, eine Nachkommastelle */
  wert: number;
}

export interface VpiReihe {
  /** Basisjahr der Reihe (heute 2020 = 100), aus der Kopfzeile; null, wenn sie es nicht nennt */
  basisjahr: number | null;
  /** aufsteigend nach Monat, je Monat ein Wert */
  werte: VpiMonatswert[];
}

/**
 * Liest die Open-Data-Datei „Verbraucherpreisindex, Gesamtindex“ von Destatis: Semikolon, Dezimalkomma, Datum
 * TT/MM/JJJJ in der ersten, Originalwert in der zweiten Spalte („Originalwert, 2020=100“), Reihe ab 03/1997.
 *
 * Bis zum 30.11.2026 übernahm fetch-marktdaten nur die letzte Zeile: In marktdaten standen die Monate ab 02/2026,
 * August 2026 fehlte. Eine Indexmiete rechnet aber vom Stand bei Mietbeginn oder letzter Anpassung (Schreiben des
 * Kunden vom 20.04.2026: Dezember 2022 und April 2023) — dafür braucht es die ganze Reihe.
 */
export function leseVpiReihe(csv: string, ab: string = VPI_REIHE_AB): VpiReihe {
  const zeilen = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const kopf = zeilen.find((z) => /Originalwert/i.test(z)) ?? '';
  const basis = /Originalwert,\s*(\d{4})\s*=\s*100/i.exec(kopf);
  const jeMonat = new Map<string, number>();
  for (const zeile of zeilen) {
    const [datum = '', original = ''] = zeile.split(';').map((teil) => teil.trim());
    const treffer = /^01\/(0[1-9]|1[0-2])\/(\d{4})$/.exec(datum);
    // „.“ oder „...“ steht für einen fehlenden Wert
    if (!treffer || !/^\d+(,\d+)?$/.test(original)) continue;
    const monat = `${treffer[2]}-${treffer[1]}`;
    const wert = Number(original.replace(',', '.'));
    if (monat < ab || !(wert >= VPI_PLAUSIBEL.min && wert <= VPI_PLAUSIBEL.max)) continue;
    jeMonat.set(monat, wert);
  }
  const werte = [...jeMonat.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([monat, wert]) => ({ monat, wert }));
  return { basisjahr: basis ? Number(basis[1]) : null, werte };
}

/** Quelle, wie sie in marktdaten.quelle steht; das Basisjahr liest die App für den Hinweis unter dem Rechner. */
export function vpiQuelle(basisjahr: number | null): string {
  return `Destatis Open Data (VPI Gesamtindex, ${basisjahr ?? 2020}=100)`;
}
