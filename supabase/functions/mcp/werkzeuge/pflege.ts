// MCP-Werkzeuge zur Pflege von Mietern und Objekten (16.11.2026). Zähler und Ablesungen: zaehler.ts.

import { ID, objekt, TEXT } from '../eingabe.ts';
import { ZAEHLERARTEN_SPALTEN } from './zaehler.ts';
import { aendereZeile, Fachfehler, genauEine, NUR_ADMIN, schreibfehler, type Werkzeug } from '../werkzeug.ts';
import {
  EINHEIT_ZAEHLERARTEN,
  einheitZaehlerarten,
  HAUSANSCHLUSS_ZAEHLERARTEN,
  hausanschlussZaehlerarten,
  hausanschlussZweiterZaehler,
  type ObjektZaehlerKonfiguration,
} from '../../_shared/zaehlerarten.ts';

// Wie send-mahnung: eine Adresse ohne Leerraum, Komma, Semikolon, spitze Klammern oder Anführungszeichen
const MAILADRESSE = /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]+$/;

// ---------- reine Fachlogik (Vitest) ----------

/** Text der Eingabe getrimmt, leer wird null (useMietvertragMutations.ts:712: trim || null) */
const textOderNull = (wert: unknown): string | null => (typeof wert === 'string' ? wert.trim() || null : null);

export function mieterFelder(e: Record<string, unknown>): Record<string, string | null> {
  const zuordnung: Record<string, string> = {
    vorname: 'vorname',
    nachname: 'nachname',
    mail: 'hauptmail',
    weitere_mails: 'weitere_mails',
    telefon: 'telnr',
    strasse: 'strasse',
    hausnummer: 'hausnummer',
    plz: 'plz',
    ort: 'ort',
  };
  const felder: Record<string, string | null> = {};
  for (const [eingabe, spalte] of Object.entries(zuordnung)) {
    if (e[eingabe] === undefined || e[eingabe] === null) continue;
    felder[spalte] = textOderNull(e[eingabe]);
  }
  if (Object.keys(felder).length === 0) throw new Fachfehler('Keine Änderung angegeben.');
  if (felder.hauptmail && !MAILADRESSE.test(felder.hauptmail)) throw new Fachfehler('Die Mailadresse ist ungültig.');
  if ('vorname' in felder && 'nachname' in felder && !felder.vorname && !felder.nachname) {
    throw new Fachfehler('Vor- und Nachname dürfen nicht beide leer sein.');
  }
  return felder;
}

// ---------- Werkzeuge ----------

const mieterAendern: Werkzeug = {
  name: 'mieter_aendern',
  titel: 'Mieter-Stammdaten ändern',
  beschreibung:
    'Ändert Name, Mail, Telefon oder die Anschrift bei Vertragsschluss eines Mieters (steht im Mietvertrag). Nur die ' +
    'angegebenen Felder; leerer Text löscht ein Feld. Wohin Post nach dem Auszug geht, nicht hier, sondern mit ' +
    'korrespondenzanschrift_hinterlegen.',
  eingabe: objekt({
    mieter_id: ID('ID des Mieters'),
    vorname: TEXT('Vorname', 120),
    nachname: TEXT('Nachname', 120),
    mail: TEXT('Haupt-Mailadresse (für Mahnungen und Schreiben)', 200),
    weitere_mails: TEXT('Weitere Mailadressen', 500),
    telefon: TEXT('Telefonnummer', 80),
    strasse: TEXT('Straße der Anschrift bei Vertragsschluss', 200),
    hausnummer: TEXT('Hausnummer der Anschrift bei Vertragsschluss', 20),
    plz: TEXT('Postleitzahl der Anschrift bei Vertragsschluss', 10),
    ort: TEXT('Ort der Anschrift bei Vertragsschluss', 120),
  }, ['mieter_id']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const felder = mieterFelder(e);
    // useMietvertragMutations.ts:712 (finishGlobalSave), MietvertragErstellungModal.tsx:385 (Anschrift)
    await aendereZeile(ctx, 'mieter', e.mieter_id as string, felder, 'Mieter ändern');
    return { ok: true, mieter_id: e.mieter_id, geaendert: Object.keys(felder) };
  },
};

