// Korrespondenzanschriften über Claude (17.12.2026): Wohin geht Post an einen Mieter, der ausgezogen ist?
//
// Drei Anschriften, die nichts miteinander zu tun haben: die Mietsache (am Objekt), die Anschrift bei Vertragsschluss
// (mieter.strasse … — steht im Mietvertrag, mieter_aendern) und die Korrespondenzanschrift (diese Tabelle, je Mieter
// mit „gilt ab“). Schreiben wählen nach _shared/korrespondenzanschrift.ts. Die Werkzeuge bilden den Dialog
// KorrespondenzanschriftDialog.tsx (services/korrespondenzanschriftService.ts) nach; RLS: nur Admins.

import { DATUM_FELD, ID, istKalendertag, objekt, TEXT, type Schema } from '../eingabe.ts';
import { ergebnis, Fachfehler, genauEine, loescheZeile, mieterBezeichnung, NUR_ADMIN, type DbFehler, type Kontext, type Werkzeug } from '../werkzeug.ts';
import {
  ANLASS_TEXT,
  KORRESPONDENZ_SPALTEN,
  KORRESPONDENZ_TABELLE,
  anschriftZeilen,
  geltendeAnschrift,
  istLandCode,
  kuenftigeAnschrift,
  landName,
  normalisiereAnschrift,
  pruefeAnschrift,
  quelleText,
  type AnschriftAnlass,
  type Korrespondenzanschrift,
  type Postanschrift,
} from '../../_shared/korrespondenzanschrift.ts';
import { ladeKorrespondenzanschriften, waehleAnschrift } from '../anschriften.ts';
import { objektAdresseZeilen } from '../../_shared/nebenkostenBerechnung.ts';
import { getVertragsende } from '../../_shared/mietkonto.ts';

const ANSCHRIFT_FELDER: Record<string, Schema> = {
  land: { type: 'string', pattern: '^[A-Za-z]{2}$', description: 'Land als ISO-Code mit zwei Buchstaben (DE, AT, CH, PL, US, GB …); Standard DE' },
  zusatz: TEXT('Zusatz über der Straße: c/o, Wohnungsnummer, Firma', 120),
  strasse: TEXT('Straße und Hausnummer in der Schreibweise des Landes, oder „Postfach 12 34“', 120),
  plz: TEXT('Postleitzahl (in Deutschland fünf Ziffern)', 12),
  ort: TEXT('Ort', 120),
  region: TEXT('Bundesstaat oder Provinz — Pflicht für US, CA, AU (z. B. „NY“)', 60),
  bemerkung: TEXT('Bemerkung, etwa woher die Anschrift stammt (Nachsendeantrag, Mail des Mieters)', 500),
};

interface MieterZeile {
  id: string;
  vorname: string | null;
  nachname: string | null;
  firmenname: string | null;
  strasse: string | null;
  hausnummer: string | null;
  plz: string | null;
  ort: string | null;
}
const MIETER_SPALTEN = 'id, vorname, nachname, firmenname, strasse, hausnummer, plz, ort';

const text = (wert: unknown): string => (typeof wert === 'string' ? wert.trim() : '');

/** Anschrift bei Vertragsschluss (mieter.*) in einer Zeile, oder null */
function vertragsschlussAnschrift(m: MieterZeile): string | null {
  const strasse = [m.strasse, m.hausnummer].map((t) => (t ?? '').trim()).filter(Boolean).join(' ');
  const ort = [m.plz, m.ort].map((t) => (t ?? '').trim()).filter(Boolean).join(' ');
  return [strasse, ort].filter(Boolean).join(', ') || null;
}

function anzeige(a: Korrespondenzanschrift, stichtag: string, geltend: Korrespondenzanschrift | null, kuenftig: Korrespondenzanschrift | null) {
  return {
    id: a.id,
    gueltig_ab: a.gueltig_ab,
    stand: a === geltend ? 'gilt jetzt' : a === kuenftig ? 'gilt künftig' : a.gueltig_ab > stichtag ? 'gilt später' : 'früher',
    anschrift: anschriftZeilen(a).join(', '),
    land: a.land,
    anlass: ANLASS_TEXT[(a.anlass ?? 'nachtrag') as AnschriftAnlass] ?? a.anlass,
    mietvertrag_id: a.mietvertrag_id ?? null,
    bemerkung: a.bemerkung ?? null,
    eingetragen_ueber: a.kanal === 'claude' ? 'Claude' : 'App',
  };
}

