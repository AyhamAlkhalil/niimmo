/**
 * Zahlung aufteilen — die eine fachliche Regel für App und Claude (17.12.2026).
 *
 * Bis dahin gab es zwei getrennte Wege: `PaymentSplitModal` teilte nur Zahlungen eines Vertrags in Teilzahlungen
 * desselben Vertrags (clientseitig: einfügen, dann löschen, mit Rücknahme), und `NebenkostenSplitDialog` verteilte eine
 * schon einem Objekt zugeordnete Ausgabe auf Kostenarten. Eine Rechnung der Stadtwerke für drei Objekte ließ sich so nur
 * über Umwege abbilden: erst einem Objekt zuordnen, dann in Schritt 1 der Betriebskostenabrechnung verteilen — ein
 * zweites Objekt ging gar nicht. Kunde (17.12.2026): „Zahlung unmittelbar nach dem Import aufteilen, ohne vorherige
 * Objekt- oder Betriebskostenzuordnung; Dashboard und KI-Agent verwenden dieselbe Logik.“
 *
 * Modell: Eine Aufteilung ersetzt den Bankumsatz durch Teilzahlungen (Zeilen in `zahlungen` mit `aufteilung_id`), deren
 * Summe auf den Cent dem Umsatz entspricht. Jede Teilzahlung ist eine gewöhnliche Zahlung (Vertrag ODER Objekt ODER
 * ohne Bezug, Kategorie, Monat) und trägt optional einen Beleg und Kostenpositionen (Kostenart, Leistungszeitraum,
 * Betrag) für die Betriebskostenabrechnung. Der Bankumsatz selbst bleibt vollständig in `zahlungen_aufteilungen.original`
 * stehen und kommt beim Aufheben mit seiner ursprünglichen ID zurück. Alle Leser (Mietkonto, Auswertungen, Abrechnung)
 * sehen nur Teilzahlungen — nie Umsatz und Teile zugleich.
 *
 * Geschrieben wird nur über die DB-Funktionen `zahlung_aufteilung_speichern` / `zahlung_aufteilung_aufheben` (eine
 * Transaktion, Migration 20261217100000); `zahlung_aufteilung_pruefen` sagt vorher, was entfällt und welche schon
 * erstellten Abrechnungen berührt sind. Diese Datei prüft dieselben Regeln vorab für die Oberfläche und Claude und
 * baut die Eingabe der DB-Funktionen. Ohne Importe außer _shared, damit Deno und Vitest sie laden.
 */
import { findeKategorieNachId, findeKategorieNachName } from './nebenkostenKategorien.ts';

export const MAX_TEILE = 50;
export const MAX_KOSTENPOSITIONEN_JE_TEIL = 20;
/** Wie die DB-Funktion: Beträge ab einer Milliarde sind ein Eingabefehler */
export const MAX_BETRAG = 1_000_000_000;
export const MAX_NOTIZ = 500;
export const MAX_BEZEICHNUNG = 200;

/** Kategorien, die an einen Mietvertrag gehören (oder noch ohne Bezug sind) — nie an ein Objekt */
export const VERTRAGS_KATEGORIEN = ['Miete', 'Mietkaution', 'Rücklastschrift', 'Betriebskostenabrechnung'] as const;
/** Kategorien mit Objektbezug (oder noch ohne Bezug) — nie an einem Vertrag (wie PaymentKategorieEditor) */
export const OBJEKT_KATEGORIEN = ['Nebenkosten', 'Nichtmiete'] as const;
export const TEIL_KATEGORIEN = [...VERTRAGS_KATEGORIEN, ...OBJEKT_KATEGORIEN, 'Ignorieren'] as const;
export type TeilKategorie = (typeof TEIL_KATEGORIEN)[number];

export type Ziel = 'vertrag' | 'objekt' | 'ohne';

/** Neue Nebenkostenart, die die DB-Funktion am Objekt anlegt, wenn es sie dort noch nicht gibt */
export interface NeueKostenart {
  name: string;
  ist_umlagefaehig: boolean;
  verteilerschluessel_art: string | null;
}

