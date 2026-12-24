// MCP-Werkzeuge für Zähler und Ablesungen (seit 23.12.2026 eigene Datei, vorher in pflege.ts).
// Ein Zähler ist ein Gerät mit eigener ID (Tabelle zaehler), die Nummer nur eine Eigenschaft. Berichtigen, Wechsel und
// Ein-/Auszugsstände laufen über dieselben Datenbankfunktionen wie in der App (src/lib/zaehler.ts), Deutung und
// Verbrauch über _shared/zaehler.ts.

import { DATUM_FELD, ID, objekt, TEXT } from '../eingabe.ts';
import { aendereZeile, ALLE, alleZeilen, ergebnis, Fachfehler, genauEine, type Kontext, NUR_ADMIN, schreibfehler, type Werkzeug } from '../werkzeug.ts';
import {
  einheitZaehlerarten,
  hausanschlussZaehlerarten,
  hausanschlussZweiterZaehler,
  type ObjektZaehlerKonfiguration,
  ZAEHLERART_BEZEICHNUNG,
} from '../../_shared/zaehlerarten.ts';
import {
  ablesungHerkunft,
  deuteZaehlernummer,
  juengsteAblesung,
  normalisiereZaehlernummer,
  verbrauchGrundText,
  type Vertragsstand,
  vertragsstand,
  vertragsverbrauch,
  type Zaehler,
  zaehlerAmTag,
  type Zaehlerablesung,
} from '../../_shared/zaehler.ts';

export const EINHEIT_ZAEHLER = ['strom', 'gas', 'kaltwasser', 'warmwasser'] as const;
export const OBJEKT_ZAEHLER = ['strom', 'gas', 'wasser'] as const;

export const ZAEHLER_SPALTEN = 'id, einheit_id, immobilie_id, zaehler_typ, nummer, status, eingebaut_am, ausgebaut_am';
export const ABLESUNG_SPALTEN = 'id, einheit_id, immobilie_id, zaehler_id, zaehler_typ, zaehler_nummer, stand, datum, quelle, mietvertrag_id, erfassung, erstellt_am, protokoll_pfad';

export type AblesungZeile = Zaehlerablesung & { einheit_id: string | null; immobilie_id: string | null; zaehler_nummer: string | null; erfassung?: string | null };

// ---------- reine Fachlogik (Vitest) ----------

export interface ZaehlerSpalten {
  stand: string;
  datum: string;
  nummer: string;
  /** zaehler_typ in zaehler und zaehlerstand_historie */
  typ: string;
}

/** Spalten eines Zählers: an der Einheit `<art>_stand_aktuell`, am Objekt `allgemein_<art>_stand[_2]` (ZaehlerVerwaltung.tsx) */
export function zaehlerSpalten(ort: 'einheit' | 'objekt', art: string, satz: 1 | 2 = 1): ZaehlerSpalten {
  if (ort === 'einheit') {
    if (!(EINHEIT_ZAEHLER as readonly string[]).includes(art)) throw new Fachfehler(`Zähler an der Einheit: ${EINHEIT_ZAEHLER.join(', ')}`);
    if (satz !== 1) throw new Fachfehler('Einen zweiten Zählersatz gibt es nur am Objekt.');
    return { stand: `${art}_stand_aktuell`, datum: `${art}_stand_datum`, nummer: `${art}_zaehler`, typ: art };
  }
  if (!(OBJEKT_ZAEHLER as readonly string[]).includes(art)) throw new Fachfehler(`Hausanschlusszähler: ${OBJEKT_ZAEHLER.join(', ')}`);
  const n = satz === 2 ? '_2' : '';
  return { stand: `allgemein_${art}_stand${n}`, datum: `allgemein_${art}_datum${n}`, nummer: `allgemein_${art}_zaehler${n}`, typ: `${art}${n}` };
}

/**
 * Hat das Objekt diesen Zähler? Wie Zählerverwaltung und Hausmeister-Ansicht der App, die abgewählte Zählerarten gar
 * nicht erst anbieten (_shared/zaehlerarten.ts, seit 26.11.2026 auch hier).
 */
export function zaehlerVorhanden(
  ort: 'einheit' | 'objekt',
  art: string,
  satz: 1 | 2,
  konfig: ObjektZaehlerKonfiguration | null | undefined,
): boolean {
  if (ort === 'einheit') return (einheitZaehlerarten(konfig) as string[]).includes(art);
  return ((satz === 2 ? hausanschlussZweiterZaehler(konfig) : hausanschlussZaehlerarten(konfig)) as string[]).includes(art);
}