/** Fachliche Meldung zu einem Schreibfehler — Wortlaut wie anschriftFehlerText der App */
function anschriftFehler(fehler: DbFehler, was: string): Fachfehler {
  console.error(`[mcp] ${was}:`, fehler.code ?? '', fehler.message);
  if (fehler.code === '23505') {
    return new Fachfehler(
      'Für diesen Tag ist bei diesem Mieter schon eine Anschrift hinterlegt. Bitte die vorhandene mit ' +
        'korrespondenzanschrift_korrigieren ändern oder ein anderes gueltig_ab wählen.',
    );
  }
  if (fehler.code === '23514') return new Fachfehler('Die Anschrift ist unvollständig oder die Postleitzahl passt nicht zum Land.');
  if (fehler.code === '42501') return new Fachfehler('Keine Berechtigung, Anschriften der Mieter zu ändern.');
  return new Fachfehler(`${was} ist fehlgeschlagen.`);
}

/** Die Felder einer Anschrift aus der Eingabe, geprüft und normalisiert — wie zeile() im Service der App */
export function anschriftAusEingabe(e: Record<string, unknown>, bisher?: Korrespondenzanschrift): Postanschrift & { gueltig_ab: string; bemerkung: string | null } {
  const wert = (feld: string, alt: string | null | undefined) => (e[feld] !== undefined ? text(e[feld]) : (alt ?? ''));
  const land = (wert('land', bisher?.land) || 'DE').toUpperCase();
  // Wechselt das Land, gehört die alte Region (z. B. „NY“) nicht mehr dazu (Review 17.12.2026)
  const landGewechselt = !!bisher && land !== (bisher.land ?? 'DE').toUpperCase();
  const roh: Postanschrift = {
    land,
    zusatz: wert('zusatz', bisher?.zusatz),
    strasse: wert('strasse', bisher?.strasse),
    plz: wert('plz', bisher?.plz),
    ort: wert('ort', bisher?.ort),
    region: landGewechselt && e.region === undefined ? '' : wert('region', bisher?.region),
  };
  const fehler = pruefeAnschrift(roh);
  const gueltigAb = wert('gueltig_ab', bisher?.gueltig_ab);
  // Wie die App (istKalendertag): ein Tippfehler im Jahr wäre sonst still eine Anschrift „ab 2206“
  if (!gueltigAb) fehler.push('Bitte angeben, ab wann die Anschrift gilt (gueltig_ab).');
  else if (!istKalendertag(gueltigAb) || gueltigAb < '1990-01-01' || gueltigAb > '2100-12-31') fehler.push('gueltig_ab muss ein Tag zwischen 1990 und 2100 sein.');
  if (fehler.length > 0) throw new Fachfehler(fehler.join(' '));
  const a = normalisiereAnschrift(roh);
  return {
    land: a.land,
    zusatz: a.zusatz ?? null,
    strasse: a.strasse,
    plz: a.plz ?? null,
    ort: a.ort,
    region: a.region ?? null,
    gueltig_ab: gueltigAb,
    bemerkung: wert('bemerkung', bisher?.bemerkung) || null,
  };
}

async function ladeAnschrift(ctx: Kontext, id: string): Promise<Korrespondenzanschrift> {
  return genauEine<Korrespondenzanschrift>(
    await ctx.db.from(KORRESPONDENZ_TABELLE).select(KORRESPONDENZ_SPALTEN).eq('id', id).maybeSingle(),
    'Korrespondenzanschrift',
  );
}