export interface Kostenanteil {
  /** Bleibt beim Bearbeiten gleich — so behält eine unveränderte Position ihre Anteile einer erstellten Abrechnung */
  id: string;
  /** Vorhandene Nebenkostenart am Objekt des Teils … */
  nebenkostenart_id: string | null;
  /** … oder eine, die angelegt wird (genau eines von beiden) */
  neue_kostenart?: NeueKostenart | null;
  /** Ohne Vorzeichen; gespeichert wird wie im Bestand mit umgekehrtem Vorzeichen der Zahlung */
  betrag: number;
  zeitraum_von: string;
  zeitraum_bis: string;
  bezeichnung?: string | null;
}

export interface Teil {
  /** ID der Teilzahlung in `zahlungen` (beim Bearbeiten die vorhandene) */
  id: string;
  /** Mit Vorzeichen wie der Bankumsatz */
  betrag: number;
  mietvertrag_id: string | null;
  immobilie_id: string | null;
  kategorie: TeilKategorie | string;
  /** JJJJ-MM */
  zugeordneter_monat: string | null;
  notiz?: string | null;
  beleg_dokument_id?: string | null;
  kostenpositionen: Kostenanteil[];
}

// ---------- Beträge ----------

/** Betrag in ganzen Cent; NaN bleibt NaN */
export function inCent(betrag: number): number {
  return Math.round(Number(betrag) * 100);
}

/** Hat der Betrag höchstens zwei Nachkommastellen? (1,005 € ist kein Bankbetrag) */
export function istCentBetrag(betrag: number): boolean {
  const n = Number(betrag);
  return Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
}

export function summeTeile(teile: readonly Pick<Teil, 'betrag'>[]): number {
  return teile.reduce((s, t) => s + (Number.isFinite(Number(t.betrag)) ? inCent(t.betrag) : 0), 0) / 100;
}

/** Was noch zu verteilen ist (mit Vorzeichen des Umsatzes): 0 heißt fertig */
export function restBetrag(original: number, teile: readonly Pick<Teil, 'betrag'>[]): number {
  return (inCent(original) - inCent(summeTeile(teile))) / 100;
}

/** Was von einem Teil noch keiner Kostenart zugeordnet ist (ohne Vorzeichen) */
export function kostenRest(teil: Pick<Teil, 'betrag' | 'kostenpositionen'>): number {
  const verteilt = teil.kostenpositionen.reduce((s, k) => s + (Number.isFinite(Number(k.betrag)) ? inCent(k.betrag) : 0), 0);
  return (Math.abs(inCent(teil.betrag)) - verteilt) / 100;
}

/** Vorzeichen der Kostenposition: Ausgabe (Buchung negativ) als positive Kosten, Gutschrift negativ (nebenkostenGutschrift.ts) */
export function kostenVorzeichen(teilBetrag: number): 1 | -1 {
  return Number(teilBetrag) > 0 ? -1 : 1;
}

// ---------- Ziel und Kategorie ----------

export function zielDesTeils(teil: Pick<Teil, 'mietvertrag_id' | 'immobilie_id'>): Ziel {
  if (teil.mietvertrag_id) return 'vertrag';
  if (teil.immobilie_id) return 'objekt';
  return 'ohne';
}

export function istVertragsKategorie(kategorie: string | null | undefined): boolean {
  return (VERTRAGS_KATEGORIEN as readonly string[]).includes(kategorie ?? '');
}

export function istObjektKategorie(kategorie: string | null | undefined): boolean {
  return (OBJEKT_KATEGORIEN as readonly string[]).includes(kategorie ?? '');
}

/** Kategorien, die zu einem Ziel passen (Auswahl in der Oberfläche, Prüfung hier und in SQL) */
export function erlaubteKategorien(ziel: Ziel): TeilKategorie[] {
  if (ziel === 'vertrag') return [...VERTRAGS_KATEGORIEN];
  if (ziel === 'objekt') return [...OBJEKT_KATEGORIEN, 'Ignorieren'];
  return [...TEIL_KATEGORIEN];
}

/**
 * Darf ein Teil Kostenpositionen tragen? Wie Schritt 1 der Abrechnung (istZuordenbareZahlung) und die Umbuchungssperre:
 * nur mit Objekt, eine Ausgabe unter Nebenkosten oder Nichtmiete, eine Gutschrift nur unter Nebenkosten.
 */
