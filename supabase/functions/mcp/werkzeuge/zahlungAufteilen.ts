// MCP-Werkzeuge: Zahlung aufteilen (17.12.2026).
//
// Kunde: „Der KI-Agent erkennt Sammelzahlungen teilweise, kann sie aber nicht aufteilen … soll Rechnungen und
// Zahlungsavise auswerten, Teilbeträge ermitteln, Zuordnungen vorschlagen und nach der Freigabe selbst durchführen.“
//
// Dieselbe Logik wie der Dialog der App (ZahlungAufteilenDialog): Regeln in _shared/zahlungAufteilen.ts, geschrieben
// wird nur über die DB-Funktionen zahlung_aufteilung_speichern / _aufheben (eine Transaktion, Migration
// 20261217100000; sie prüfen auch das Recht zahlungen_aufteilen). Ablauf wie beim Versand: Vorschau mit Freigabe-Code,
// dem Nutzer zeigen, erst nach seinem Ja ausführen. Bankdaten gehen nicht hinaus (IBAN nie, Freitext über ohneIban).

import {
  abrechnungsHinweis,
  type Auswertung,
  entfallendeZuordnungen,
  kostenartFuerObjekt,
  MAX_KOSTENPOSITIONEN_JE_TEIL,
  MAX_TEILE,
  pruefeTeile,
  type Teil,
  TEIL_KATEGORIEN,
  teileFuerDatenbank,
  teilAusZahlung,
} from '../../_shared/zahlungAufteilen.ts';
import { DATUM_FELD, ID, MONAT_FELD, objekt, type Schema, TEXT } from '../eingabe.ts';
import { IMMOBILIE_SPALTEN, type ImmobilieZeile, inBloecken, ladeVertragsmieter, objektName } from '../daten.ts';
import {
  alleZeilen,
  cent,
  ergebnis,
  Fachfehler,
  type Kontext,
  NUR_ADMIN,
  ohneIban,
  pruefeKiRecht,
  schreibfehler,
  type Werkzeug,
} from '../werkzeug.ts';
import { freigabeCode } from './versand.ts';

// ---------- Daten der DB-Funktion zahlung_aufteilung_lesen ----------

interface KpGelesen {
  id: string;
  nebenkostenart_id: string | null;
  kostenart: string | null;
  betrag: number | string;
  gesamtbetrag: number | string;
  zeitraum_von: string;
  zeitraum_bis: string;
  bezeichnung: string | null;
  ist_umlagefaehig: boolean | null;
}

interface TeilGelesen {
  id: string;
  betrag: number | string;
  mietvertrag_id: string | null;
  immobilie_id: string | null;
  kategorie: string | null;
  zugeordneter_monat: string | null;
  notiz: string | null;
  beleg_dokument_id: string | null;
  kostenpositionen: KpGelesen[];
}

export interface Gelesen {
  modus: 'neu' | 'bearbeiten';
  aufteilung_id: string | null;
  version: number | null;
  kanal?: string | null;
  original: {
    zahlung_id: string | null;
    betrag: number | string;
    buchungsdatum: string;
    empfaengername: string | null;
    verwendungszweck: string | null;
    kategorie: string | null;
    mietvertrag_id: string | null;
    immobilie_id: string | null;
    zugeordneter_monat: string | null;
  };
  teile: TeilGelesen[];
}

async function lesen(ctx: Kontext, zahlungId: string): Promise<Gelesen> {
  const { data, error } = await ctx.db.rpc('zahlung_aufteilung_lesen', { p_zahlung_id: zahlungId });
  if (error) throw schreibfehler(error, 'Zahlung lesen');
  return data as Gelesen;
}

async function pruefen(ctx: Kontext, zahlungId: string, teile: Teil[] | null, version: number | null): Promise<Auswertung> {
  const { data, error } = await ctx.db.rpc('zahlung_aufteilung_pruefen', {
    p_zahlung_id: zahlungId,
    p_teile: teile ? teileFuerDatenbank(teile) : null,
    p_version: version,
  });
  if (error) throw schreibfehler(error, 'Aufteilung prüfen');
  return data as Auswertung;
}

/** Teile im Format der Fachlogik (wie aufteilungLesen der App) */
export function teileAusGelesen(g: Gelesen): Teil[] {
  return g.teile.map((z) =>
    teilAusZahlung(
      {
        id: z.id,
        betrag: Number(z.betrag),
        mietvertrag_id: z.mietvertrag_id,
        immobilie_id: z.immobilie_id,
        kategorie: z.kategorie,
        zugeordneter_monat: z.zugeordneter_monat,
        buchungsdatum: g.original.buchungsdatum,
        notiz: z.notiz,
        beleg_dokument_id: z.beleg_dokument_id,
      },
      z.kostenpositionen.map((k) => ({
        id: k.id,
        zahlung_id: z.id,
        nebenkostenart_id: k.nebenkostenart_id,
        gesamtbetrag: Number(k.gesamtbetrag),
        zeitraum_von: k.zeitraum_von,
        zeitraum_bis: k.zeitraum_bis,
        bezeichnung: k.bezeichnung,
      })),
    )
  );
}