const anzeigen: Werkzeug = {
  name: 'mieter_anschriften_anzeigen',
  titel: 'Anschriften eines Mieters oder Vertrags',
  beschreibung:
    'Zeigt, wohin Post geht: je Mieter die Anschrift bei Vertragsschluss (steht im Mietvertrag) und alle ' +
    'Korrespondenzanschriften mit „gilt ab“; mit mietvertrag_id dazu die Mietsache, das Vertragsende und die Anschrift, ' +
    'die ein Schreiben am Stichtag tragen würde — samt Hinweis, wenn nach dem Auszug keine neue Anschrift bekannt ist.',
  eingabe: objekt({
    mieter_id: ID('ID eines Mieters'),
    mietvertrag_id: ID('ID eines Mietvertrags — zeigt alle Mieter des Vertrags'),
    stichtag: DATUM_FELD('Briefdatum, für das die Anschrift gewählt wird; Standard heute'),
  }),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const stichtag = (e.stichtag as string | undefined) ?? ctx.heute;
    if (!e.mieter_id === !e.mietvertrag_id) throw new Fachfehler('Bitte genau eines angeben: mieter_id oder mietvertrag_id.');

    let mieter: MieterZeile[];
    let vertrag: { id: string; start_datum: string | null; ende_datum: string | null; kuendigungsdatum: string | null; neue_anschrift: string | null; einheit_id: string | null } | null = null;
    if (e.mieter_id) {
      mieter = [genauEine<MieterZeile>(await ctx.db.from('mieter').select(MIETER_SPALTEN).eq('id', e.mieter_id).maybeSingle(), 'Mieter')];
    } else {
      vertrag = genauEine(
        await ctx.db.from('mietvertrag').select('id, einheit_id, start_datum, ende_datum, kuendigungsdatum, neue_anschrift').eq('id', e.mietvertrag_id).maybeSingle(),
        'Mietvertrag',
      );
      const zeilen = ergebnis<Array<{ mieter: MieterZeile | null }> | null>(
        await ctx.db.from('mietvertrag_mieter')
          .select(`position, mieter:mieter!mietvertrag_mieter_mieter_id_fkey(${MIETER_SPALTEN})`)
          .eq('mietvertrag_id', e.mietvertrag_id)
          .order('position'),
        'Vertragsmieter lesen',
      ) ?? [];
      mieter = zeilen.map((z) => z.mieter).filter((m): m is MieterZeile => !!m);
    }

    const anschriften = await ladeKorrespondenzanschriften(ctx, mieter.map((m) => m.id));
    const jeMieter = mieter.map((m) => {
      const eigene = anschriften.filter((a) => a.mieter_id === m.id).sort((a, b) => b.gueltig_ab.localeCompare(a.gueltig_ab));
      const geltend = geltendeAnschrift(eigene, m.id, stichtag);
      const kuenftig = kuenftigeAnschrift(eigene, m.id, stichtag);
      return {
        mieter_id: m.id,
        name: mieterBezeichnung(m),
        anschrift_bei_vertragsschluss: vertragsschlussAnschrift(m),
        korrespondenzanschriften: eigene.map((a) => anzeige(a, stichtag, geltend, kuenftig)),
      };
    });
    if (!vertrag) return { stichtag, mieter: jeMieter };

    const einheit = vertrag.einheit_id
      ? ergebnis<{ immobilie_id: string | null } | null>(await ctx.db.from('einheiten').select('immobilie_id').eq('id', vertrag.einheit_id).maybeSingle(), 'Einheit lesen')
      : null;
    const immobilie = einheit?.immobilie_id
      ? ergebnis<{ adresse: string | null; strasse: string | null; hausnummer: string | null; plz: string | null; ort: string | null } | null>(
        await ctx.db.from('immobilien').select('adresse, strasse, hausnummer, plz, ort').eq('id', einheit.immobilie_id).maybeSingle(),
        'Objekt lesen',
      )
      : null;
    const wahl = mieter.length > 0
      ? waehleAnschrift(
        { mieter: mieter.map((m) => ({ id: m.id, name: mieterBezeichnung(m) })), anschriften, objekt: immobilie, vertrag, stichtag },
        {},
      )
      : null;
    return {
      stichtag,
      mietvertrag_id: vertrag.id,
      vertragsende: getVertragsende(vertrag),
      mietsache: immobilie ? objektAdresseZeilen(immobilie).join(', ') || null : null,
      schreiben_gehen_an: wahl
        ? {
          anschrift: wahl.zeilen.join(', '),
          herkunft: quelleText(wahl.herkunft),
          neue_anschrift_fehlt: wahl.herkunft.fehlt,
          hinweise: wahl.herkunft.hinweise,
        }
        : null,
      mieter: jeMieter,
    };
  },
};

const hinterlegen: Werkzeug = {
  name: 'korrespondenzanschrift_hinterlegen',
  titel: 'Neue Postanschrift eines Mieters hinterlegen',
  beschreibung:
    'Hinterlegt, wohin Post an Mieter ab einem Tag geht — etwa die neue Anschrift nach dem Auszug (anlass „auszug“) ' +
    'oder eine später mitgeteilte (anlass „nachtrag“). Für alle genannten Mieter dieselbe Anschrift. Die Anschrift bei ' +
    'Vertragsschluss und die Mietsache bleiben unverändert; schon erstellte Schreiben auch. In- und Ausland.',
  eingabe: objekt({
    mieter_ids: { type: 'array', items: ID('ID eines Mieters'), minItems: 1, maxItems: 10, description: 'IDs der Mieter (Mitmieter einzeln nennen)' },
    ...ANSCHRIFT_FELDER,
    gueltig_ab: DATUM_FELD('Ab wann Post dorthin geht; Standard heute (nach dem Auszug: Tag nach dem Vertragsende)'),
    anlass: { type: 'string', enum: ['auszug', 'nachtrag'], description: 'auszug = beim Auszug mitgeteilt, nachtrag = später; Standard nachtrag' },
    mietvertrag_id: ID('Vertrag, zu dessen Auszug die Anschrift gehört (optional)'),
  }, ['mieter_ids', 'strasse', 'ort']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    if (e.land !== undefined && !istLandCode(text(e.land).toUpperCase())) throw new Fachfehler('Bitte ein Land als ISO-Code angeben (z. B. DE, AT, PL).');
    const werte = anschriftAusEingabe({ ...e, gueltig_ab: e.gueltig_ab ?? ctx.heute });
    const ids = [...new Set(e.mieter_ids as string[])];
    // services/korrespondenzanschriftService.ts (hinterlegeAnschrift) — je Mieter eine Zeile; ein Insert für alle,
    // damit nicht ein Teil gespeichert wird und der Rest an einer Dublette scheitert
    const { data, error } = await ctx.db
      .from(KORRESPONDENZ_TABELLE)
      .insert(ids.map((mieterId) => ({
        ...werte,
        mieter_id: mieterId,
        anlass: (e.anlass as string | undefined) ?? 'nachtrag',
        mietvertrag_id: (e.mietvertrag_id as string | undefined) ?? null,
      })))
      .select('id, mieter_id');
    if (error) throw anschriftFehler(error, 'Anschrift hinterlegen');
    const zeilen = (data ?? []) as Array<{ id: string; mieter_id: string }>;
    if (zeilen.length !== ids.length) throw new Fachfehler('Anschrift hinterlegen: keine Berechtigung oder Mieter nicht gefunden.');
    return {
      ok: true,
      anschrift: anschriftZeilen(werte).join(', '),
      land: landName(werte.land),
      gueltig_ab: werte.gueltig_ab,
      hinterlegt: zeilen.map((z) => ({ id: z.id, mieter_id: z.mieter_id })),
      hinweis: 'Schreiben mit Briefdatum ab diesem Tag gehen an diese Anschrift. Schon erstellte Schreiben bleiben, wie sie sind.',
    };
  },
};