export function kostenartenMoeglich(teil: Pick<Teil, 'immobilie_id' | 'mietvertrag_id' | 'kategorie' | 'betrag'>): boolean {
  if (!teil.immobilie_id || teil.mietvertrag_id) return false;
  if (teil.kategorie === 'Nebenkosten') return true;
  return teil.kategorie === 'Nichtmiete' && Number(teil.betrag) < 0;
}

/**
 * Teil auf ein neues Ziel setzen. Die Kategorie folgt, wenn sie nicht mehr passt: am Vertrag wird aus einer
 * Objektkategorie Miete (wie kategorieBeiVertragszuordnung), am Objekt aus einer Vertragskategorie Nichtmiete bzw. bei
 * einem Eingang Nebenkosten. Kostenpositionen gibt es nur am Objekt.
 */
export function mitZiel(teil: Teil, ziel: Ziel, id: string | null): Teil {
  const neu: Teil = {
    ...teil,
    mietvertrag_id: ziel === 'vertrag' ? id : null,
    immobilie_id: ziel === 'objekt' ? id : null,
  };
  if (!erlaubteKategorien(ziel).includes(neu.kategorie as TeilKategorie)) {
    neu.kategorie = ziel === 'vertrag' ? 'Miete' : Number(teil.betrag) > 0 ? 'Nebenkosten' : 'Nichtmiete';
  }
  // Eine Position gehört zur Nebenkostenart eines Objekts: wechselt das Objekt, passt sie nicht mehr
  if (!kostenartenMoeglich(neu) || neu.immobilie_id !== teil.immobilie_id) neu.kostenpositionen = [];
  return neu;
}

/**
 * Kategorie wechseln. Wie der Kategorie-Editor (PaymentKategorieEditor.tsx): eine Objektkategorie hängt den Teil an das
 * Objekt seines Vertrags (`objektDesVertrags`), Ignorieren löst den Vertragsbezug; eine Vertragskategorie löst den
 * Objektbezug.
 */
export function mitKategorie(teil: Teil, kategorie: TeilKategorie, objektDesVertrags: string | null = null): Teil {
  const neu: Teil = { ...teil, kategorie };
  if (istObjektKategorie(kategorie) && teil.mietvertrag_id) {
    neu.mietvertrag_id = null;
    neu.immobilie_id = objektDesVertrags;
  } else if (kategorie === 'Ignorieren') {
    neu.mietvertrag_id = null;
  } else if (istVertragsKategorie(kategorie)) {
    neu.immobilie_id = null;
  }
  if (!kostenartenMoeglich(neu) || neu.immobilie_id !== teil.immobilie_id) neu.kostenpositionen = [];
  return neu;
}

// ---------- Prüfung ----------

const MONAT = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATUM = /^\d{4}-\d{2}-\d{2}$/;

/** Gültiger Kalendertag JJJJ-MM-TT (2025-02-30 nicht), wie zahlung_aufteilung_datum der Datenbank */
export function istDatum(text: string | null | undefined): boolean {
  if (!text || !DATUM.test(text)) return false;
  const [j, m, t] = text.split('-').map(Number);
  const d = new Date(Date.UTC(j, m - 1, t));
  return d.getUTCFullYear() === j && d.getUTCMonth() === m - 1 && d.getUTCDate() === t;
}

export interface Pruefoptionen {
  /** Es wird eine bestehende Aufteilung bearbeitet: dann mindestens zwei Teile (sonst aufheben) */
  bearbeiten: boolean;
}

/**
 * Alle Fehler der Eingabe, in derselben Reihenfolge und mit denselben Regeln wie `zahlung_aufteilung_pruefen` in SQL
 * (die Datenbank prüft zusätzlich, was nur sie weiß: Vertrag, Objekt, Kostenart, Beleg, Abrechnungen, Version).
 * Leer heißt: speicherbar.
 */
