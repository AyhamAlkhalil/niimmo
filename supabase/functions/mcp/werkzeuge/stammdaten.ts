// Stammdaten über Claude (04.12.2026, Kundenwunsch „Claude soll alles können, was im Portal möglich ist“).
//
// Objekt- und Einheitsangaben, Darlehen anlegen und löschen, Marktdaten (Basiszins, VPI) und die Indexmiete. Jedes
// Werkzeug bildet einen Schreibweg der App nach; die Stelle steht am Werkzeug. Objekte und Einheiten neu anlegen kann
// die App nicht — Claude deshalb auch nicht. Die Vermieter-Stammdaten tragen die Bankverbindung; die gibt dieser
// Server weder heraus noch nimmt er sie an (Bankdaten nur in der App), ebenso die Kontonummer eines Darlehens.

import { DATUM_FELD, ID, MONAT_FELD, objekt, TEXT, type Schema } from '../eingabe.ts';
import { aendereZeile, alleZeilen, cent, ergebnis, Fachfehler, genauEine, loescheZeile, NUR_ADMIN, schreibfehler, type Werkzeug } from '../werkzeug.ts';
import { pruefeDarlehen } from './verwaltung.ts';
import { getVertragsende } from '../../_shared/mietkonto.ts';
import { erhoehungsFehler } from './vertraege.ts';
import { marktdatenKorrektur, type MarktdatenTyp } from '../../_shared/marktdatenKorrektur.ts';
import {
  berechneIndexmiete,
  fruehesteIndexanpassung,
  fruehesterZugang,
  indexBasisVorschlag,
  indexBegruendungText,
  pruefeIndexanpassung,
  vpiImMonat,
  vpiReiheAusMarktdaten,
  type IndexBasisVorgang,
  type VpiReiheDaten,
} from '../../_shared/indexmiete.ts';

const textOderNull = (wert: unknown) => (typeof wert === 'string' ? wert.trim() || null : wert);

// ---------- Objekt ----------