const korrigieren: Werkzeug = {
  name: 'korrespondenzanschrift_korrigieren',
  titel: 'Hinterlegte Postanschrift korrigieren',
  beschreibung:
    'Korrigiert eine hinterlegte Korrespondenzanschrift (Tippfehler, falsches „gilt ab“). Nur die angegebenen Felder; ' +
    'leerer Text löscht Zusatz, Region oder Bemerkung. Ist der Mieter erneut umgezogen, stattdessen mit ' +
    'korrespondenzanschrift_hinterlegen eine neue Anschrift ab dem Umzugstag anlegen — so bleibt die alte nachvollziehbar.',
  eingabe: objekt({
    anschrift_id: ID('ID der Anschrift aus mieter_anschriften_anzeigen'),
    ...ANSCHRIFT_FELDER,
    gueltig_ab: DATUM_FELD('Ab wann Post dorthin geht'),
  }, ['anschrift_id']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const bisher = await ladeAnschrift(ctx, e.anschrift_id as string);
    if (e.land !== undefined && !istLandCode(text(e.land).toUpperCase())) throw new Fachfehler('Bitte ein Land als ISO-Code angeben (z. B. DE, AT, PL).');
    const werte = anschriftAusEingabe(e, bisher);
    const vorher = { anschrift: anschriftZeilen(bisher).join(', '), gueltig_ab: bisher.gueltig_ab };
    // Wie aendereZeile, aber mit den Meldungen der App (Dublette am selben Tag)
    const { data, error } = await ctx.db.from(KORRESPONDENZ_TABELLE).update(werte).eq('id', bisher.id).select('id');
    if (error) throw anschriftFehler(error, 'Anschrift korrigieren');
    if (!data || data.length === 0) throw new Fachfehler('Anschrift korrigieren: Datensatz nicht gefunden oder keine Berechtigung.');
    return {
      ok: true,
      anschrift_id: bisher.id,
      vorher,
      nachher: { anschrift: anschriftZeilen(werte).join(', '), gueltig_ab: werte.gueltig_ab },
    };
  },
};

const entfernen: Werkzeug = {
  name: 'korrespondenzanschrift_entfernen',
  titel: 'Hinterlegte Postanschrift entfernen',
  beschreibung:
    'Entfernt eine versehentlich hinterlegte Korrespondenzanschrift. Danach gilt wieder die vorherige — oder, ohne ' +
    'eine, die Mietsache. Schon erstellte Schreiben bleiben unverändert. Vorher nachfragen.',
  eingabe: objekt({ anschrift_id: ID('ID der Anschrift aus mieter_anschriften_anzeigen') }, ['anschrift_id']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    const bisher = await ladeAnschrift(ctx, e.anschrift_id as string);
    await loescheZeile(ctx, KORRESPONDENZ_TABELLE, bisher.id as string, 'Anschrift entfernen');
    return { ok: true, entfernt: { anschrift: anschriftZeilen(bisher).join(', '), gueltig_ab: bisher.gueltig_ab, mieter_id: bisher.mieter_id } };
  },
};

export const ANSCHRIFTEN_WERKZEUGE: Werkzeug[] = [anzeigen, hinterlegen, korrigieren, entfernen];