export function pruefeTeile(original: number, teile: readonly Teil[], optionen: Pruefoptionen): string[] {
  const fehler: string[] = [];
  const o = Number(original);
  if (!Number.isFinite(o) || o === 0) return ['Eine Zahlung über 0 € lässt sich nicht aufteilen.'];
  if (teile.length === 0) return ['Mindestens eine Zuordnung angeben.'];
  if (optionen.bearbeiten && teile.length < 2) {
    fehler.push('Eine Aufteilung hat mindestens zwei Teile. Zum Zusammenführen die Aufteilung aufheben.');
  }
  if (teile.length > MAX_TEILE) fehler.push(`Höchstens ${MAX_TEILE} Teile.`);
  const ids = new Set<string>();
  const kpIds = new Set<string>();

  teile.forEach((t, i) => {
    const nr = `Teil ${i + 1}`;
    if (!t.id) fehler.push(`${nr}: ohne Kennung.`);
    else if (ids.has(t.id)) fehler.push(`${nr}: doppelte Kennung.`);
    else ids.add(t.id);

    const b = Number(t.betrag);
    if (!Number.isFinite(b) || b === 0) fehler.push(`${nr}: Betrag fehlt oder ist 0.`);
    else if (Math.abs(b) >= MAX_BETRAG) fehler.push(`${nr}: Betrag zu groß.`);
    else if (!istCentBetrag(b)) fehler.push(`${nr}: Betrag mit mehr als zwei Nachkommastellen.`);
    else if (Math.sign(b) !== Math.sign(o)) {
      fehler.push(`${nr}: Der Betrag muss wie die Zahlung ${o < 0 ? 'negativ (Ausgang)' : 'positiv (Eingang)'} sein.`);
    }

    if (t.mietvertrag_id && t.immobilie_id) fehler.push(`${nr}: entweder Vertrag oder Objekt, nicht beides.`);
    if (!(TEIL_KATEGORIEN as readonly string[]).includes(t.kategorie)) fehler.push(`${nr}: Kategorie fehlt oder ist unbekannt.`);
    else if (t.mietvertrag_id && !istVertragsKategorie(t.kategorie)) {
      fehler.push(`${nr}: „${t.kategorie}“ gehört nicht an einen Mietvertrag.`);
    } else if (t.immobilie_id && istVertragsKategorie(t.kategorie)) {
      fehler.push(`${nr}: „${t.kategorie}“ gehört an einen Mietvertrag, nicht an ein Objekt.`);
    }
    if (t.zugeordneter_monat && !MONAT.test(t.zugeordneter_monat)) fehler.push(`${nr}: Monat im Format JJJJ-MM angeben.`);
    if ((t.notiz ?? '').length > MAX_NOTIZ) fehler.push(`${nr}: Notiz höchstens ${MAX_NOTIZ} Zeichen.`);

    if (t.kostenpositionen.length > 0) {
      if (!kostenartenMoeglich(t)) {
        fehler.push(
          `${nr}: Kostenarten nur für eine Ausgabe (Nebenkosten oder Nichtmiete) oder eine Gutschrift (Nebenkosten) mit Objekt.`,
        );
      }
      if (t.kostenpositionen.length > MAX_KOSTENPOSITIONEN_JE_TEIL) fehler.push(`${nr}: höchstens ${MAX_KOSTENPOSITIONEN_JE_TEIL} Kostenarten.`);
      t.kostenpositionen.forEach((k, j) => {
        const kn = `${nr}, Kostenart ${j + 1}`;
        if (!k.id) fehler.push(`${kn}: ohne Kennung.`);
        else if (kpIds.has(k.id)) fehler.push(`${kn}: doppelte Kennung.`);
        else kpIds.add(k.id);
        const kb = Number(k.betrag);
        if (!Number.isFinite(kb) || kb <= 0) fehler.push(`${kn}: Betrag ohne Vorzeichen und größer 0 angeben.`);
        else if (kb >= MAX_BETRAG) fehler.push(`${kn}: Betrag zu groß.`);
        else if (!istCentBetrag(kb)) fehler.push(`${kn}: Betrag mit mehr als zwei Nachkommastellen.`);
        if (!k.nebenkostenart_id && !k.neue_kostenart?.name?.trim()) fehler.push(`${kn}: Kostenart fehlt.`);
        if ((k.bezeichnung ?? '').length > MAX_BEZEICHNUNG) fehler.push(`${kn}: Bezeichnung höchstens ${MAX_BEZEICHNUNG} Zeichen.`);
        if (!istDatum(k.zeitraum_von) || !istDatum(k.zeitraum_bis)) {
          fehler.push(`${kn}: Leistungszeitraum fehlt oder ist kein gültiges Datum.`);
        } else if (k.zeitraum_bis < k.zeitraum_von) fehler.push(`${kn}: Der Zeitraum endet vor seinem Beginn.`);
      });
      if (Number.isFinite(b) && kostenRest(t) < 0) {
        fehler.push(`${nr}: Den Kostenarten ist mehr zugeordnet als der Teilbetrag (${(-kostenRest(t)).toFixed(2)} € zu viel).`);
      }
    }
  });

  const rest = restBetrag(o, teile);
  if (rest !== 0 && fehler.length === 0) {
    fehler.push(
      `Die Teile ergeben ${summeTeile(teile).toFixed(2)} €, die Zahlung lautet auf ${o.toFixed(2)} € ` +
        // „fehlen“ heißt: die Teile erreichen den Umsatz dem Betrag nach nicht — auch bei einem Ausgang (negativ)
        `(${Math.abs(summeTeile(teile)) < Math.abs(o) ? 'fehlen' : 'zu viel'}: ${Math.abs(rest).toFixed(2)} €).`,
    );
  }
  return fehler;
}