const HEIZUNGSARTEN = ['zentral', 'fernwaerme', 'etage', 'keine'] as const;
const EFFIZIENZKLASSEN = ['A+', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;

interface Hausangaben {
  id: string;
  heizungsart: string | null;
  warmwasser: string | null;
  heizkosten_schluessel: string | null;
  schliessanlage_art: string | null;
  gemeinschaftseinrichtungen: string[] | null;
  gesamtwohnflaeche: number | string | null;
  energieausweis_typ: string | null;
  energie_kennwert: number | string | null;
  energietraeger: string | null;
  energieausweis_gueltig_bis: string | null;
  energieeffizienzklasse: string | null;
}
const HAUSANGABEN_SPALTEN =
  'id, heizungsart, warmwasser, heizkosten_schluessel, schliessanlage_art, gemeinschaftseinrichtungen, gesamtwohnflaeche, ' +
  'energieausweis_typ, energie_kennwert, energietraeger, energieausweis_gueltig_bis, energieeffizienzklasse';

/**
 * Die Angaben, wie HausangabenFuerVertraege.tsx (speichern) sie schreibt: Warmwasser nur bei Zentralheizung oder
 * Fernwärme, die Werte des Energieausweises nur mit Ausweis. `alt` ist der gespeicherte Stand, `e` die Änderung.
 */
export function hausangabenNeu(alt: Hausangaben, e: Record<string, unknown>): Record<string, unknown> {
  const wert = <T>(feld: string, bisher: T): T => (e[feld] !== undefined ? (textOderNull(e[feld]) as T) : bisher);
  const heizungsart = wert('heizungsart', alt.heizungsart);
  const zentral = heizungsart === 'zentral' || heizungsart === 'fernwaerme';
  const ausweis = e.energieausweis_typ !== undefined ? (e.energieausweis_typ === 'keiner' ? null : (e.energieausweis_typ as string)) : alt.energieausweis_typ;
  const einrichtungen = e.gemeinschaftseinrichtungen !== undefined
    ? [...new Set((e.gemeinschaftseinrichtungen as string[]).map((s) => s.trim()).filter(Boolean))]
    : alt.gemeinschaftseinrichtungen ?? [];
  const flaeche = wert<number | string | null>('gesamtwohnflaeche', alt.gesamtwohnflaeche);
  const kennwert = wert<number | string | null>('energie_kennwert', alt.energie_kennwert);
  return {
    heizungsart,
    warmwasser: zentral ? wert('warmwasser', alt.warmwasser) : null,
    heizkosten_schluessel: wert('heizkosten_schluessel', alt.heizkosten_schluessel ?? '70/30'),
    schliessanlage_art: wert('schliessanlage_art', alt.schliessanlage_art),
    gemeinschaftseinrichtungen: einrichtungen.length > 0 ? einrichtungen : null,
    gesamtwohnflaeche: flaeche !== null && Number(flaeche) > 0 ? Number(flaeche) : null,
    energieausweis_typ: ausweis,
    energie_kennwert: ausweis && kennwert !== null && Number(kennwert) > 0 ? Number(kennwert) : null,
    energietraeger: ausweis ? wert('energietraeger', alt.energietraeger) : null,
    // Die App lässt das Datum auch ohne Ausweistyp stehen (HausangabenFuerVertraege.tsx, Review 04.12.2026)
    energieausweis_gueltig_bis: wert('energieausweis_gueltig_bis', alt.energieausweis_gueltig_bis),
    energieeffizienzklasse: ausweis ? wert('energieeffizienzklasse', alt.energieeffizienzklasse) : null,
  };
}

const objektAendern: Werkzeug = {
  name: 'objekt_aendern',
  titel: 'Hausangaben eines Objekts ändern',
  beschreibung:
    'Ändert die Angaben zum Haus, die jeder neue Mietvertrag übernimmt: Heizung, Warmwasser, Heizkostenverteilung, ' +
    'Schließanlage, Gemeinschaftseinrichtungen, Gesamtwohnfläche und Energieausweis. Nur die angegebenen Felder; ' +
    'Warmwasser gilt nur bei Zentralheizung oder Fernwärme, die Werte des Energieausweises nur mit Ausweis. Name und ' +
    'Anschrift des Objekts ändert die App nicht, Claude deshalb auch nicht.',
  eingabe: objekt({
    immobilie_id: ID('Objekt'),
    heizungsart: { type: 'string', enum: [...HEIZUNGSARTEN], description: 'zentral, fernwaerme, etage (Etagenheizung) oder keine' },
    warmwasser: { type: 'string', enum: ['zentral', 'dezentral'], description: 'zentral über die Heizung oder dezentral in der Wohnung' },
    heizkosten_schluessel: { type: 'string', enum: ['70/30', '60/40', '50/50'], description: 'Heizkosten Verbrauch/Fläche in Prozent' },
    schliessanlage_art: { type: 'string', enum: ['zentral', 'einzel'], description: 'Zentral- oder Einzelschließanlage' },
    gemeinschaftseinrichtungen: {
      type: 'array',
      maxItems: 20,
      items: TEXT('z. B. Waschkeller, Trockenraum, Fahrradkeller, Kinderwagenraum, Hof, Garten, Dachboden', 60),
      description: 'Gemeinschaftseinrichtungen zur Mitbenutzung (ersetzt die bisherige Liste; leer = keine)',
    },
    gesamtwohnflaeche: { type: 'number', minimum: 1, maximum: 100_000, description: 'Gesamtwohnfläche des Hauses in m²' },
    energieausweis_typ: { type: 'string', enum: ['bedarf', 'verbrauch', 'keiner'], description: 'Bedarfs- oder Verbrauchsausweis; keiner = nicht erfasst' },
    energie_kennwert: { type: 'number', minimum: 0.1, maximum: 2_000, description: 'Energiekennwert in kWh/(m²·a)' },
    energietraeger: TEXT('Wesentlicher Energieträger, z. B. Erdgas', 100),
    energieausweis_gueltig_bis: DATUM_FELD('Energieausweis gültig bis'),
    energieeffizienzklasse: { type: 'string', enum: [...EFFIZIENZKLASSEN], description: 'Energieeffizienzklasse' },
  }, ['immobilie_id']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    if (Object.keys(e).length === 1) throw new Fachfehler('Keine Änderung angegeben.');
    // Wie istPlausiblesDatum der App: Das Schema prüft nur, dass es den Tag gibt (0002-01-01 ginge durch)
    const bis = e.energieausweis_gueltig_bis as string | undefined;
    if (bis && (Number(bis.slice(0, 4)) < 1900 || Number(bis.slice(0, 4)) > 2199)) throw new Fachfehler('Bitte ein gültiges Datum für den Energieausweis angeben.');
    const alt = genauEine<Hausangaben>(await ctx.db.from('immobilien').select(HAUSANGABEN_SPALTEN).eq('id', e.immobilie_id).maybeSingle(), 'Objekt');
    const neu = hausangabenNeu(alt, e);
    const hinweise: string[] = [];
    if (e.warmwasser !== undefined && neu.warmwasser === null) hinweise.push('Warmwasser gilt nur bei Zentralheizung oder Fernwärme und bleibt leer.');
    if (!neu.energieausweis_typ && ['energie_kennwert', 'energietraeger', 'energieeffizienzklasse'].some((f) => e[f] !== undefined)) {
      hinweise.push('Ohne Energieausweis (energieausweis_typ) bleiben Kennwert, Energieträger und Klasse leer.');
    }
    // HausangabenFuerVertraege.tsx (speichern): alle Angaben in einem Update
    await aendereZeile(ctx, 'immobilien', alt.id, neu, 'Hausangaben ändern');
    const { id: _id, ...vorher } = alt;
    return { ok: true, immobilie_id: alt.id, neu, vorher, hinweise };
  },
};

// ---------- Einheit ----------

const einheitAendern: Werkzeug = {
  name: 'einheit_aendern',
  titel: 'Angaben einer Einheit ändern',
  beschreibung:
    'Ändert Bezeichnung, Lage, Wohnfläche, Nebenräume, Einbauküche oder Soll-Miete einer Einheit (wie Vertragsbearbeitung, ' +
    'Vertragsgenerator und Mietaufstellung der App). Nur die angegebenen Felder; leerer Text löscht ein Feld. Achtung: Die ' +
    'Wohnfläche gilt rückwirkend für jede Betriebskostenabrechnung, die danach neu berechnet wird. Zählernummern ändert ' +
    'zaehlernummer_aendern.',
  eingabe: objekt({
    einheit_id: ID('Einheit'),
    bezeichnung: TEXT('Bezeichnung, z. B. „Whg. 3“', 100),
    lage: TEXT('Lage im Haus, z. B. „1. OG links“', 100),
    qm: { type: 'number', minimum: 1, maximum: 10_000, description: 'Wohn- bzw. Nutzfläche in m²' },
    nebenraeume: TEXT('Mitvermietete Nebenräume, z. B. „Kellerraum Nr. 4“', 300),
    einbaukueche: { type: 'boolean', description: 'Mit Einbauküche' },
    soll_miete: { type: 'number', minimum: 0, maximum: 100_000, description: 'Soll-Miete der Einheit in Euro (Mietaufstellung)' },
  }, ['einheit_id']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const felder: Record<string, unknown> = {};
    if (e.bezeichnung !== undefined) felder.bezeichnung = textOderNull(e.bezeichnung);
    if (e.lage !== undefined) felder.etage = textOderNull(e.lage);
    if (e.qm !== undefined) felder.qm = Math.round((e.qm as number) * 100) / 100;
    if (e.nebenraeume !== undefined) felder.nebenraeume = textOderNull(e.nebenraeume);
    if (e.einbaukueche !== undefined) felder.einbaukueche = e.einbaukueche;
    if (e.soll_miete !== undefined) felder.soll_miete = cent(e.soll_miete as number);
    if (Object.keys(felder).length === 0) throw new Fachfehler('Keine Änderung angegeben.');
    const alt = genauEine<Record<string, unknown> & { id: string }>(
      await ctx.db.from('einheiten').select('id, bezeichnung, etage, qm, nebenraeume, einbaukueche, soll_miete').eq('id', e.einheit_id).maybeSingle(),
      'Einheit',
    );
    // useMietvertragMutations.ts (finishGlobalSave: qm, soll_miete), MietvertragErstellungModal.tsx (bezeichnung, etage,
    // qm, nebenraeume, einbaukueche), MietaufstellungBank.tsx (soll_miete)
    await aendereZeile(ctx, 'einheiten', alt.id, felder, 'Einheit ändern');
    const vorher = Object.fromEntries(Object.keys(felder).map((k) => [k, alt[k] ?? null]));
    return { ok: true, einheit_id: alt.id, geaendert: felder, vorher };
  },
};

// ---------- Darlehen ----------

async function pruefeObjekte(ctx: Parameters<Werkzeug['ausfuehren']>[1], ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const gefunden = ergebnis<{ id: string }[]>(await ctx.db.from('immobilien').select('id').in('id', [...ids]), 'Lesen: Objekte') ?? [];
  const fehlen = ids.filter((id) => !gefunden.some((o) => o.id === id));
  if (fehlen.length > 0) throw new Fachfehler(`Unbekannte Objekte: ${fehlen.join(', ')}.`);
}

/** Objektzuordnung wie DarlehenVerwaltung.tsx (saveMutation): nur den Unterschied, erst einfügen, dann entfernen */
async function setzeDarlehensobjekte(ctx: Parameters<Werkzeug['ausfuehren']>[1], darlehenId: string, nachher: readonly string[]) {
  const bestehend = ergebnis<{ immobilie_id: string }[]>(
    await ctx.db.from('darlehen_immobilien').select('immobilie_id').eq('darlehen_id', darlehenId),
    'Lesen: Darlehensobjekte',
  ) ?? [];
  const vorher = bestehend.map((z) => z.immobilie_id);
  const ziel = [...new Set(nachher)];
  const einfuegen = ziel.filter((id) => !vorher.includes(id));
  const entfernen = vorher.filter((id) => !ziel.includes(id));
  if (einfuegen.length > 0) {
    const { data, error } = await ctx.db.from('darlehen_immobilien').insert(einfuegen.map((immobilie_id) => ({ darlehen_id: darlehenId, immobilie_id }))).select('immobilie_id');
    if (error) throw schreibfehler(error, 'Objekte zuordnen');
    if ((data?.length ?? 0) !== einfuegen.length) throw new Fachfehler('Objekte zuordnen: Keine Berechtigung.');
  }
  if (entfernen.length > 0) {
    const { data, error } = await ctx.db.from('darlehen_immobilien').delete().eq('darlehen_id', darlehenId).in('immobilie_id', entfernen).select('immobilie_id');
    if (error) throw schreibfehler(error, 'Objektzuordnung entfernen');
    if ((data?.length ?? 0) !== entfernen.length) throw new Fachfehler('Objektzuordnung entfernen: Keine Berechtigung.');
  }
  return { vorher, nachher: ziel };
}

const OBJEKT_IDS: Schema = { type: 'array', maxItems: 50, items: ID('Objekt'), description: 'Objekte, die das Darlehen finanziert' };

const darlehenAnlegen: Werkzeug = {
  name: 'darlehen_anlegen',
  titel: 'Darlehen anlegen',
  beschreibung:
    'Legt ein Darlehen mit Konditionen und den finanzierten Objekten an, wie die Darlehensverwaltung der App. Eine ' +
    'Restschuld immer mit ihrem Stichtag. Die Kontonummer (für die Zuordnung der Buchungen) trägt der Nutzer in der App ein.',
  eingabe: objekt({
    bezeichnung: { ...TEXT('Bezeichnung, z. B. „KfW Seelze“', 200), minLength: 1 },
    bank: TEXT('Bank', 200),
    darlehensbetrag: { type: 'number', minimum: 0, maximum: 100_000_000, description: 'Ursprünglicher Darlehensbetrag in Euro' },
    restschuld: { type: 'number', minimum: 0, maximum: 100_000_000, description: 'Restschuld in Euro zum Stichtag' },
    restschuld_stichtag: DATUM_FELD('Stichtag der Restschuld'),
    zinssatz_prozent: { type: 'number', minimum: 0, maximum: 30, description: 'Sollzins in Prozent p. a.' },
    tilgungssatz_prozent: { type: 'number', minimum: 0, maximum: 100, description: 'Anfängliche Tilgung in Prozent' },
    monatliche_rate: { type: 'number', minimum: 0, maximum: 10_000_000, description: 'Monatsrate in Euro' },
    start_datum: DATUM_FELD('Beginn'),
    ende_datum: DATUM_FELD('Laufzeit bzw. Zinsbindung bis'),
    notizen: TEXT('Notizen', 2000),
    immobilie_ids: OBJEKT_IDS,
  }, ['bezeichnung']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    pruefeDarlehen(e as { restschuld?: number; restschuld_stichtag?: string; ende_datum?: string }, { restschuld_stichtag: null, ende_datum: null }, ctx.heute);
    if (e.start_datum && e.ende_datum && (e.ende_datum as string) < (e.start_datum as string)) throw new Fachfehler('Das Laufzeitende liegt vor dem Beginn.');
    const objekte = [...new Set((e.immobilie_ids as string[] | undefined) ?? [])];
    await pruefeObjekte(ctx, objekte);
    const bezeichnung = (e.bezeichnung as string).trim();
    if (!bezeichnung) throw new Fachfehler('Bitte eine Bezeichnung angeben.');
    const vorhanden = ergebnis<{ id: string }[]>(await ctx.db.from('darlehen').select('id').eq('bezeichnung', bezeichnung), 'Lesen: Darlehen') ?? [];
    if (vorhanden.length > 0) {
      throw new Fachfehler(`Ein Darlehen „${bezeichnung}“ besteht schon (${vorhanden[0].id}). Ändern mit darlehen_aendern, sonst eine andere Bezeichnung wählen.`);
    }
    // DarlehenVerwaltung.tsx (saveMutation, ohne id): darlehensbetrag ist NOT NULL DEFAULT 0
    const zeile = {
      bezeichnung,
      bank: textOderNull(e.bank) ?? null,
      darlehensbetrag: cent((e.darlehensbetrag as number | undefined) ?? 0),
      restschuld: e.restschuld !== undefined ? cent(e.restschuld as number) : null,
      restschuld_stichtag: e.restschuld !== undefined ? e.restschuld_stichtag : null,
      zinssatz_prozent: e.zinssatz_prozent ?? null,
      tilgungssatz_prozent: e.tilgungssatz_prozent ?? null,
      monatliche_rate: e.monatliche_rate !== undefined ? cent(e.monatliche_rate as number) : null,
      start_datum: e.start_datum ?? null,
      ende_datum: e.ende_datum ?? null,
      notizen: textOderNull(e.notizen) ?? null,
    };
    const { data, error } = await ctx.db.from('darlehen').insert(zeile).select('id').single();
    if (error || !data) throw schreibfehler(error ?? { message: 'keine Zeile' }, 'Darlehen anlegen');
    const id = (data as { id: string }).id;
    try {
      await setzeDarlehensobjekte(ctx, id, objekte);
    } catch (fehler) {
      // Das Darlehen steht, nur die Zuordnung fehlt: als Ergebnis melden, damit die ID im Änderungsprotokoll steht
      // (Review 04.12.2026) — kein „fehlgeschlagen“, das zum zweiten Anlegen verleitet
      return {
        ok: true,
        darlehen_id: id,
        angelegt: zeile,
        objekte: [],
        objekte_fehler: `Die Objektzuordnung ist fehlgeschlagen (${fehler instanceof Error ? fehler.message : 'unbekannt'}). Mit darlehen_objekte_setzen nachholen.`,
      };
    }
    return { ok: true, darlehen_id: id, angelegt: zeile, objekte };
  },
};

const darlehenObjekteSetzen: Werkzeug = {
  name: 'darlehen_objekte_setzen',
  titel: 'Objekte eines Darlehens festlegen',
  beschreibung: 'Legt fest, welche Objekte ein Darlehen finanziert (ersetzt die bisherige Zuordnung; leere Liste = keines).',
  eingabe: objekt({ darlehen_id: ID('Darlehen'), immobilie_ids: OBJEKT_IDS }, ['darlehen_id', 'immobilie_ids']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const d = genauEine<{ id: string }>(await ctx.db.from('darlehen').select('id').eq('id', e.darlehen_id).maybeSingle(), 'Darlehen');
    await pruefeObjekte(ctx, e.immobilie_ids as string[]);
    const { vorher, nachher } = await setzeDarlehensobjekte(ctx, d.id, e.immobilie_ids as string[]);
    return { ok: true, darlehen_id: d.id, objekte: nachher, vorher: { objekte: vorher } };
  },
};

const darlehenLoeschen: Werkzeug = {
  name: 'darlehen_loeschen',
  titel: 'Darlehen löschen',
  beschreibung:
    'Löscht ein Darlehen samt Objektzuordnung und den ihm zugeordneten Darlehenszahlungen (z. B. nach Ablösung, wenn es ' +
    'nicht mehr geführt werden soll). Hat es Zahlungen, nur mit auch_mit_zahlungen — vorher die Anzahl nennen. Nur nach Rückfrage.',
  eingabe: objekt({
    darlehen_id: ID('Darlehen'),
    auch_mit_zahlungen: { type: 'boolean', description: 'Auch löschen, wenn Darlehenszahlungen zugeordnet sind (sie gehen mit verloren)' },
  }, ['darlehen_id']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    const d = genauEine<Record<string, unknown> & { id: string }>(
      await ctx.db.from('darlehen')
        .select('id, bezeichnung, bank, darlehensbetrag, restschuld, restschuld_stichtag, zinssatz_prozent, tilgungssatz_prozent, monatliche_rate, start_datum, ende_datum, notizen')
        .eq('id', e.darlehen_id).maybeSingle(),
      'Darlehen',
    );
    const objekte = ergebnis<{ immobilie_id: string }[]>(await ctx.db.from('darlehen_immobilien').select('immobilie_id').eq('darlehen_id', d.id), 'Lesen: Darlehensobjekte') ?? [];
    // darlehen_immobilien und darlehen_zahlungen hängen mit ON DELETE CASCADE am Darlehen (live geprüft 04.12.2026):
    // Die Zahlungshistorie ginge still mit — die App fragt nur „Wirklich löschen?“, Claude verlangt die Zusage
    const zahlungen = await alleZeilen<{ id: string }>(
      (von, bis) => ctx.db.from('darlehen_zahlungen').select('id').eq('darlehen_id', d.id).order('id', { ascending: true }).range(von, bis),
      'Darlehenszahlungen',
    );
    if (zahlungen.length > 0 && e.auch_mit_zahlungen !== true) {
      throw new Fachfehler(
        `Dem Darlehen sind ${zahlungen.length} Zahlung${zahlungen.length === 1 ? '' : 'en'} zugeordnet; sie würden mitgelöscht. ` +
        'Nur nach ausdrücklicher Bestätigung mit auch_mit_zahlungen: true.',
      );
    }
    // DarlehenVerwaltung.tsx (deleteMutation)
    await loescheZeile(ctx, 'darlehen', d.id, 'Darlehen löschen');
    return { ok: true, geloescht: { ...d, objekte: objekte.map((o) => o.immobilie_id), zahlungen_mitgeloescht: zahlungen.length } };
  },
};

// ---------- Marktdaten ----------

async function ladeVpiReihe(ctx: Parameters<Werkzeug['ausfuehren']>[1]): Promise<VpiReiheDaten> {
  // useVpiReihe.ts: zwölf Zeilen je Jahr, ab 2000
  const zeilen = await alleZeilen<{ stichtag: string | null; wert: number | string | null; quelle: string | null }>(
    (von, bis) => ctx.db.from('marktdaten').select('stichtag, wert, quelle').eq('typ', 'vpi').order('stichtag', { ascending: true }).range(von, bis),
    'VPI',
  );
  return vpiReiheAusMarktdaten(zeilen);
}

const marktdatenAnzeigen: Werkzeug = {
  name: 'marktdaten_anzeigen',
  titel: 'Basiszins und Verbraucherpreisindex',
  beschreibung:
    'Aktueller Basiszinssatz (§ 247 BGB, für Verzugszinsen) und Verbraucherpreisindex (VPI, für Indexmieten) mit Stichtag ' +
    'und Quelle; mit vpi_von/vpi_bis die Monatswerte des VPI in diesem Zeitraum.',
  eingabe: objekt({ vpi_von: MONAT_FELD('VPI-Reihe ab Monat JJJJ-MM'), vpi_bis: MONAT_FELD('VPI-Reihe bis Monat JJJJ-MM') }),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const aktuell = ergebnis<{ typ: string; stichtag: string; wert: number | string; quelle: string | null }[]>(
      await ctx.db.from('aktuelle_marktdaten').select('typ, stichtag, wert, quelle'),
      'Lesen: Marktdaten',
    ) ?? [];
    const je = (typ: string) => {
      const z = aktuell.find((x) => x.typ === typ);
      return z ? { wert: Number(z.wert), stichtag: z.stichtag, quelle: z.quelle } : null;
    };
    let reihe: { monat: string; wert: number }[] | undefined;
    let basisjahr: number | undefined;
    if (e.vpi_von || e.vpi_bis) {
      const r = await ladeVpiReihe(ctx);
      basisjahr = r.basisjahr;
      reihe = r.werte.filter((w) => (!e.vpi_von || w.monat >= (e.vpi_von as string)) && (!e.vpi_bis || w.monat <= (e.vpi_bis as string)));
      if (reihe.length > 240) throw new Fachfehler('Höchstens 20 Jahre der VPI-Reihe auf einmal.');
    }
    return { basiszinssatz_prozent: je('basiszinssatz'), vpi: je('vpi'), vpi_basisjahr: basisjahr, vpi_reihe: reihe };
  },
};