const deutsch = (iso: string | null | undefined): string => (iso ? iso.slice(0, 10).split('-').reverse().join('.') : 'unbekannt');

/** Zähler für Antworten und Fehlermeldungen: „Nr. 8 DEL23 (ausgebaut 18.04.2026, zaehler_id …)“ */
const zaehlerText = (z: Zaehler): string =>
  `Nr. ${z.nummer ?? 'unbekannt'} (${z.status === 'eingebaut' ? `eingebaut${z.eingebaut_am ? ` ${deutsch(z.eingebaut_am)}` : ''}` : `ausgebaut ${deutsch(z.ausgebaut_am)}`}, zaehler_id ${z.id})`;

/**
 * Zu welchem Zähler eine Ablesung gehört: der genannte, sonst der am Tag eingebaute. Ist das nicht eindeutig, wird
 * nachgefragt statt geraten. `null`: Am Platz gibt es noch keinen Zähler, die Datenbank legt ihn mit der Ablesung an.
 */
export function zaehlerFuerAblesung(amPlatz: Zaehler[], ablesungen: AblesungZeile[], datum: string, zaehlerId?: string): Zaehler | null {
  if (zaehlerId) {
    const z = amPlatz.find((x) => x.id === zaehlerId);
    if (!z) throw new Fachfehler('Der Zähler gehört nicht zu diesem Platz. Die zaehler_id steht in zaehlerstaende_anzeigen.');
    return z;
  }
  if (amPlatz.length === 0) return null;
  const moeglich = zaehlerAmTag(amPlatz, ablesungen, datum);
  if (moeglich.length === 1) return moeglich[0];
  throw new Fachfehler(
    `Welcher Zähler war am ${deutsch(datum)} eingebaut? Bitte die zaehler_id angeben: ${(moeglich.length > 0 ? moeglich : amPlatz).map(zaehlerText).join('; ')}.`,
  );
}

/** Ein- oder Auszugsstand für die Antwort — mit Ablesetag und Zähler, oder dem Hinweis, dass beides fehlt */
function standText(s: Vertragsstand) {
  if (s.art === 'fehlt') return null;
  if (s.art === 'ohne_ablesung') return { stand: s.stand, abgelesen_am: null, hinweis: 'Steht nur am Vertrag; Ablesetag und Zähler sind nicht bekannt.' };
  return {
    stand: s.stand,
    abgelesen_am: s.ablesung.datum,
    zaehler_id: s.ablesung.zaehler_id,
    zaehlernummer: (s.ablesung as AblesungZeile).zaehler_nummer ?? null,
    herkunft: ablesungHerkunft(s.ablesung.quelle),
    ablesung_id: s.ablesung.id,
  };
}

/** Zählerstände und Verbrauch eines Vertrags, gerechnet wie die Vertragsansicht (MietvertragMeterReadings.tsx) */
export function vertragszaehler(
  vertrag: { id: string } & Record<string, unknown>,
  ende: string | null,
  zaehler: Zaehler[],
  ablesungen: AblesungZeile[],
  heute: string,
) {
  const beendet = !!ende && ende.slice(0, 10) < heute;
  return EINHEIT_ZAEHLER.flatMap((art) => {
    const wert = (anlass: string) => vertrag[`${art}_${anlass}`] as number | string | null | undefined;
    const r = vertragsverbrauch({ vertragId: vertrag.id, typ: art, beendet, einzugAmVertrag: wert('einzug'), auszugAmVertrag: wert('auszug'), zaehler, ablesungen, heute, mietbeginn: vertrag.start_datum as string | null });
    const auszug = standText(vertragsstand(vertrag.id, art, 'auszug', wert('auszug'), ablesungen));
    if (r.einzug.art === 'fehlt' && !auszug && !zaehler.some((z) => z.zaehler_typ === art)) return [];
    return [{
      art,
      einzug: standText(r.einzug),
      auszug,
      verbrauch: r.verbrauch,
      gerechnet_bis: r.bis ? { datum: r.bis.datum, stand: Number(r.bis.stand) } : null,
      zaehlerwechsel: r.wechsel,
      ...(r.verbrauch === null ? { nicht_berechenbar: r.gruende.map(verbrauchGrundText) } : {}),
    }];
  });
}