// ---------- Vorbelegung ----------

export interface ZahlungFuerAufteilung {
  id: string;
  betrag: number;
  mietvertrag_id: string | null;
  immobilie_id: string | null;
  kategorie: string | null;
  zugeordneter_monat: string | null;
  buchungsdatum: string | null;
  notiz?: string | null;
  beleg_dokument_id?: string | null;
}

export interface KostenpositionBestand {
  id: string;
  zahlung_id: string | null;
  nebenkostenart_id: string | null;
  gesamtbetrag: number;
  zeitraum_von: string;
  zeitraum_bis: string;
  bezeichnung: string | null;
}

/** Teil aus einer vorhandenen Zahlung samt ihrer Kostenpositionen (Bearbeiten, oder Ausgangszeile einer neuen Aufteilung) */
export function teilAusZahlung(z: ZahlungFuerAufteilung, positionen: readonly KostenpositionBestand[]): Teil {
  const kategorie = (TEIL_KATEGORIEN as readonly string[]).includes(z.kategorie ?? '')
    ? (z.kategorie as TeilKategorie)
    : z.mietvertrag_id
      ? 'Miete'
      : Number(z.betrag) > 0
        ? 'Nebenkosten'
        : 'Nichtmiete';
  let teil: Teil = {
    id: z.id,
    betrag: Number(z.betrag),
    // Entweder-oder (CLAUDE.md Regel 5): ein Altbestand mit beidem behält den Vertrag
    mietvertrag_id: z.mietvertrag_id,
    immobilie_id: z.mietvertrag_id ? null : z.immobilie_id,
    kategorie,
    zugeordneter_monat: z.zugeordneter_monat ? z.zugeordneter_monat.slice(0, 7) : (z.buchungsdatum ?? '').slice(0, 7) || null,
    notiz: z.notiz ?? null,
    beleg_dokument_id: z.beleg_dokument_id ?? null,
    kostenpositionen: positionen
      .filter((p) => p.zahlung_id === z.id)
      .map((p) => ({
        id: p.id,
        nebenkostenart_id: p.nebenkostenart_id,
        neue_kostenart: null,
        betrag: Math.abs(Number(p.gesamtbetrag)),
        zeitraum_von: p.zeitraum_von,
        zeitraum_bis: p.zeitraum_bis,
        bezeichnung: p.bezeichnung,
      })),
  };
  // Alte Aufteilungen (vor 17.12.2026) erlaubten „Ignorieren“ am Vertrag; die Regel gilt jetzt für jede Zahlung
  if (teil.mietvertrag_id && !istVertragsKategorie(teil.kategorie)) {
    teil = { ...teil, mietvertrag_id: null, immobilie_id: null };
  }
  return teil;
}