const marktdatenKorrigieren: Werkzeug = {
  name: 'marktdaten_korrigieren',
  titel: 'Basiszins oder VPI korrigieren',
  beschreibung:
    'Trägt einen Wert von Hand ein, wenn der automatische Abruf fehlt oder falsch ist (wie die Korrektur auf der Startseite ' +
    'der App): Der Basiszins gilt ab Beginn des laufenden Halbjahrs (01.01./01.07.), der VPI für seinen Bezugsmonat. ' +
    'Ein amtlicher Wert desselben Stichtags wird ersetzt. Nur nach Rückfrage — davon hängen Verzugszinsen und Indexmieten ab.',
  eingabe: objekt({
    typ: { type: 'string', enum: ['basiszinssatz', 'vpi'], description: 'basiszinssatz (Prozent) oder vpi (Indexpunkte)' },
    wert: { type: 'number', minimum: -5, maximum: 300, description: 'Basiszins in Prozent (z. B. 1.52) bzw. VPI (z. B. 126.6)' },
    vpi_monat: MONAT_FELD('Nur beim VPI: Bezugsmonat JJJJ-MM'),
  }, ['typ', 'wert']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const typ = e.typ as MarktdatenTyp;
    if (typ === 'basiszinssatz' && e.vpi_monat !== undefined) throw new Fachfehler('vpi_monat nur beim VPI angeben.');
    // toFixed: String(1e-7) wäre „1e-7“, das leseMarktwert (Eingabe der App) nicht annimmt
    const korrektur = marktdatenKorrektur(typ, (e.wert as number).toFixed(6), ctx.stichtag, e.vpi_monat as string | undefined);
    if ('fehler' in korrektur) throw new Fachfehler(korrektur.fehler);
    const stichtage = korrektur.zeilen.map((z) => z.stichtag);
    const vorher = ergebnis<{ stichtag: string; wert: number | string; quelle: string | null }[]>(
      await ctx.db.from('marktdaten').select('stichtag, wert, quelle').eq('typ', typ).in('stichtag', stichtage),
      'Lesen: Marktdaten',
    ) ?? [];
    // DashboardStats.tsx (saveMarktdaten)
    const { data, error } = await ctx.db
      .from('marktdaten')
      .upsert(korrektur.zeilen.map((z) => ({ ...z, quelle: 'Manuelle Korrektur', abgerufen_am: new Date().toISOString() })), { onConflict: 'typ,stichtag' })
      .select('stichtag');
    if (error) throw schreibfehler(error, 'Marktdaten korrigieren');
    if ((data?.length ?? 0) !== korrektur.zeilen.length) throw new Fachfehler('Marktdaten korrigieren: Keine Berechtigung.');
    return { ok: true, typ, wert: korrektur.zeilen[0].wert, stichtage, vorher: vorher.map((v) => ({ ...v, wert: Number(v.wert) })) };
  },
};