// ---------- Lesen ----------

/** Alle Zähler und Ablesungen eines Platzes (Einheit oder Hausanschlüsse eines Objekts) */
export async function ladeZaehlerplatz(ctx: Kontext, ort: { ort: 'einheit' | 'objekt'; id: string }): Promise<{ zaehler: Zaehler[]; ablesungen: AblesungZeile[] }> {
  // deno-lint-ignore no-explicit-any
  const amOrt = (q: any) => (ort.ort === 'einheit' ? q.eq('einheit_id', ort.id) : q.eq('immobilie_id', ort.id).is('einheit_id', null));
  const [zaehler, ablesungen] = await Promise.all([
    alleZeilen<Zaehler>((von, bis) => amOrt(ctx.db.from('zaehler').select(ZAEHLER_SPALTEN)).order('id').range(von, bis), 'Zähler'),
    alleZeilen<AblesungZeile>((von, bis) => amOrt(ctx.db.from('zaehlerstand_historie').select(ABLESUNG_SPALTEN)).order('datum', { ascending: false }).order('id').range(von, bis), 'Ablesungen'),
  ]);
  return { zaehler, ablesungen };
}

/** Welche Zähler ein Objekt hat (Migration 20261124100000) */
export const ZAEHLERARTEN_SPALTEN = 'hat_wasser, hat_strom, hat_gas, zaehlerarten_einheiten, hausanschluss_zweiter_zaehler';

/** Bricht ab, wenn das Objekt diesen Zähler laut seinen Zählerarten nicht hat */
async function pruefeZaehlerart(ctx: Kontext, ort: { ort: 'einheit' | 'objekt'; id: string }, art: string, satz: 1 | 2): Promise<void> {
  let objektId: string | null = ort.ort === 'objekt' ? ort.id : null;
  if (ort.ort === 'einheit') {
    const einheit = genauEine<{ id: string; immobilie_id?: string | null }>(
      await ctx.db.from('einheiten').select('id, immobilie_id').eq('id', ort.id).maybeSingle(),
      'Einheit',
    );
    objektId = einheit.immobilie_id ?? null;
  }
  if (!objektId) return;
  const konfig = ergebnis<ObjektZaehlerKonfiguration | null>(
    await ctx.db.from('immobilien').select(`id, ${ZAEHLERARTEN_SPALTEN}`).eq('id', objektId).maybeSingle(),
    'Lesen: Objekt',
  );
  if (!konfig && ort.ort === 'objekt') throw new Fachfehler('Objekt nicht gefunden oder kein Zugriff.');
  if (!konfig || zaehlerVorhanden(ort.ort, art, satz, konfig)) return;
  const was = ort.ort === 'einheit'
    ? `Die Einheiten dieses Objekts haben keinen ${ZAEHLERART_BEZEICHNUNG[art as keyof typeof ZAEHLERART_BEZEICHNUNG] ?? art}-Zähler`
    : `Das Objekt hat keinen ${satz === 2 ? 'zweiten ' : ''}${ZAEHLERART_BEZEICHNUNG[art as keyof typeof ZAEHLERART_BEZEICHNUNG] ?? art}-Hausanschlusszähler`;
  throw new Fachfehler(`${was} (Zählerarten am Objekt). Ist das falsch, zuerst zaehlerarten_festlegen.`);
}

// ---------- Werkzeuge ----------

const ZAEHLER_EINGABE = {
  einheit_id: ID('Zähler dieser Einheit'),
  objekt_id: ID('Hausanschlusszähler dieses Objekts'),
  zaehler: { type: 'string' as const, enum: ['strom', 'gas', 'kaltwasser', 'warmwasser', 'wasser'], description: 'Einheit: strom, gas, kaltwasser, warmwasser; Objekt: strom, gas, wasser' },
  satz: { type: 'integer' as const, enum: [1, 2], description: 'Nur am Objekt: erster oder zweiter Zählersatz (Standard 1)' },
};
const STAND = (description: string) => ({ type: 'number' as const, minimum: 0, maximum: 100_000_000, description });

function zaehlerOrt(e: Record<string, unknown>): { ort: 'einheit' | 'objekt'; id: string; tabelle: string } {
  if (!e.einheit_id === !e.objekt_id) throw new Fachfehler('Genau eines von einheit_id oder objekt_id angeben.');
  return e.einheit_id
    ? { ort: 'einheit', id: e.einheit_id as string, tabelle: 'einheiten' }
    : { ort: 'objekt', id: e.objekt_id as string, tabelle: 'immobilien' };
}