// ---------- Eingabe → Teile ----------

export interface KostenartEingabe {
  kostenposition_id?: string | null;
  kostenart: string;
  betrag: number;
  zeitraum_von: string;
  zeitraum_bis: string;
  bezeichnung?: string | null;
}

export interface TeilEingabe {
  teil_id?: string | null;
  betrag: number;
  mietvertrag_id?: string | null;
  objekt_id?: string | null;
  kategorie: string;
  monat?: string | null;
  notiz?: string | null;
  beleg_dokument_id?: string | null;
  kostenarten?: KostenartEingabe[] | null;
}

/**
 * Feste Kennung für neue Teile und Kostenpositionen: aus Zahlung, Stand der Aufteilung und Position. So ergeben Vorschau
 * und Ausführen dieselbe Eingabe (und denselben Freigabe-Code), ohne dass Claude Kennungen erfinden muss.
 */
export async function festeKennung(...teile: (string | number | null)[]): Promise<string> {
  const bytes = new TextEncoder().encode(['zahlung-aufteilen', ...teile].join('|'));
  const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  // Form einer UUID v4 (Version 4, Variante 10xx), damit sie überall als Kennung gilt
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Nebenkostenarten der Objekte (für Namen und die Auflösung „wasserversorgung“ → Art des Objekts) */
async function artenJeObjekt(ctx: Kontext, objektIds: readonly string[]): Promise<Map<string, { id: string; name: string }[]>> {
  const jeObjekt = new Map<string, { id: string; name: string }[]>();
  for (const block of inBloecken([...new Set(objektIds)])) {
    const zeilen = await alleZeilen<{ id: string; name: string; immobilie_id: string }>(
      (von, bis) => ctx.db.from('nebenkostenarten').select('id, name, immobilie_id').in('immobilie_id', block).order('id').range(von, bis),
      'Nebenkostenarten',
    );
    for (const z of zeilen) jeObjekt.set(z.immobilie_id, [...(jeObjekt.get(z.immobilie_id) ?? []), { id: z.id, name: z.name }]);
  }
  return jeObjekt;
}

/**
 * Baut aus der Eingabe die Teile der Fachlogik. Ohne teil_id wird beim Bearbeiten der vorhandene Teil mit gleichem Ziel
 * und gleicher Kategorie weitergeführt, ohne kostenposition_id die vorhandene Position gleicher Art und gleichen
 * Zeitraums — so behalten unveränderte Positionen ihre Anteile einer erstellten Abrechnung.
 */
export async function baueTeile(ctx: Kontext, zahlungId: string, g: Gelesen, eingabe: readonly TeilEingabe[]): Promise<Teil[]> {
  const vorzeichen = Number(g.original.betrag) < 0 ? -1 : 1;
  // Auch eine noch nicht aufgeteilte Zahlung hat einen Stand (sich selbst als einzigen Teil, samt Kostenpositionen aus
  // Schritt 1): Wer ihn weiterführt, behält die IDs und damit die Anteile erstellter Abrechnungen (Review 17.12.2026).
  const bisher = teileAusGelesen(g);
  const vergeben = new Set<string>();
  const objektIds = eingabe.map((t) => t.objekt_id).filter((x): x is string => Boolean(x));
  const arten = objektIds.length > 0 ? await artenJeObjekt(ctx, objektIds) : new Map<string, { id: string; name: string }[]>();
  const teile: Teil[] = [];

  for (const [i, t] of eingabe.entries()) {
    const nr = `Teil ${i + 1}`;
    if (t.mietvertrag_id && t.objekt_id) throw new Fachfehler(`${nr}: entweder mietvertrag_id oder objekt_id, nicht beides.`);
    let id = t.teil_id ?? null;
    // Bei einer noch nicht aufgeteilten Zahlung gibt es keine Teile; zulässig ist nur ihre eigene Kennung (die DB lehnt
    // eine fremde ebenfalls ab, hier aber mit verständlicher Meldung).
    if (id && !bisher.some((b) => b.id === id) && !(g.modus !== 'bearbeiten' && id === zahlungId)) {
      throw new Fachfehler(`${nr}: teil_id gehört nicht zu dieser Aufteilung (siehe zahlung_aufteilung_anzeigen).`);
    }
    if (!id) {
      const passend = bisher.find(
        (b) =>
          !vergeben.has(b.id) &&
          (b.mietvertrag_id ?? null) === (t.mietvertrag_id ?? null) &&
          (b.immobilie_id ?? null) === (t.objekt_id ?? null) &&
          b.kategorie === t.kategorie,
      );
      id = passend?.id ?? (await festeKennung(zahlungId, g.version ?? 0, 'teil', i));
    }
    vergeben.add(id);
    const vorher = bisher.find((b) => b.id === id);

    const kostenpositionen = [];
    for (const [j, k] of (t.kostenarten ?? []).entries()) {
      if (!t.objekt_id) throw new Fachfehler(`${nr}: Kostenarten brauchen ein Objekt (objekt_id).`);
      const art = kostenartFuerObjekt(k.kostenart, arten.get(t.objekt_id) ?? []);
      if (!art) {
        throw new Fachfehler(
          `${nr}: Unbekannte Kostenart „${k.kostenart}“. Eine BetrKV-Kostenart (z. B. wasserversorgung, grundsteuer, ` +
            'muellbeseitigung) oder eine Art des Objekts angeben (nebenkostenarten_auflisten).',
        );
      }
      const gleich = vorher?.kostenpositionen.find(
        (p) => art.nebenkostenart_id && p.nebenkostenart_id === art.nebenkostenart_id &&
          p.zeitraum_von === k.zeitraum_von && p.zeitraum_bis === k.zeitraum_bis,
      );
      kostenpositionen.push({
        id: k.kostenposition_id ?? gleich?.id ?? (await festeKennung(zahlungId, g.version ?? 0, 'kp', i, j)),
        nebenkostenart_id: art.nebenkostenart_id,
        neue_kostenart: art.neue_kostenart,
        betrag: cent(k.betrag),
        zeitraum_von: k.zeitraum_von,
        zeitraum_bis: k.zeitraum_bis,
        bezeichnung: k.bezeichnung?.trim() || null,
      });
    }

    teile.push({
      id,
      betrag: cent(vorzeichen * Math.abs(t.betrag)),
      mietvertrag_id: t.mietvertrag_id ?? null,
      immobilie_id: t.objekt_id ?? null,
      kategorie: t.kategorie,
      zugeordneter_monat: t.monat ?? null,
      // Nicht genannt heißt: bleibt, wie es ist; leerer Text bzw. null entfernt
      notiz: t.notiz === undefined ? vorher?.notiz ?? null : t.notiz?.trim() || null,
      beleg_dokument_id: t.beleg_dokument_id === undefined ? vorher?.beleg_dokument_id ?? null : t.beleg_dokument_id || null,
      kostenpositionen,
    });
  }
  return teile;
}

// ---------- Namen für die Antwort ----------

interface Namen {
  vertrag: Map<string, { mieter: string; objekt: string }>;
  objekt: Map<string, string>;
  art: Map<string, string>;
}

async function ladeNamen(ctx: Kontext, teile: readonly Teil[]): Promise<Namen> {
  const vertragIds = [...new Set(teile.map((t) => t.mietvertrag_id).filter((x): x is string => Boolean(x)))];
  const objektIds = new Set(teile.map((t) => t.immobilie_id).filter((x): x is string => Boolean(x)));
  const vertragObjekt = new Map<string, string>();
  if (vertragIds.length > 0) {
    const zeilen = ergebnis<{ id: string; einheiten: { immobilie_id: string } | null }[] | null>(
      await ctx.db.from('mietvertrag').select('id, einheiten:einheit_id(immobilie_id)').in('id', vertragIds),
      'Lesen: Mietverträge',
    ) ?? [];
    for (const z of zeilen) {
      if (z.einheiten?.immobilie_id) {
        vertragObjekt.set(z.id, z.einheiten.immobilie_id);
        objektIds.add(z.einheiten.immobilie_id);
      }
    }
  }
  const objekte = objektIds.size > 0
    ? ergebnis<ImmobilieZeile[] | null>(await ctx.db.from('immobilien').select(IMMOBILIE_SPALTEN).in('id', [...objektIds]), 'Lesen: Objekte') ?? []
    : [];
  const objekt = new Map(objekte.map((o) => [o.id, objektName(o)]));
  const mieter = vertragIds.length > 0 ? await ladeVertragsmieter(ctx, vertragIds) : new Map();
  const vertrag = new Map(vertragIds.map((id) => [id, {
    mieter: (mieter.get(id) ?? []).map((m: { name: string }) => m.name).join(', ') || 'ohne Mieter',
    objekt: objekt.get(vertragObjekt.get(id) ?? '') ?? 'Unbekannt',
  }]));
  const artIds = [...new Set(teile.flatMap((t) => t.kostenpositionen.map((k) => k.nebenkostenart_id)).filter((x): x is string => Boolean(x)))];
  const artZeilen = artIds.length > 0
    ? ergebnis<{ id: string; name: string }[] | null>(await ctx.db.from('nebenkostenarten').select('id, name').in('id', artIds), 'Lesen: Kostenarten') ?? []
    : [];
  return { vertrag, objekt, art: new Map(artZeilen.map((a) => [a.id, a.name])) };
}

/** Ein Teil für Claude und den Nutzer: Beträge, Ziel mit Namen, Kostenarten mit Namen */
export function teilFuerAntwort(t: Teil, namen: Namen) {
  const ziel = t.mietvertrag_id
    ? { art: 'mietvertrag', id: t.mietvertrag_id, ...namen.vertrag.get(t.mietvertrag_id) }
    : t.immobilie_id
      ? { art: 'objekt', id: t.immobilie_id, objekt: namen.objekt.get(t.immobilie_id) ?? 'Unbekannt' }
      : { art: 'ohne' };
  return {
    teil_id: t.id,
    betrag: cent(t.betrag),
    ziel,
    kategorie: t.kategorie,
    monat: t.zugeordneter_monat,
    // Freitext kann aus dem Verwendungszweck kopiert sein: IBANs gehen nicht an den KI-Anbieter.
    notiz: ohneIban(t.notiz),
    beleg_dokument_id: t.beleg_dokument_id ?? null,
    kostenarten: t.kostenpositionen.map((k) => ({
      kostenposition_id: k.id,
      kostenart: k.nebenkostenart_id ? namen.art.get(k.nebenkostenart_id) ?? null : k.neue_kostenart?.name ?? null,
      neu_anzulegen: !k.nebenkostenart_id,
      betrag: cent(k.betrag),
      zeitraum_von: k.zeitraum_von,
      zeitraum_bis: k.zeitraum_bis,
      bezeichnung: ohneIban(k.bezeichnung),
    })),
  };
}

function umsatz(g: Gelesen) {
  return {
    betrag: cent(Number(g.original.betrag)),
    buchungsdatum: g.original.buchungsdatum,
    empfaenger: ohneIban(g.original.empfaengername),
    verwendungszweck: ohneIban(g.original.verwendungszweck),
  };
}

/** Inhalt des Freigabe-Codes: alles, was gespeichert wird, samt Stand und berührter Abrechnungen */
export function freigabeInhaltAufteilen(zahlungId: string, g: Gelesen, teile: readonly Teil[], a: Auswertung) {
  return {
    art: 'zahlung_aufteilen',
    zahlung_id: zahlungId,
    aufteilung_id: g.aufteilung_id,
    version: g.version,
    teile: teileFuerDatenbank(teile),
    abrechnungen: a.betroffene_abrechnungen.map((x) => x.abrechnung_id).sort(),
  };
}

export function freigabeInhaltAufheben(zahlungId: string, g: Gelesen, a: Auswertung) {
  return {
    art: 'zahlung_aufteilung_aufheben',
    zahlung_id: zahlungId,
    aufteilung_id: g.aufteilung_id,
    version: g.version,
    abrechnungen: a.betroffene_abrechnungen.map((x) => x.abrechnung_id).sort(),
  };
}

function pruefeCode(eingabe: unknown, erwartet: string, vorschau: string): void {
  const code = typeof eingabe === 'string' ? eingabe.trim().toUpperCase() : '';
  if (code !== erwartet) {
    throw new Fachfehler(
      'Der Freigabe-Code passt nicht zum aktuellen Stand (Teile, Beträge, Zuordnung oder die Aufteilung selbst haben sich ' +
        `geändert, oder es wurde keine Vorschau gezeigt). Es wurde nichts geändert. Bitte ${vorschau} erneut abrufen, dem ` +
        'Nutzer zeigen und erst nach seiner ausdrücklichen Freigabe mit dem neuen Code ausführen.',
    );
  }
}

function folgen(a: Auswertung) {
  return {
    entfallende_zahlungen: (a.entfallende_zahlungen ?? []).length,
    geaenderte_kostenpositionen: a.geaenderte_kostenpositionen.map((k) => ({
      aenderung: k.aenderung,
      kostenart: k.kostenart,
      betrag: cent(Number(k.betrag)),
      zeitraum_von: k.zeitraum_von,
      zeitraum_bis: k.zeitraum_bis,
    })),
    betroffene_abrechnungen: a.betroffene_abrechnungen,
    abrechnungs_hinweis: abrechnungsHinweis(a.betroffene_abrechnungen),
  };
}

// ---------- Schemas ----------

const POSITIV = (description: string): Schema => ({ type: 'number', minimum: 0.01, maximum: 10_000_000, description });

const KOSTENART_ZEILE: Schema = objekt(
  {
    kostenposition_id: ID('Nur beim Bearbeiten: vorhandene Kostenposition aus zahlung_aufteilung_anzeigen (sonst wird sie über Art und Zeitraum erkannt)'),
    kostenart: { type: 'string', minLength: 2, maxLength: 100, description: 'Kostenart als ID oder Name, z. B. „wasserversorgung“, „Grundsteuer“, „reparaturen“' },
    betrag: POSITIV('Betrag dieser Kostenart in Euro, ohne Vorzeichen'),
    zeitraum_von: DATUM_FELD('Beginn des Leistungszeitraums laut Rechnung (z. B. 2025-01-01)'),
    zeitraum_bis: DATUM_FELD('Ende des Leistungszeitraums laut Rechnung (z. B. 2025-12-31)'),
    bezeichnung: TEXT('Bezeichnung, z. B. „Rechnung 4711 Wasser“ (Standard: Name der Kostenart)', 200),
  },
  ['kostenart', 'betrag', 'zeitraum_von', 'zeitraum_bis'],
);

const TEIL: Schema = objekt(
  {
    teil_id: ID('Nur beim Bearbeiten: vorhandener Teil aus zahlung_aufteilung_anzeigen (sonst wird er über Ziel und Kategorie erkannt)'),
    betrag: POSITIV('Betrag des Teils in Euro, ohne Vorzeichen — das Vorzeichen kommt von der Zahlung'),
    mietvertrag_id: ID('Mietvertrag (für Miete, Mietkaution, Rücklastschrift, Betriebskostenabrechnung)'),
    objekt_id: ID('Objekt (für Nebenkosten und Nichtmiete; nötig für Kostenarten)'),
    kategorie: { type: 'string', enum: TEIL_KATEGORIEN, description: 'Kategorie des Teils' },
    monat: MONAT_FELD('Verrechnungsmonat JJJJ-MM (ohne Angabe der Monat der Zahlung)'),
    notiz: TEXT('Eigene Bezeichnung des Teils, z. B. „Wasser Objekt A“ oder „Garage Mai“; weglassen = bleibt, leer = entfernen', 500),
    beleg_dokument_id: ID('Beleg (Rechnung, Zahlungsavis) aus dokumente_auflisten bzw. nach dokument_upload_abschliessen; weglassen = bleibt'),
    kostenarten: {
      type: 'array',
      maxItems: MAX_KOSTENPOSITIONEN_JE_TEIL,
      description: 'Nur mit objekt_id und Kategorie Nebenkosten (oder Nichtmiete bei einer Ausgabe): Verteilung auf Kostenarten für die Betriebskostenabrechnung',
      items: KOSTENART_ZEILE,
    },
  },
  ['betrag', 'kategorie'],
);

const AUFTEILEN_EINGABE = {
  zahlung_id: ID('ID der Zahlung (Bankumsatz oder ein Teil einer bestehenden Aufteilung)'),
  teile: {
    type: 'array',
    minItems: 1,
    maxItems: MAX_TEILE,
    description: 'Die Teile; ihre Summe muss genau den Betrag der Zahlung ergeben. Ein einziger Teil ordnet die Zahlung in einem Schritt zu.',
    items: TEIL,
  } as Schema,
};

function teileEingabe(e: Record<string, unknown>): TeilEingabe[] {
  return (e.teile as TeilEingabe[]) ?? [];
}

// ---------- Werkzeuge ----------

const anzeigen: Werkzeug = {
  name: 'zahlung_aufteilung_anzeigen',
  titel: 'Zahlung und ihre Aufteilung anzeigen',
  beschreibung:
    'Zeigt eine Zahlung (Bankumsatz) und, falls aufgeteilt, ihre Teile mit Ziel, Kategorie, Monat, Notiz, Beleg und ' +
    'Kostenarten samt Kennungen (teil_id, kostenposition_id, version). Dazu Hinweise: Mietverträge, denen frühere ' +
    'Zahlungen desselben Auftraggebers zugeordnet sind, und die Einordnung der Nebenkostenprüfung. Vor jeder Aufteilung lesen.',
  eingabe: objekt({ zahlung_id: ID('ID der Zahlung oder eines Teils') }, ['zahlung_id']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const zahlungId = e.zahlung_id as string;
    const g = await lesen(ctx, zahlungId);
    const teile = teileAusGelesen(g);
    const namen = await ladeNamen(ctx, teile);
    const umsatzId = g.original.zahlung_id ?? zahlungId;

    // Frühere Zuordnungen desselben Auftraggebers — Hinweis für Sammelzahlungen (Wohnung + Garage). Bewusst über den
    // Namen, nicht das Konto: Bankdaten liest der MCP-Server nie (werkzeuge.test.ts).
    let fruehere: { mietvertrag_id: string; mieter: string; objekt: string; zahlungen: number }[] = [];
    const auftraggeber = g.original.empfaengername?.trim();
    if (auftraggeber) {
      const zeilen = ergebnis<{ mietvertrag_id: string }[] | null>(
        await ctx.db.from('zahlungen').select('mietvertrag_id').eq('empfaengername', auftraggeber).not('mietvertrag_id', 'is', null)
          .order('buchungsdatum', { ascending: false }).order('id').limit(500),
        'Lesen: frühere Zahlungen',
      ) ?? [];
      const anzahl = new Map<string, number>();
      for (const z of zeilen) anzahl.set(z.mietvertrag_id, (anzahl.get(z.mietvertrag_id) ?? 0) + 1);
      const top = [...anzahl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
      const n = await ladeNamen(ctx, top.map(([id]) => ({ id, betrag: 0, mietvertrag_id: id, immobilie_id: null, kategorie: 'Miete', zugeordneter_monat: null, kostenpositionen: [] })));
      fruehere = top.map(([id, zahl]) => ({ mietvertrag_id: id, ...(n.vertrag.get(id) ?? { mieter: 'Unbekannt', objekt: 'Unbekannt' }), zahlungen: zahl }));
    }
    const klassifizierung = ergebnis<{ category: string | null; suggested_immobilie_id: string | null; confidence: string | null; reasoning: string | null; is_betriebskosten: boolean | null } | null>(
      await ctx.db.from('nebenkosten_klassifizierungen')
        .select('category, suggested_immobilie_id, confidence, reasoning, is_betriebskosten').eq('zahlung_id', umsatzId).maybeSingle(),
      'Lesen: Einordnung',
    );

    return {
      zahlung_id: umsatzId,
      aufgeteilt: g.modus === 'bearbeiten',
      aufteilung_id: g.aufteilung_id,
      version: g.version,
      kanal: g.kanal ?? null,
      umsatz: umsatz(g),
      teile: teile.map((t) => teilFuerAntwort(t, namen)),
      hinweise: {
        entfallende_zuordnung: entfallendeZuordnungen(g.teile, teile),
        fruehere_vertraege_gleicher_auftraggeber: fruehere,
        nebenkosten_einordnung: klassifizierung
          ? { ...klassifizierung, reasoning: ohneIban(klassifizierung.reasoning) }
          : null,
      },
      naechster_schritt:
        'Teilbeträge aus Beleg oder Angabe des Nutzers bilden (nie schätzen), dann zahlung_aufteilen_vorschau.',
    };
  },
};

const vorschau: Werkzeug = {
  name: 'zahlung_aufteilen_vorschau',
  titel: 'Aufteilung einer Zahlung prüfen (Vorschau)',
  beschreibung:
    'Prüft eine Aufteilung oder Zuordnung wie die App, ohne etwas zu ändern: Teile auf Mietverträge, Objekte und ' +
    'Kostenarten (mehrere Objekte und Kostenarten in einer Zahlung möglich, keine vorherige Zuordnung nötig), Summe auf ' +
    'den Cent, Folgen (entfallende Kostenpositionen, schon erstellte Betriebskostenabrechnungen). Liefert einen ' +
    'freigabe_code. Dem Nutzer die Teile und Folgen zeigen und ausdrücklich fragen; erst nach seinem Ja zahlung_aufteilen ' +
    'mit demselben Code. Auch zum Bearbeiten einer bestehenden Aufteilung (alle Teile angeben, wie sie danach sein sollen).',
  eingabe: objekt(AUFTEILEN_EINGABE, ['zahlung_id', 'teile']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const zahlungId = e.zahlung_id as string;
    const g = await lesen(ctx, zahlungId);
    const teile = await baueTeile(ctx, zahlungId, g, teileEingabe(e));
    const lokal = pruefeTeile(Number(g.original.betrag), teile, { bearbeiten: g.modus === 'bearbeiten' });
    const a = await pruefen(ctx, zahlungId, teile, g.version);
    const fehler = [...new Set([...lokal, ...a.fehler])];
    const namen = await ladeNamen(ctx, teile);
    const ok = fehler.length === 0 && a.sperren.length === 0;
    return {
      zahlung_id: zahlungId,
      vorgang: g.modus === 'bearbeiten' ? 'aufteilung_aendern' : teile.length === 1 ? 'zuordnen' : 'aufteilen',
      version: g.version,
      umsatz: umsatz(g),
      teile: teile.map((t) => teilFuerAntwort(t, namen)),
      fehler,
      sperren: a.sperren,
      unveraendert: a.unveraendert,
      ...folgen(a),
      freigabe_code: ok && !a.unveraendert ? await freigabeCode(freigabeInhaltAufteilen(zahlungId, g, teile, a)) : null,
      naechster_schritt: !ok
        ? 'Fehler bzw. Sperren beheben und erneut prüfen.'
        : a.unveraendert
          ? 'So ist die Zahlung schon gespeichert; nichts zu tun.'
          : 'Dem Nutzer Teile und Folgen zeigen; nach seinem ausdrücklichen Ja zahlung_aufteilen mit diesem freigabe_code' +
            (a.betroffene_abrechnungen.length > 0 ? ' und abrechnungen_bestaetigt: true (nur wenn er die Abrechnungsfolgen bestätigt).' : '.'),
    };
  },
};

const aufteilen: Werkzeug = {
  name: 'zahlung_aufteilen',
  titel: 'Zahlung aufteilen oder zuordnen (nach Freigabe)',
  beschreibung:
    'Führt die mit zahlung_aufteilen_vorschau geprüfte Aufteilung aus — nur mit deren freigabe_code und nach ausdrücklicher ' +
    'Zustimmung des Nutzers. Der Bankumsatz bleibt gespeichert und lässt sich mit zahlung_aufteilung_aufheben ' +
    'wiederherstellen. Berührt die Änderung eine schon erstellte Betriebskostenabrechnung, zusätzlich ' +
    'abrechnungen_bestaetigt: true. Ein wiederholter Aufruf nach Zeitüberschreitung ändert nichts doppelt.',
  eingabe: objekt({
    ...AUFTEILEN_EINGABE,
    freigabe_code: { type: 'string', minLength: 8, maxLength: 8, description: 'Code aus zahlung_aufteilen_vorschau' },
    abrechnungen_bestaetigt: { type: 'boolean', description: 'Der Nutzer hat die Folgen für erstellte Abrechnungen bestätigt' },
  }, ['zahlung_id', 'teile', 'freigabe_code']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  idempotent: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'zahlungen_aufteilen');
    const zahlungId = e.zahlung_id as string;
    const g = await lesen(ctx, zahlungId);
    const teile = await baueTeile(ctx, zahlungId, g, teileEingabe(e));
    const a = await pruefen(ctx, zahlungId, teile, g.version);
    if (a.unveraendert) {
      return { ok: true, unveraendert: true, zahlung_id: zahlungId, aufteilung_id: g.aufteilung_id, version: g.version };
    }
    const lokal = pruefeTeile(Number(g.original.betrag), teile, { bearbeiten: g.modus === 'bearbeiten' });
    const fehler = [...new Set([...lokal, ...a.fehler, ...a.sperren])];
    if (fehler.length > 0) throw new Fachfehler(`Nicht aufgeteilt: ${fehler.join(' ')}`);
    pruefeCode(e.freigabe_code, await freigabeCode(freigabeInhaltAufteilen(zahlungId, g, teile, a)), 'zahlung_aufteilen_vorschau');
    if (a.betroffene_abrechnungen.length > 0 && e.abrechnungen_bestaetigt !== true) {
      throw new Fachfehler(`${abrechnungsHinweis(a.betroffene_abrechnungen)} Erst nach Bestätigung des Nutzers mit abrechnungen_bestaetigt: true ausführen.`);
    }
    const { data, error } = await ctx.db.rpc('zahlung_aufteilung_speichern', {
      p_zahlung_id: zahlungId,
      p_teile: teileFuerDatenbank(teile),
      p_version: g.version,
      p_abrechnungen_bestaetigt: e.abrechnungen_bestaetigt === true,
    });
    if (error) throw schreibfehler(error, 'Zahlung aufteilen');
    const r = data as { modus: string; aufteilung_id: string | null; version: number | null; zahlung_ids: string[]; unveraendert: boolean };
    return {
      ok: true,
      unveraendert: r.unveraendert,
      vorgang: r.modus,
      aufteilung_id: r.aufteilung_id,
      version: r.version,
      teil_ids: r.zahlung_ids,
      abrechnungs_hinweis: abrechnungsHinweis(a.betroffene_abrechnungen),
    };
  },
};

const aufhebenVorschau: Werkzeug = {
  name: 'zahlung_aufteilung_aufheben_vorschau',
  titel: 'Aufheben einer Aufteilung prüfen (Vorschau)',
  beschreibung:
    'Zeigt, was das Aufheben einer Aufteilung bewirkt: Der Bankumsatz kommt unverändert zurück, alle Teile und ihre ' +
    'Kostenpositionen entfallen; berührte Betriebskostenabrechnungen werden genannt. Liefert einen freigabe_code für ' +
    'zahlung_aufteilung_aufheben.',
  eingabe: objekt({ zahlung_id: ID('ID des Bankumsatzes oder eines Teils') }, ['zahlung_id']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const zahlungId = e.zahlung_id as string;
    const g = await lesen(ctx, zahlungId);
    if (g.modus !== 'bearbeiten') throw new Fachfehler('Diese Zahlung ist nicht aufgeteilt.');
    const a = await pruefen(ctx, zahlungId, null, g.version);
    const teile = teileAusGelesen(g);
    const namen = await ladeNamen(ctx, teile);
    const ok = a.fehler.length === 0 && a.sperren.length === 0;
    return {
      zahlung_id: zahlungId,
      aufteilung_id: g.aufteilung_id,
      version: g.version,
      umsatz_kommt_zurueck: umsatz(g),
      entfallende_teile: teile.map((t) => teilFuerAntwort(t, namen)),
      fehler: a.fehler,
      sperren: a.sperren,
      ...folgen(a),
      freigabe_code: ok ? await freigabeCode(freigabeInhaltAufheben(zahlungId, g, a)) : null,
    };
  },
};

const aufheben: Werkzeug = {
  name: 'zahlung_aufteilung_aufheben',
  titel: 'Aufteilung aufheben (nach Freigabe)',
  beschreibung:
    'Hebt eine Aufteilung auf: Der Bankumsatz kommt mit seiner ursprünglichen Kennung zurück, Teile und deren ' +
    'Kostenpositionen entfallen. Nur mit dem freigabe_code aus zahlung_aufteilung_aufheben_vorschau und nach ausdrücklicher ' +
    'Zustimmung; bei berührten Abrechnungen zusätzlich abrechnungen_bestaetigt: true.',
  eingabe: objekt({
    zahlung_id: ID('ID des Bankumsatzes oder eines Teils'),
    freigabe_code: { type: 'string', minLength: 8, maxLength: 8, description: 'Code aus zahlung_aufteilung_aufheben_vorschau' },
    abrechnungen_bestaetigt: { type: 'boolean', description: 'Der Nutzer hat die Folgen für erstellte Abrechnungen bestätigt' },
  }, ['zahlung_id', 'freigabe_code']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  idempotent: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'zahlungen_aufteilen');
    const zahlungId = e.zahlung_id as string;
    let g: Gelesen | null = null;
    try {
      g = await lesen(ctx, zahlungId);
    } catch (fehler) {
      // Nur „gibt es nicht (mehr)“ heißt womöglich: schon aufgehoben. Rechte- oder Netzfehler gehen unverändert weiter.
      if (!/gibt es nicht/.test(fehler instanceof Error ? fehler.message : String(fehler))) throw fehler;
      g = null;
    }
    // Schon aufgehoben (wiederholter Aufruf): die DB-Funktion erkennt das am Protokoll und meldet den Umsatz
    if (!g || g.modus !== 'bearbeiten') {
      const { data, error } = await ctx.db.rpc('zahlung_aufteilung_aufheben', { p_zahlung_id: zahlungId, p_version: null, p_abrechnungen_bestaetigt: false });
      if (error) throw schreibfehler(error, 'Aufteilung aufheben');
      return data;
    }
    const a = await pruefen(ctx, zahlungId, null, g.version);
    const fehler = [...a.fehler, ...a.sperren];
    if (fehler.length > 0) throw new Fachfehler(`Nicht aufgehoben: ${fehler.join(' ')}`);
    pruefeCode(e.freigabe_code, await freigabeCode(freigabeInhaltAufheben(zahlungId, g, a)), 'zahlung_aufteilung_aufheben_vorschau');
    if (a.betroffene_abrechnungen.length > 0 && e.abrechnungen_bestaetigt !== true) {
      throw new Fachfehler(`${abrechnungsHinweis(a.betroffene_abrechnungen)} Erst nach Bestätigung des Nutzers mit abrechnungen_bestaetigt: true ausführen.`);
    }
    const { data, error } = await ctx.db.rpc('zahlung_aufteilung_aufheben', {
      p_zahlung_id: zahlungId,
      p_version: g.version,
      p_abrechnungen_bestaetigt: e.abrechnungen_bestaetigt === true,
    });
    if (error) throw schreibfehler(error, 'Aufteilung aufheben');
    return { ...(data as Record<string, unknown>), abrechnungs_hinweis: abrechnungsHinweis(a.betroffene_abrechnungen) };
  },
};

export const ZAHLUNG_AUFTEILEN_WERKZEUGE: readonly Werkzeug[] = [anzeigen, vorschau, aufteilen, aufhebenVorschau, aufheben];