// ---------- Indexmiete ----------

interface VertragFuerIndex {
  id: string;
  kaltmiete: number | string | null;
  betriebskosten: number | string | null;
  start_datum: string | null;
  ende_datum: string | null;
  kuendigungsdatum: string | null;
  letzte_mieterhoehung_am: string | null;
  mietanpassung_art: string | null;
  index_basis_monat: string | null;
}

interface IndexLage {
  v: VertragFuerIndex;
  reihe: VpiReiheDaten;
  vorgaenge: IndexBasisVorgang[];
  basis: ReturnType<typeof indexBasisVorschlag>;
  frueheste: string | null;
  vereinbart: IndexBasisVorgang | undefined;
}

/** Was der Rechner am Vertrag vorbelegt (IndexmieteRechner.tsx, MietvertragContractInfo.tsx) */
async function indexLage(ctx: Parameters<Werkzeug['ausfuehren']>[1], mietvertragId: string): Promise<IndexLage> {
  const v = genauEine<VertragFuerIndex>(
    await ctx.db.from('mietvertrag')
      .select('id, kaltmiete, betriebskosten, start_datum, ende_datum, kuendigungsdatum, letzte_mieterhoehung_am, mietanpassung_art, index_basis_monat')
      .eq('id', mietvertragId).maybeSingle(),
    'Mietvertrag',
  );
  const [reihe, vorgaenge] = await Promise.all([
    ladeVpiReihe(ctx),
    alleZeilen<IndexBasisVorgang>(
      (von, bis) => ctx.db.from('mieterhoehungen').select('begruendungsart, status, wirksam_ab, index_neu_monat').eq('mietvertrag_id', v.id).order('wirksam_ab', { ascending: true }).range(von, bis),
      'Mieterhöhungen',
    ),
  ]);
  const basis = indexBasisVorschlag({ mietbeginn: v.start_datum, letzteErhoehungAm: v.letzte_mieterhoehung_am, indexBasisMonat: v.index_basis_monat, vorgaenge });
  const letzterWirksam = vorgaenge.filter((x) => (x.status === 'wirksam' || x.status === 'zugestimmt') && x.wirksam_ab).map((x) => x.wirksam_ab as string).sort().pop();
  return {
    v,
    reihe,
    vorgaenge,
    basis,
    frueheste: fruehesteIndexanpassung(v.start_datum, v.letzte_mieterhoehung_am, letzterWirksam),
    vereinbart: vorgaenge.find((x) => x.status === 'zugestimmt' && x.wirksam_ab),
  };
}