/** Ort, Art und alle Zähler dieser Art am Platz, nach Prüfung der Zählerarten des Objekts */
async function platz(e: Record<string, unknown>, ctx: Kontext) {
  const ort = zaehlerOrt(e);
  const satz = ((e.satz as number | undefined) ?? 1) as 1 | 2;
  const spalten = zaehlerSpalten(ort.ort, e.zaehler as string, satz);
  await pruefeZaehlerart(ctx, ort, e.zaehler as string, satz);
  const alle = await ladeZaehlerplatz(ctx, ort);
  const amPlatz = alle.zaehler.filter((z) => z.zaehler_typ === spalten.typ);
  return { ort, spalten, amPlatz, ablesungen: alle.ablesungen.filter((a) => a.zaehler_typ === spalten.typ), eingebaut: amPlatz.find((z) => z.status === 'eingebaut') ?? null };
}

async function funktion<T>(ctx: Kontext, name: string, args: Record<string, unknown>, was: string): Promise<T> {
  const { data, error } = await ctx.db.rpc(name, args);
  if (error) throw schreibfehler(error, was);
  return data as T;
}

/** Der aktuelle Stand am Platz — die Datenbank zieht ihn aus den Ablesungen des eingebauten Zählers nach */
async function aktuellerStand(ctx: Kontext, a: { einheit_id: string | null; immobilie_id: string | null; zaehler_typ: string }) {
  const einheit = !!a.einheit_id;
  let spalten: ZaehlerSpalten;
  try {
    spalten = zaehlerSpalten(einheit ? 'einheit' : 'objekt', a.zaehler_typ.replace('_2', ''), a.zaehler_typ.endsWith('_2') ? 2 : 1);
  } catch {
    return null;
  }
  const zeile = ergebnis<Record<string, unknown> | null>(
    await ctx.db.from(einheit ? 'einheiten' : 'immobilien').select(`id, ${spalten.nummer}, ${spalten.stand}, ${spalten.datum}`)
      .eq('id', einheit ? a.einheit_id : a.immobilie_id).maybeSingle(),
    'Lesen: aktueller Stand',
  );
  return zeile ? { zaehlernummer: zeile[spalten.nummer] ?? null, stand: zeile[spalten.stand] ?? null, datum: zeile[spalten.datum] ?? null } : null;
}

const zaehlerstandErfassen: Werkzeug = {
  name: 'zaehlerstand_erfassen',
  titel: 'Zählerstand erfassen',
  beschreibung:
    'Trägt eine Ablesung ein — an einer Einheit oder an einem Hausanschluss des Objekts. Ohne Datum gilt heute; für einen ' +
    'früheren Tag das echte Ablesedatum angeben. Der Stand gehört zum Zähler, der an dem Tag eingebaut war; ist das nicht ' +
    'eindeutig, fragt das Werkzeug nach der zaehler_id. Der aktuelle Stand folgt immer der jüngsten Ablesung. Hat der Zähler ' +
    'eine andere Nummer als hinterlegt, zuerst klären: zaehlernummer_aendern (Tippfehler) oder zaehler_wechseln (neues Gerät). ' +
    'Ein- und Auszugsstände eines Vertrags: vertragszaehlerstand_setzen.',
  eingabe: objekt({
    ...ZAEHLER_EINGABE,
    stand: STAND('Abgelesener Stand'),
    datum: DATUM_FELD('Tag der Ablesung (Standard heute, nicht in der Zukunft)'),
    zaehler_id: ID('Nur nötig, wenn der Zähler am Tag nicht eindeutig ist (aus zaehlerstaende_anzeigen)'),
  }, ['zaehler', 'stand']),
  rollen: ALLE,
  schreibt: true,
  idempotent: true,
  async ausfuehren(e, ctx: Kontext) {
    const datum = (e.datum as string | undefined) ?? ctx.heute;
    if (datum > ctx.heute) throw new Fachfehler('Das Ablesedatum liegt in der Zukunft.');
    const { ort, spalten, amPlatz, ablesungen } = await platz(e, ctx);
    const z = zaehlerFuerAblesung(amPlatz, ablesungen, datum, e.zaehler_id as string | undefined);
    const stand = e.stand as number;
    const davor = z ? juengsteAblesung(z.id, ablesungen, datum) : null;
    const danach = z ? ablesungen.filter((a) => a.zaehler_id === z.id && a.stand !== null && a.datum > datum).sort((a, b) => a.datum.localeCompare(b.datum))[0] : undefined;
    const am = ort.ort === 'einheit' ? { einheit_id: ort.id } : { immobilie_id: ort.id };
    const { error } = await ctx.db.from('zaehlerstand_historie').insert({
      ...am, zaehler_typ: spalten.typ, ...(z ? { zaehler_id: z.id } : {}), stand, datum, quelle: 'manuell', erstellt_von: ctx.benutzerId,
    });
    // Genau diese Ablesung gibt es schon (Index zaehlerstand_historie_ohne_dubletten): nichts zu tun
    const vorhanden = error?.code === '23505';
    if (error && !vorhanden) throw schreibfehler(error, 'Ablesung speichern');
    const hinweis = vorhanden
      ? 'Unverändert: Genau diese Ablesung ist schon erfasst.'
      : davor && Number(davor.stand) > stand
        ? `Der Stand ist kleiner als der vom ${deutsch(davor.datum)} (${davor.stand}). Zählerwechsel oder Tippfehler?`
        : danach && Number(danach.stand) < stand
          ? `Der Stand ist größer als der spätere vom ${deutsch(danach.datum)} (${danach.stand}). Bitte prüfen.`
          : undefined;
    return {
      ok: true, zaehler: spalten.typ, zaehler_id: z?.id, zaehlernummer: z?.nummer ?? null, stand, datum, neu: !vorhanden, hinweis,
      aktuell: await aktuellerStand(ctx, { einheit_id: ort.ort === 'einheit' ? ort.id : null, immobilie_id: ort.ort === 'objekt' ? ort.id : null, zaehler_typ: spalten.typ }),
    };
  },
};