/**
 * Was teilAusZahlung an der gespeicherten Zuordnung nicht übernimmt, weil sie nicht zur Kategorie passt (z. B.
 * „Ignorieren“ am Vertrag; am 19.12.2026 93 Zahlungen). App und Claude sagen es, statt es still entfallen zu lassen.
 */
export function entfallendeZuordnungen(
  gespeichert: readonly Pick<ZahlungFuerAufteilung, 'mietvertrag_id' | 'immobilie_id' | 'kategorie'>[],
  teile: readonly Teil[],
): string[] {
  return gespeichert.flatMap((z, i) => {
    const t = teile[i];
    if ((z.mietvertrag_id ?? null) === (t.mietvertrag_id ?? null) && (z.immobilie_id ?? null) === (t.immobilie_id ?? null)) return [];
    const nr = gespeichert.length > 1 ? `Teil ${i + 1}: ` : '';
    return [`${nr}Die bisherige Zuordnung an ${z.mietvertrag_id ? 'den Vertrag' : 'das Objekt'} passt nicht zur Kategorie „${z.kategorie ?? 'ohne'}“ und entfällt beim Speichern.`];
  });
}

/**
 * Teil für den noch offenen Rest (mit Vorzeichen des Umsatzes), Ziel und Kategorie wie der letzte Teil — so ist eine
 * Sammelzahlung mehrerer Monate desselben Vertrags mit zwei Klicks verteilt.
 */
export function restTeil(id: string, original: number, teile: readonly Teil[]): Teil {
  const vorlage = teile[teile.length - 1];
  return {
    id,
    betrag: restBetrag(original, teile),
    mietvertrag_id: vorlage?.mietvertrag_id ?? null,
    immobilie_id: vorlage?.immobilie_id ?? null,
    kategorie: vorlage?.kategorie ?? (original > 0 ? 'Miete' : 'Nichtmiete'),
    zugeordneter_monat: vorlage?.zugeordneter_monat ?? null,
    notiz: null,
    beleg_dokument_id: null,
    kostenpositionen: [],
  };
}

// ---------- Kostenart ----------

/**
 * Nebenkostenart eines Objekts zu einer Kostenart (BetrKV-ID wie „wasserversorgung“ oder Name): die vorhandene Art
 * (Vergleich über die zentrale Namenszuordnung, wie findeOderErstelleNebenkostenart) oder eine neue mit dem
 * Verteilerschlüssel der Kundenvorgabe, die die DB-Funktion beim Speichern anlegt. `null`, wenn die Kostenart unbekannt
 * ist.
 */
export function kostenartFuerObjekt(
  eingabe: string,
  artenDesObjekts: readonly { id: string; name: string }[],
): { nebenkostenart_id: string | null; neue_kostenart: NeueKostenart | null; name: string } | null {
  const text = eingabe.trim();
  const direkt = artenDesObjekts.find((a) => a.id === text);
  if (direkt) return { nebenkostenart_id: direkt.id, neue_kostenart: null, name: direkt.name };
  const kategorie = findeKategorieNachId(text) ?? findeKategorieNachName(text);
  if (!kategorie) {
    // Eigene Art des Objekts (kein BetrKV-Name): genauer Namensvergleich
    const eigen = artenDesObjekts.find((a) => a.name.trim().toLowerCase() === text.toLowerCase());
    return eigen ? { nebenkostenart_id: eigen.id, neue_kostenart: null, name: eigen.name } : null;
  }
  const vorhanden = artenDesObjekts.find((a) => findeKategorieNachName(a.name)?.id === kategorie.id);
  if (vorhanden) return { nebenkostenart_id: vorhanden.id, neue_kostenart: null, name: vorhanden.name };
  return {
    nebenkostenart_id: null,
    neue_kostenart: { name: kategorie.name, ist_umlagefaehig: kategorie.umlagefaehig, verteilerschluessel_art: kategorie.schluessel },
    name: kategorie.name,
  };
}

// ---------- Eingabe der DB-Funktionen ----------