function rechne(l: IndexLage, e: Record<string, unknown>, heute: string) {
  const basisMonat = (e.basis_monat as string | undefined) ?? l.basis.monat;
  const juengster = l.reihe.werte.at(-1) ?? null;
  const neuMonat = (e.neu_monat as string | undefined) ?? juengster?.monat ?? null;
  if (!basisMonat) {
    throw new Fachfehler(
      l.basis.seit
        ? `Die Miete wurde am ${l.basis.seit} ohne Indexanpassung geändert; den Indexmonat aus dem letzten Erhöhungsschreiben als basis_monat angeben.`
        : 'Der Indexmonat der letzten Mietfestsetzung ist unbekannt; bitte basis_monat angeben (Mietvertrag oder letztes Erhöhungsschreiben).',
    );
  }
  if (!neuMonat) throw new Fachfehler('Es liegt noch kein VPI vor.');
  const vpiAlt = vpiImMonat(l.reihe.werte, basisMonat);
  const vpiNeu = vpiImMonat(l.reihe.werte, neuMonat);
  if (vpiAlt === null) {
    const ersterMonat = l.reihe.werte[0]?.monat;
    throw new Fachfehler(
      juengster && basisMonat > juengster.monat
        ? `Der Index für ${basisMonat} ist noch nicht veröffentlicht (jüngster: ${juengster.monat}); es gibt noch nichts anzupassen.`
        : ersterMonat && basisMonat < ersterMonat
          ? `Die VPI-Reihe beginnt ${ersterMonat}; für ${basisMonat} den Indexmonat aus dem letzten Erhöhungsschreiben als basis_monat angeben.`
          : `Für ${basisMonat} liegt kein Indexstand vor.`,
    );
  }
  if (vpiNeu === null) throw new Fachfehler(`Für ${neuMonat} liegt kein Indexstand vor (jüngster: ${juengster?.monat ?? '—'}).`);
  if (!(neuMonat > basisMonat)) {
    throw new Fachfehler(
      juengster && neuMonat === juengster.monat && basisMonat === juengster.monat
        ? `Die letzte Festsetzung beruht schon auf dem jüngsten veröffentlichten Index (${neuMonat}); es gibt noch nichts anzupassen.`
        : 'Der neue Indexstand muss nach dem der letzten Mietfestsetzung liegen.',
    );
  }
  const kaltmiete = Number(l.v.kaltmiete) || 0;
  const berechnet = berechneIndexmiete(kaltmiete, vpiAlt, vpiNeu);
  if (!berechnet) throw new Fachfehler('Ohne Kaltmiete am Vertrag lässt sich nicht rechnen.');
  const neueKaltmiete = typeof e.neue_kaltmiete === 'number' ? cent(e.neue_kaltmiete) : berechnet.neueKaltmiete;
  const zugangAm = (e.zugang_am as string | undefined) ?? heute;
  const pruefung = pruefeIndexanpassung({
    alteKaltmiete: kaltmiete,
    neueKaltmiete,
    ergebnis: berechnet,
    zugangAm,
    heute,
    mietbeginn: l.v.start_datum,
    fruehesteAnpassung: l.frueheste,
    vertragsende: getVertragsende(l.v) || null,
    mietanpassungArt: l.v.mietanpassung_art,
  });
  return { basisMonat, neuMonat, vpiAlt, vpiNeu, kaltmiete, berechnet, neueKaltmiete, zugangAm, pruefung };
}