const zaehlernummerAendern: Werkzeug = {
  name: 'zaehlernummer_aendern',
  titel: 'Zählernummer berichtigen',
  beschreibung:
    'Berichtigt die Nummer eines Zählers: Es bleibt derselbe Zähler, die Nummer gilt danach überall, auch bei seinen früheren ' +
    'Ablesungen. NICHT für einen Zählerwechsel — dafür zaehler_wechseln. Ist die Nummer nicht nur anders geschrieben, erst ' +
    'beim Nutzer klären und dann mit derselbe_zaehler: true bestätigen.',
  eingabe: objekt({
    ...ZAEHLER_EINGABE,
    nummer: TEXT('Richtige Zählernummer', 80),
    zaehler_id: ID('Ein früherer Zähler statt des eingebauten (aus zaehlerstaende_anzeigen)'),
    derselbe_zaehler: { type: 'boolean', description: 'Der Nutzer hat bestätigt, dass kein neuer Zähler eingebaut wurde' },
  }, ['zaehler', 'nummer']),
  rollen: ALLE,
  schreibt: true,
  idempotent: true,
  async ausfuehren(e, ctx) {
    const nummer = (e.nummer as string).trim();
    if (!normalisiereZaehlernummer(nummer)) throw new Fachfehler('Eine Zählernummer lässt sich nicht löschen, nur berichtigen.');
    const { ort, spalten, amPlatz, eingebaut } = await platz(e, ctx);
    const z = e.zaehler_id ? amPlatz.find((x) => x.id === e.zaehler_id) : eingebaut;
    if (!z) {
      if (e.zaehler_id || amPlatz.length > 0) throw new Fachfehler('Diesen Zähler gibt es an dem Platz nicht.');
      // Noch kein Zähler: Die Nummer an Einheit bzw. Objekt legt ihn an (Trigger zaehlernummer_direkt_uebernehmen)
      await aendereZeile(ctx, ort.tabelle, ort.id, { [spalten.nummer]: nummer }, 'Zählernummer hinterlegen');
      return { ok: true, zaehler: spalten.typ, nummer, vorher: { nummer: null } };
    }
    if (z.nummer && deuteZaehlernummer(nummer, z, amPlatz).art === 'neu' && e.derselbe_zaehler !== true) {
      throw new Fachfehler(
        `Hinterlegt ist Nr. ${z.nummer}. Wurde der Zähler gewechselt, zaehler_wechseln nehmen (mit Tag, End- und Anfangsstand). ` +
          'War nur die Nummer falsch erfasst, noch einmal mit derselbe_zaehler: true aufrufen.',
      );
    }
    const r = await funktion<{ konflikt?: string; nummer: string; geaendert?: boolean; ablesungen?: number }>(
      ctx, 'zaehlernummer_korrigieren', { p_zaehler_id: z.id, p_nummer: nummer, p_zusammenfuehren: false }, 'Zählernummer berichtigen',
    );
    if (r.konflikt) {
      throw new Fachfehler(`Nr. ${r.nummer} gibt es an diesem Platz schon als eigenen Zähler mit ${r.ablesungen ?? 0} Ablesungen. Ob beide derselbe Zähler sind, entscheidet ein Admin in der App (Zählerhistorie, „Nummer / Wechsel“).`);
    }
    return { ok: true, zaehler: spalten.typ, zaehler_id: z.id, nummer: r.nummer, geaendert: r.geaendert ?? false, vorher: { nummer: z.nummer } };
  },
};