/** Eingabe für zahlung_aufteilung_pruefen / _speichern: Cent-genau, leere Texte als null, feste Feldreihenfolge */
export function teileFuerDatenbank(teile: readonly Teil[]): Record<string, unknown>[] {
  return teile.map((t) => ({
    id: t.id,
    betrag: inCent(t.betrag) / 100,
    mietvertrag_id: t.mietvertrag_id || null,
    immobilie_id: t.immobilie_id || null,
    kategorie: t.kategorie,
    zugeordneter_monat: t.zugeordneter_monat || null,
    notiz: t.notiz?.trim() || null,
    beleg_dokument_id: t.beleg_dokument_id || null,
    kostenpositionen: t.kostenpositionen.map((k) => ({
      id: k.id,
      nebenkostenart_id: k.nebenkostenart_id || null,
      neue_kostenart: k.nebenkostenart_id ? null : (k.neue_kostenart ?? null),
      betrag: inCent(k.betrag) / 100,
      zeitraum_von: k.zeitraum_von,
      zeitraum_bis: k.zeitraum_bis,
      bezeichnung: k.bezeichnung?.trim() || null,
    })),
  }));
}

// ---------- Ergebnis der Prüfung in der Datenbank ----------

export interface BetroffeneAbrechnung {
  abrechnung_id: string;
  mietvertrag_id: string;
  objekt_id: string;
  abrechnungsjahr: number;
  /** erstellt | versandt | mitgeteilt */
  stand: string;
}

export interface Auswertung {
  /** neu | bearbeiten | aufheben */
  modus: 'neu' | 'bearbeiten' | 'aufheben';
  aufteilung_id: string | null;
  version: number | null;
  original: {
    zahlung_id: string;
    betrag: number;
    buchungsdatum: string;
    empfaengername: string | null;
    verwendungszweck: string | null;
  };
  /** Zeilen in `zahlungen`, die ersetzt werden */
  bisherige_zahlungen: { id: string; betrag: number; kategorie: string | null; mietvertrag_id: string | null; immobilie_id: string | null }[];
  /** Kostenpositionen, die entfallen oder sich für die Abrechnung ändern */
  geaenderte_kostenpositionen: {
    id: string;
    objekt_id: string;
    /** Vorzeichen wie in kostenpositionen (Ausgabe positiv) */
    betrag: number;
    zeitraum_von: string;
    zeitraum_bis: string;
    kostenart: string | null;
    /** entfällt (alte Fassung) | neu (neue Fassung) */
    aenderung: 'entfällt' | 'neu';
  }[];
  betroffene_abrechnungen: BetroffeneAbrechnung[];
  /** Zeilen, die beim Speichern wegfallen (der Bankumsatz beim Aufteilen, entfernte Teile beim Bearbeiten) */
  entfallende_zahlungen: string[];
  /** Verrechnungsmonat für Teile ohne eigenen (der des Bankumsatzes) */
  monat_vorgabe: string | null;
  /** Teilzahlungen, deren Betrag schon in eine Abrechnung oder ein Darlehen eingeflossen ist und nicht ersetzt werden kann */
  sperren: string[];
  fehler: string[];
  /** Dieselbe Aufteilung ist schon gespeichert (wiederholter Aufruf) */
  unveraendert: boolean;
}

export const STAND_TEXT: Record<string, string> = {
  erstellt: 'als PDF erstellt',
  versandt: 'versandt',
  mitgeteilt: 'dem Mieter mitgeteilt',
};

/** Hinweis für Oberfläche und Claude: welche Abrechnungen schon erstellt sind und deshalb bestätigt werden müssen */
export function abrechnungsHinweis(abrechnungen: readonly BetroffeneAbrechnung[]): string | null {
  if (abrechnungen.length === 0) return null;
  const jahre = [...new Set(abrechnungen.map((a) => a.abrechnungsjahr))].sort().join(', ');
  const anfang =
    abrechnungen.length === 1
      ? `Die Änderung berührt eine Betriebskostenabrechnung (${jahre}), die schon erstellt oder verschickt ist. Sie wird nicht `
      : `Die Änderung berührt ${abrechnungen.length} Betriebskostenabrechnungen (${jahre}), die schon erstellt oder verschickt sind. Sie werden nicht `;
  return (
    `${anfang}automatisch geändert: Ihr Saldo beruht auf den bisherigen Kosten. Nach dem Speichern die Abrechnung prüfen und ` +
    'bei Bedarf neu erstellen bzw. eine Korrektur mitteilen.'
  );
}