const INDEX_EINGABE = {
  mietvertrag_id: ID('Mietvertrag'),
  basis_monat: MONAT_FELD('Indexmonat der letzten Mietfestsetzung JJJJ-MM (Standard: aus Vertrag bzw. letzter Indexanpassung)'),
  neu_monat: MONAT_FELD('Neuer Indexmonat JJJJ-MM (Standard: jüngster veröffentlichter)'),
  zugang_am: DATUM_FELD('Tag, an dem die Erklärung dem Mieter zugeht (Standard: heute)'),
  neue_kaltmiete: { type: 'number', minimum: 1, maximum: 100_000, description: 'Verlangte neue Kaltmiete; höchstens das Ergebnis (Standard: das Ergebnis)' } as Schema,
};

const indexmieteBerechnen: Werkzeug = {
  name: 'indexmiete_berechnen',
  titel: 'Indexmiete berechnen',
  beschreibung:
    'Rechnet eine Indexanpassung nach § 557b BGB wie der Rechner der App: Kaltmiete × neuer VPI ÷ VPI der letzten ' +
    'Festsetzung, auf den Cent abgerundet; wirksam ab Beginn des übernächsten Monats nach Zugang; ein Jahr Sperrfrist. ' +
    'Nennt den Basismonat und woher er stammt, und ob sich die Anpassung so erfassen ließe. Ändert nichts.',
  eingabe: objekt(INDEX_EINGABE, ['mietvertrag_id']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const l = await indexLage(ctx, e.mietvertrag_id as string);
    const r = rechne(l, e, ctx.heute);
    return {
      mietvertrag_id: l.v.id,
      kaltmiete_bisher: r.kaltmiete,
      basis: { monat: r.basisMonat, vpi: r.vpiAlt, herkunft: e.basis_monat ? 'angegeben' : l.basis.quelle },
      neu: { monat: r.neuMonat, vpi: r.vpiNeu },
      vpi_basisjahr: l.reihe.basisjahr,
      veraenderung_prozent: Math.round(r.berechnet.veraenderungProzent * 100) / 100,
      hoechste_neue_kaltmiete: r.berechnet.neueKaltmiete,
      erhoehung_euro: r.berechnet.veraenderungEuro,
      fruehestens_wirksam: l.frueheste,
      fruehester_zugang: l.frueheste ? fruehesterZugang(l.frueheste) : null,
      zugang_am: r.zugangAm,
      erfassbar: 'wirksamAb' in r.pruefung && !l.vereinbart,
      wirksam_ab: 'wirksamAb' in r.pruefung ? r.pruefung.wirksamAb : null,
      hinderungsgrund: l.vereinbart
        ? `Es ist schon eine Erhöhung vereinbart (wirksam ab ${l.vereinbart.wirksam_ab}).`
        : 'fehler' in r.pruefung ? r.pruefung.fehler : null,
      hinweis: 'Das Schreiben an den Mieter entsteht außerhalb der App; erfasst wird mit indexanpassung_erfassen, sobald es verschickt ist.',
    };
  },
};