const zaehlerWechseln: Werkzeug = {
  name: 'zaehler_wechseln',
  titel: 'Zählerwechsel erfassen',
  beschreibung:
    'Der Zähler wurde ausgetauscht: Der bisherige gilt ab dem Tag als ausgebaut, der neue als eingebaut; frühere Ablesungen ' +
    'bleiben beim alten. End- und Anfangsstand immer erfragen — ohne sie lässt sich der Verbrauch über den Wechsel nicht ' +
    'berechnen; nie schätzen. Vorher zaehlerstaende_anzeigen lesen und den Wechsel vom Nutzer bestätigen lassen. Zurück geht es ' +
    'nur in der App.',
  eingabe: objekt({
    ...ZAEHLER_EINGABE,
    neue_nummer: TEXT('Nummer des neuen Zählers', 80),
    gewechselt_am: DATUM_FELD('Tag des Wechsels'),
    endstand_alt: STAND('Stand des alten Zählers beim Ausbau, wenn bekannt'),
    anfangsstand_neu: STAND('Stand des neuen Zählers beim Einbau, wenn bekannt'),
  }, ['zaehler', 'neue_nummer', 'gewechselt_am']),
  rollen: ALLE,
  schreibt: true,
  idempotent: true,
  async ausfuehren(e, ctx) {
    const { spalten, eingebaut, amPlatz } = await platz(e, ctx);
    if (!eingebaut) throw new Fachfehler('Hier ist noch kein Zähler erfasst. Die Nummer des neuen mit zaehlernummer_aendern hinterlegen.');
    const nummer = (e.neue_nummer as string).trim();
    const tag = e.gewechselt_am as string;
    // Zweiter Aufruf: Der neue ist schon eingebaut. Die Funktion erkennt das am alten Zähler.
    const schon = eingebaut.eingebaut_am === tag && normalisiereZaehlernummer(eingebaut.nummer) === normalisiereZaehlernummer(nummer);
    const vorgaenger = schon ? amPlatz.find((z) => z.status === 'ausgebaut' && z.ausgebaut_am === tag) : undefined;
    if (schon && vorgaenger && (e.endstand_alt !== undefined || e.anfangsstand_neu !== undefined)) {
      // Nachgereichte Stände ergänzen; steht dort schon ein anderer, lehnt die Funktion ab
      await funktion(ctx, 'zaehler_wechseln', {
        p_zaehler_id: vorgaenger.id, p_neue_nummer: nummer, p_datum: tag,
        p_ausbaustand: (e.endstand_alt as number | undefined) ?? null, p_einbaustand: (e.anfangsstand_neu as number | undefined) ?? null, p_spaetere_umhaengen: false,
      }, 'Stände zum Zählerwechsel ergänzen');
      return { ok: true, geaendert: true, hinweis: 'Der Wechsel war schon erfasst; die genannten Stände sind dort eingetragen.', zaehler: spalten.typ, zaehler_id: eingebaut.id, alter_zaehler_id: vorgaenger.id };
    }
    if (schon) return { ok: true, geaendert: false, hinweis: 'Dieser Wechsel ist schon erfasst. Fehlende Stände mit zaehlerstand_erfassen nachtragen (zaehler_id, Tag des Wechsels).', zaehler: spalten.typ, zaehler_id: eingebaut.id };
    const r = await funktion<{ konflikt?: string; ablesungen?: { datum: string; stand: number }[]; zaehler_id: string; alter_zaehler_id: string }>(
      ctx, 'zaehler_wechseln', {
        p_zaehler_id: eingebaut.id, p_neue_nummer: nummer, p_datum: tag,
        p_ausbaustand: (e.endstand_alt as number | undefined) ?? null, p_einbaustand: (e.anfangsstand_neu as number | undefined) ?? null, p_spaetere_umhaengen: false,
      }, 'Zählerwechsel speichern',
    );
    if (r.konflikt) {
      throw new Fachfehler(
        `Nach dem ${deutsch(tag)} gibt es noch Ablesungen am bisherigen Zähler: ${(r.ablesungen ?? []).map((a) => `${deutsch(a.datum)} ${a.stand}`).join(', ')}. ` +
          'Gehören sie zum neuen Zähler, den Wechsel in der App eintragen (Zählerhistorie, „Nummer / Wechsel“); dort lassen sie sich umhängen.',
      );
    }
    const fehlt = [e.endstand_alt === undefined && 'Endstand des alten', e.anfangsstand_neu === undefined && 'Anfangsstand des neuen'].filter(Boolean).join(' und ');
    return {
      ok: true, zaehler: spalten.typ, zaehler_id: r.zaehler_id, alter_zaehler_id: r.alter_zaehler_id, gewechselt_am: tag,
      vorher: { nummer: eingebaut.nummer }, nummer,
      hinweis: fehlt ? `${fehlt} Zählers fehlt: Der Verbrauch über den Wechsel ist so nicht berechenbar. Nachtragen mit zaehlerstand_erfassen (zaehler_id, Tag des Wechsels).` : undefined,
    };
  },
};