const mieterLoeschen: Werkzeug = {
  name: 'mieter_loeschen',
  titel: 'Mieter ohne Vertrag löschen',
  beschreibung:
    'Löscht Mieter, die an keinem Vertrag, keinem offenen Vermietungsentwurf und keiner WhatsApp-Nachricht hängen. Die ' +
    'Datenbank behält alle anderen und nennt den Grund.',
  eingabe: objekt({
    mieter_ids: { type: 'array', items: ID('ID eines Mieters'), minItems: 1, maxItems: 20, description: 'IDs der Mieter' },
  }, ['mieter_ids']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    // services/mieterOhneVertragService.ts:25
    const { data, error } = await ctx.db.rpc('loesche_mieter_ohne_vertrag', { p_mieter_ids: e.mieter_ids });
    if (error) throw schreibfehler(error, 'Mieter löschen');
    return { ok: true, geloescht: data?.geloescht ?? [], behalten: data?.behalten ?? [] };
  },
};

const objektMarktSetzen: Werkzeug = {
  name: 'objekt_angespannter_markt_setzen',
  titel: 'Angespannten Wohnungsmarkt kennzeichnen',
  beschreibung:
    'Setzt die Kennzeichnung „angespannter Wohnungsmarkt“ eines Objekts. Sie steuert Kappungsgrenze (15 % statt 20 %) und ' +
    'Mietpreisbremse in Mieterhöhung und Vertrag.',
  eingabe: objekt({ objekt_id: ID('ID des Objekts'), angespannt: { type: 'boolean', description: 'true = angespannter Markt' } }, [
    'objekt_id',
    'angespannt',
  ]),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const alt = genauEine<{ id: string; name: string | null; ist_angespannt: boolean | null }>(
      await ctx.db.from('immobilien').select('id, name, ist_angespannt').eq('id', e.objekt_id).maybeSingle(),
      'Objekt',
    );
    // ImmobilienDetail.tsx:283. Nie `ort` mitschicken: Der Trigger immobilien_angespannter_markt setzt den Schalter sonst neu.
    await aendereZeile(ctx, 'immobilien', alt.id, { ist_angespannt: e.angespannt }, 'Kennzeichnung ändern');
    return { ok: true, objekt_id: alt.id, vorher: Boolean(alt.ist_angespannt), angespannt: e.angespannt };
  },
};

// ---------- Zählerarten und Ablesungen (26.11.2026) ----------

const ARTEN_LISTE = (arten: readonly string[], description: string) => ({
  type: 'array' as const,
  items: { type: 'string' as const, enum: arten },
  maxItems: arten.length,
  description,
});