const indexanpassungErfassen: Werkzeug = {
  name: 'indexanpassung_erfassen',
  titel: 'Indexanpassung erfassen',
  beschreibung:
    'Erfasst eine verschickte Indexanpassung nach § 557b BGB als Vorgang, wie „Indexanpassung erfassen“ im Rechner der ' +
    'App: Der Mieter muss nicht zustimmen; die neue Kaltmiete gilt ab dem Wirksamkeitstag (der Nachtlauf stellt um, ' +
    'liegt er im laufenden Monat, sofort). Erst indexmiete_berechnen und dem Nutzer zeigen; nur mit seinem Einverständnis.',
  eingabe: objekt({ ...INDEX_EINGABE, zugang_am: DATUM_FELD('Tag, an dem die Erklärung dem Mieter zugeht bzw. zuging') }, ['mietvertrag_id', 'zugang_am']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const l = await indexLage(ctx, e.mietvertrag_id as string);
    if (l.vereinbart) throw new Fachfehler(`Für diesen Vertrag ist schon eine Erhöhung vereinbart (wirksam ab ${l.vereinbart.wirksam_ab}). Eine weitere ist erst danach möglich.`);
    const r = rechne(l, e, ctx.heute);
    if ('fehler' in r.pruefung) throw new Fachfehler(r.pruefung.fehler);
    const wirksamAb = r.pruefung.wirksamAb;
    // utils/mieterhoehungVorgang.ts (indexanpassungAlsVorgangAnlegen → anlegenUndZustimmen)
    const { data: vorgang, error } = await ctx.db.from('mieterhoehungen')
      .insert({
        mietvertrag_id: l.v.id,
        verlangt_am: r.zugangAm,
        wirksam_ab: wirksamAb,
        alte_kaltmiete: r.kaltmiete,
        alte_betriebskosten: Number(l.v.betriebskosten) || 0,
        neue_kaltmiete: r.neueKaltmiete,
        neue_betriebskosten: Number(l.v.betriebskosten) || 0,
        begruendungsart: 'index',
        begruendung_text: indexBegruendungText({ monat: r.basisMonat, wert: r.vpiAlt }, { monat: r.neuMonat, wert: r.vpiNeu }, l.reihe.basisjahr),
        index_alt_monat: `${r.basisMonat}-01`,
        index_alt_wert: r.vpiAlt,
        index_neu_monat: `${r.neuMonat}-01`,
        index_neu_wert: r.vpiNeu,
        status: 'verlangt',
      })
      .select('id')
      .single();
    if (error || !vorgang) throw erhoehungsFehler(error ?? { message: 'keine Zeile' }, 'Indexanpassung anlegen');
    const { data: zustimmung, error: rpcFehler } = await ctx.db.rpc('mieterhoehung_zustimmen', { p_mieterhoehung_id: vorgang.id });
    if (rpcFehler) {
      // Nur solange er offen ist (wie anlegenUndZustimmen): Ohne Zustimmung hätte der Vorgang keinen Sinn
      const { data: weg, error: loeschFehler } = await ctx.db.from('mieterhoehungen').delete().eq('id', vorgang.id).eq('status', 'verlangt').select('id');
      if (loeschFehler || !weg || weg.length === 0) {
        throw new Fachfehler('Die Indexanpassung ließ sich nicht übernehmen, und der Vorgang konnte nicht zurückgenommen werden. Bitte in der App unter Mieterhöhung prüfen.');
      }
      throw erhoehungsFehler(rpcFehler, 'Indexanpassung erfassen');
    }
    return {
      ok: true,
      mieterhoehung_id: vorgang.id,
      alte_kaltmiete: r.kaltmiete,
      neue_kaltmiete: r.neueKaltmiete,
      wirksam_ab: wirksamAb,
      sofort_uebernommen: zustimmung?.status === 'wirksam',
      nachberechnete_monate: zustimmung?.nachberechnete_monate ?? 0,
      // Bei sofortiger Übernahme ändert sich die Vertragsmiete gleich mit
      vorher: { kaltmiete: r.kaltmiete },
    };
  },
};

export const STAMMDATEN_WERKZEUGE: readonly Werkzeug[] = [
  objektAendern,
  einheitAendern,
  darlehenAnlegen,
  darlehenObjekteSetzen,
  darlehenLoeschen,
  marktdatenAnzeigen,
  marktdatenKorrigieren,
  indexmieteBerechnen,
  indexanpassungErfassen,
];