const vertragszaehlerstandSetzen: Werkzeug = {
  name: 'vertragszaehlerstand_setzen',
  titel: 'Ein- oder Auszugsstand setzen',
  beschreibung:
    'Hält den Zählerstand eines Mietvertrags bei Ein- oder Auszug fest oder korrigiert ihn — wie „Einzugsstand“ in der ' +
    'Vertragsansicht. abgelesen_am ist der Tag der Ablesung (meist die Übergabe), nicht der Mietbeginn und nicht das Datum des ' +
    'Vertrags; ist er unbekannt, nachfragen statt annehmen. Den bisherigen Stand zeigt mietvertrag_anzeigen.',
  eingabe: objekt({
    mietvertrag_id: ID('ID des Mietvertrags'),
    zaehler: { type: 'string', enum: [...EINHEIT_ZAEHLER], description: 'Zählerart' },
    anlass: { type: 'string', enum: ['einzug', 'auszug'], description: 'Einzug oder Auszug' },
    stand: STAND('Abgelesener Stand'),
    abgelesen_am: DATUM_FELD('Tag der Ablesung'),
    zaehler_id: ID('Nur nötig, wenn der Zähler am Tag nicht eindeutig ist (aus zaehlerstaende_anzeigen)'),
  }, ['mietvertrag_id', 'zaehler', 'anlass', 'stand', 'abgelesen_am']),
  rollen: NUR_ADMIN,
  schreibt: true,
  idempotent: true,
  async ausfuehren(e, ctx) {
    const datum = e.abgelesen_am as string;
    if (datum > ctx.heute) throw new Fachfehler('Das Ablesedatum liegt in der Zukunft.');
    const art = e.zaehler as string;
    const anlass = e.anlass as 'einzug' | 'auszug';
    const v = genauEine<{ id: string; einheit_id: string | null } & Record<string, unknown>>(
      await ctx.db.from('mietvertrag').select(`id, einheit_id, ${art}_${anlass}`).eq('id', e.mietvertrag_id).maybeSingle(),
      'Mietvertrag',
    );
    if (!v.einheit_id) throw new Fachfehler('Der Vertrag hat keine Einheit.');
    const alle = await ladeZaehlerplatz(ctx, { ort: 'einheit', id: v.einheit_id });
    const ablesungen = alle.ablesungen.filter((a) => a.zaehler_typ === art);
    const z = zaehlerFuerAblesung(alle.zaehler.filter((x) => x.zaehler_typ === art), ablesungen, datum, e.zaehler_id as string | undefined);
    const vorher = standText(vertragsstand(v.id, art, anlass, v[`${art}_${anlass}`] as number | null, ablesungen));
    const r = await funktion<{ ablesung_id: string; zaehler_id?: string }>(ctx, 'vertragszaehlerstand_speichern', {
      p_vertrag_id: v.id, p_typ: art, p_anlass: anlass, p_stand: e.stand, p_datum: datum, p_zaehler_id: z?.id ?? null,
    }, `${anlass === 'einzug' ? 'Einzugsstand' : 'Auszugsstand'} speichern`);
    return { ok: true, mietvertrag_id: v.id, zaehler: art, anlass, stand: e.stand, abgelesen_am: datum, zaehlernummer: z?.nummer ?? null, ablesung_id: r.ablesung_id, vorher };
  },
};

