// Empfängeranschrift der Schreiben, die Claude erstellt (17.12.2026) — dieselbe Auswahl wie in der App
// (_shared/korrespondenzanschrift.ts): Korrespondenzanschrift am Briefdatum, sonst die Mietsache; nach dem Auszug ohne
// neue Anschrift ein deutlicher Hinweis. Bis dahin zerlegten Server und Dialoge den Freitext des Objekts am Komma.

import {
  KORRESPONDENZ_SPALTEN,
  KORRESPONDENZ_TABELLE,
  ermittleEmpfaengeranschrift,
  FEHLT_HINWEIS_ANFANG,
  quelleText,
  type Empfaengeranschrift,
  type Korrespondenzanschrift,
} from '../_shared/korrespondenzanschrift.ts';
import { objektAdresseZeilen } from '../_shared/nebenkostenBerechnung.ts';
import { getVertragsende } from '../_shared/mietkonto.ts';
import { alleZeilen, Fachfehler, type Kontext } from './werkzeug.ts';

/** Korrespondenzanschriften der genannten Mieter, seitenweise und in Blöcken (lange ID-Listen sprengen die URL) */
export async function ladeKorrespondenzanschriften(ctx: Kontext, mieterIds: readonly string[]): Promise<Korrespondenzanschrift[]> {
  const ids = [...new Set(mieterIds.filter(Boolean))];
  const alle: Korrespondenzanschrift[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const block = ids.slice(i, i + 100);
    alle.push(
      ...(await alleZeilen<Korrespondenzanschrift>(
        (von, bis) =>
          ctx.db
            .from(KORRESPONDENZ_TABELLE)
            .select(KORRESPONDENZ_SPALTEN)
            .in('mieter_id', block)
            .order('gueltig_ab', { ascending: false })
            .order('id')
            .range(von, bis),
        'Korrespondenzanschriften',
      )),
    );
  }
  return alle;
}

export interface AnschriftWahl {
  /** Zeilen unter den Namen im Anschriftfeld */
  zeilen: string[];
  /** Auswahl nach den Regeln — auch, wenn der Nutzer eine abweichende Anschrift angegeben hat */
  herkunft: Empfaengeranschrift;
  /** Der Nutzer hat für dieses Schreiben eine Anschrift angegeben (anschrift_strasse/anschrift_plz_ort) */
  angegeben: boolean;
}

const text = (wert: unknown): string => (typeof wert === 'string' ? wert.trim() : '');

/**
 * Wählt die Anschrift eines Schreibens. Gibt der Nutzer eine abweichende an, gilt sie (beide Teile Pflicht — bis
 * 17.12.2026 wurde ein fehlender Teil still mit der Mietsache aufgefüllt, eine halbe Anschrift).
 */
export function waehleAnschrift(
  e: {
    mieter: ReadonlyArray<{ id: string; name: string }>;
    anschriften: readonly Korrespondenzanschrift[];
    objekt: { adresse?: string | null; strasse?: string | null; hausnummer?: string | null; plz?: string | null; ort?: string | null } | null;
    vertrag: { id?: string | null; start_datum?: string | null; ende_datum?: string | null; kuendigungsdatum?: string | null; neue_anschrift?: string | null };
    stichtag: string;
  },
  eingabe: { anschrift_strasse?: unknown; anschrift_plz_ort?: unknown },
): AnschriftWahl {
  const herkunft = ermittleEmpfaengeranschrift({
    vertragId: e.vertrag.id ?? null,
    vertragStart: e.vertrag.start_datum ?? null,
    mieter: e.mieter,
    anschriften: e.anschriften,
    mietsache: e.objekt ? objektAdresseZeilen(e.objekt) : [],
    vertragsende: getVertragsende(e.vertrag),
    altAnschrift: e.vertrag.neue_anschrift,
    stichtag: e.stichtag,
  });
  const strasse = text(eingabe.anschrift_strasse);
  const plzOrt = text(eingabe.anschrift_plz_ort);
  if (strasse || plzOrt) {
    if (!strasse || !plzOrt) {
      throw new Fachfehler('Für eine abweichende Anschrift bitte beides angeben: anschrift_strasse und anschrift_plz_ort.');
    }
    return { zeilen: [strasse, plzOrt], herkunft, angegeben: true };
  }
  if (herkunft.zeilen.length === 0) {
    throw new Fachfehler(
      'Für das Schreiben ist keine Anschrift bekannt. Bitte mit korrespondenzanschrift_hinterlegen hinterlegen oder ' +
        'anschrift_strasse und anschrift_plz_ort angeben.',
    );
  }
  return { zeilen: herkunft.zeilen, herkunft, angegeben: false };
}

/** Was Vorschau und Ablage über die Anschrift sagen — Claude gibt es dem Nutzer weiter */
export function anschriftAngaben(w: AnschriftWahl): {
  anschrift: string;
  anschrift_herkunft: string;
  anschrift_hinweise: string[];
  neue_anschrift_fehlt: boolean;
} {
  return {
    anschrift: w.zeilen.join(', '),
    anschrift_herkunft: w.angegeben ? 'für dieses Schreiben angegeben' : quelleText(w.herkunft),
    // Eine angegebene Anschrift löst „fehlt“ auf; die übrigen Hinweise (Mitmieter, künftige Anschrift) bleiben
    anschrift_hinweise: w.angegeben ? w.herkunft.hinweise.filter((h) => !h.startsWith(FEHLT_HINWEIS_ANFANG)) : w.herkunft.hinweise,
    neue_anschrift_fehlt: !w.angegeben && w.herkunft.fehlt,
  };
}