const zaehlerartenFestlegen: Werkzeug = {
  name: 'zaehlerarten_festlegen',
  titel: 'Zählerarten eines Objekts festlegen',
  beschreibung:
    'Legt fest, welche Zähler ein Objekt hat — wie die Auswahl „Zählerarten“ der App: Hausanschluss (wasser, strom, gas), ' +
    'Hausanschlüsse mit zweitem Zähler und die Zählerarten der Einheiten (kaltwasser, warmwasser, strom, gas). Nur ' +
    'angegebene Listen ändern sich; eine Liste nennt alle Arten, die vorhanden sind. Abgewählte Zähler erscheinen nicht ' +
    'mehr in Zählerliste, Objektübersicht und Vertragsansicht; gespeicherte Stände bleiben erhalten.',
  eingabe: objekt({
    objekt_id: ID('ID des Objekts'),
    hausanschluss: ARTEN_LISTE(HAUSANSCHLUSS_ZAEHLERARTEN, 'Hausanschlüsse mit Zähler, z. B. ["wasser", "strom"]'),
    zweiter_zaehler: ARTEN_LISTE(HAUSANSCHLUSS_ZAEHLERARTEN, 'Hausanschlüsse mit zweitem Zähler, z. B. ["wasser"]'),
    einheiten: ARTEN_LISTE(EINHEIT_ZAEHLERARTEN, 'Zähler der Einheiten, z. B. ["kaltwasser", "strom", "gas"]'),
  }, ['objekt_id']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    // ZaehlerartenAuswahl.tsx:58 (speichere)
    const alt = genauEine<ObjektZaehlerKonfiguration & { id: string; name: string | null }>(
      await ctx.db.from('immobilien').select(`id, name, ${ZAEHLERARTEN_SPALTEN}`).eq('id', e.objekt_id).maybeSingle(),
      'Objekt',
    );
    const felder = zaehlerartenFelder(e);
    if (Object.keys(felder).length === 0) throw new Fachfehler('Keine Änderung angegeben.');
    await aendereZeile(ctx, 'immobilien', alt.id, felder, 'Zählerarten speichern');
    const neu = { ...alt, ...felder } as ObjektZaehlerKonfiguration;
    const beschreibe = (k: ObjektZaehlerKonfiguration) => ({
      hausanschluss: hausanschlussZaehlerarten(k),
      zweiter_zaehler: hausanschlussZweiterZaehler(k),
      einheiten: einheitZaehlerarten(k),
    });
    // Ein zweiter Zähler gilt nur mit erstem — angefragt oder bisher vorhanden, jetzt aber ohne ersten (Review 26.11.2026)
    const ersteNeu = hausanschlussZaehlerarten(neu) as string[];
    const ohneErsten = [...new Set([
      ...(Array.isArray(e.zweiter_zaehler) ? e.zweiter_zaehler as string[] : []),
      ...(hausanschlussZweiterZaehler(alt) as string[]),
    ])].filter((art) => !ersteNeu.includes(art) && (neu.hausanschluss_zweiter_zaehler ?? []).includes(art));
    const hinweise = [
      ohneErsten.length > 0 ? `Ein zweiter Zähler gilt nur mit erstem: ${ohneErsten.join(', ')} hat keinen Hausanschlusszähler.` : null,
      Array.isArray(e.einheiten) && einheitZaehlerarten(neu).length === 0 ? 'Die Einheiten haben jetzt keine Zähler mehr.' : null,
    ].filter(Boolean);
    return {
      ok: true,
      objekt_id: alt.id,
      vorher: beschreibe(alt),
      nachher: beschreibe(neu),
      hinweis: hinweise.length > 0 ? hinweise.join(' ') : undefined,
    };
  },
};

/** Spalten zu den angegebenen Listen (reine Fachlogik, Vitest) */
export function zaehlerartenFelder(e: Record<string, unknown>): Record<string, unknown> {
  const liste = (wert: unknown) => (Array.isArray(wert) ? (wert as string[]) : null);
  const felder: Record<string, unknown> = {};
  const hausanschluss = liste(e.hausanschluss);
  if (hausanschluss) for (const art of HAUSANSCHLUSS_ZAEHLERARTEN) felder[`hat_${art}`] = hausanschluss.includes(art);
  const zweiter = liste(e.zweiter_zaehler);
  if (zweiter) felder.hausanschluss_zweiter_zaehler = HAUSANSCHLUSS_ZAEHLERARTEN.filter((art) => zweiter.includes(art));
  const einheiten = liste(e.einheiten);
  if (einheiten) felder.zaehlerarten_einheiten = EINHEIT_ZAEHLERARTEN.filter((art) => einheiten.includes(art));
  return felder;
}

export const PFLEGE_WERKZEUGE: readonly Werkzeug[] = [
  mieterAendern,
  mieterLoeschen,
  objektMarktSetzen,
  zaehlerartenFestlegen,
];