const ablesungKorrigieren: Werkzeug = {
  name: 'ablesung_korrigieren',
  titel: 'Ablesung korrigieren',
  beschreibung:
    'Korrigiert eine Ablesung der Historie (ID aus zaehlerstaende_anzeigen): Stand, Datum oder den Zähler, zu dem sie gehört — ' +
    'wie die Historie in der App. Der aktuelle Stand und ein daran hängender Ein- oder Auszugsstand folgen; die Antwort nennt ' +
    'den aktuellen Stand. Eine falsche Zählernummer berichtigt zaehlernummer_aendern.',
  eingabe: objekt({
    ablesung_id: ID('ID der Ablesung'),
    stand: STAND('Richtiger Stand'),
    datum: DATUM_FELD('Richtiger Tag der Ablesung (nicht in der Zukunft)'),
    zaehler_id: ID('Richtiger Zähler am selben Platz (aus zaehlerstaende_anzeigen)'),
  }, ['ablesung_id']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    // ZaehlerHistorie.tsx über ablesungKorrigieren (src/lib/zaehler.ts)
    const alt = genauEine<AblesungZeile>(
      await ctx.db.from('zaehlerstand_historie').select(ABLESUNG_SPALTEN).eq('id', e.ablesung_id).maybeSingle(),
      'Ablesung',
    );
    const felder: Record<string, unknown> = {};
    if (typeof e.stand === 'number') felder.stand = e.stand;
    if (typeof e.datum === 'string') {
      if (e.datum > ctx.heute) throw new Fachfehler('Das Ablesedatum liegt in der Zukunft.');
      felder.datum = e.datum;
    }
    if (e.zaehler_id) felder.zaehler_id = e.zaehler_id;
    if (Object.keys(felder).length === 0) throw new Fachfehler('Keine Änderung angegeben.');
    await aendereZeile(ctx, 'zaehlerstand_historie', alt.id, felder, 'Ablesung korrigieren');
    return {
      ok: true,
      ablesung_id: alt.id,
      zaehler: alt.zaehler_typ,
      vorher: { stand: alt.stand, datum: alt.datum, zaehler_id: alt.zaehler_id, zaehlernummer: alt.zaehler_nummer },
      aktueller_stand: await aktuellerStand(ctx, alt),
    };
  },
};

const ablesungLoeschen: Werkzeug = {
  name: 'ablesung_loeschen',
  titel: 'Ablesung löschen',
  beschreibung:
    'Löscht eine falsche Ablesung aus der Historie (ID aus zaehlerstaende_anzeigen) — wie die Historie in der App. Der ' +
    'aktuelle Stand fällt dann auf die nächstjüngere Ablesung zurück; war es ein Ein- oder Auszugsstand, ist er danach auch am ' +
    'Vertrag leer. Der alte Wert bleibt im Änderungsprotokoll. Ein falscher Wert wird besser korrigiert als gelöscht.',
  eingabe: objekt({ ablesung_id: ID('ID der Ablesung') }, ['ablesung_id']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    const alt = genauEine<AblesungZeile>(
      await ctx.db.from('zaehlerstand_historie').select(ABLESUNG_SPALTEN).eq('id', e.ablesung_id).maybeSingle(),
      'Ablesung',
    );
    await funktion(ctx, 'zaehlerablesung_loeschen', { p_ablesung_id: alt.id }, 'Ablesung löschen');
    return {
      ok: true,
      zaehler: alt.zaehler_typ,
      vorher: { stand: alt.stand, datum: alt.datum, quelle: alt.quelle, zaehler_id: alt.zaehler_id, mietvertrag_id: alt.mietvertrag_id },
      aktueller_stand: await aktuellerStand(ctx, alt),
    };
  },
};

export const ZAEHLER_WERKZEUGE: readonly Werkzeug[] = [
  zaehlerstandErfassen,
  zaehlernummerAendern,
  zaehlerWechseln,
  vertragszaehlerstandSetzen,
  ablesungKorrigieren,
  ablesungLoeschen,
];
