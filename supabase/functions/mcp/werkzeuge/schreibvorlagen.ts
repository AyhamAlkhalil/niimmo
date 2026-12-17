// MCP-Werkzeuge für Schreibvorlagen (16.12.2026, Nutzer: „Claude hat keine Berechtigung, Vorlagen für
// Nebenkostenabrechnungen etc. zu erstellen … komplett im Claude-Konnektor hinzufügen“).
//
// Vorlagen liegen versioniert in schreibvorlagen (Migration 20261216100000), je Schlüssel höchstens eine aktive und ein
// Entwurf — dieselbe Mechanik wie das Vertragsgerüst (vertragsgeruest.ts). Claude legt einen Entwurf an, bearbeitet ihn,
// zeigt die Vorschau mit Beispielwerten und aktiviert ihn nach Rückfrage; danach setzt die App und der Konnektor das
// Schreiben nach dieser Fassung. Format, Prüfung und Rendern stehen in _shared/schreibvorlage.ts, die Kataloge in
// _shared/bkaVorlage.ts und _shared/eigenesSchreiben.ts.
//
// Zwei Sorten: die Betriebskostenabrechnung (Schlüssel betriebskostenabrechnung; erstellt wird sie mit
// bka_abrechnung_*) und eigene Vorlagen (Art eigen, z. B. Vermieterbescheinigung), die Claude neu anlegt und mit
// brief_vorschau / brief_ablegen für einen Vertrag oder eine freie Anschrift erstellt.
//
// Jeder Schreibvorgang an Vorlagen braucht das Recht vorlagen_pflegen (ki_rechte); die Datenbank setzt es selbst noch
// einmal durch (Trigger schreibvorlagen_ki_recht). Ein Schreiben ablegen braucht dokumente_ablegen (legeSchreibenAb).

import { anschriftAngaben, type AnschriftWahl } from '../anschriften.ts';
import { mitTextaufnahme, type Unterzeichner } from '../../_shared/briefbogen.ts';
import { BKA_KATALOG, BKA_SCHLUESSEL } from '../../_shared/bkaVorlage.ts';
import { EIGEN_KATALOG, eigenesSchreiben, eigenesSchreibenSetzen, type EigenesSchreibenDaten } from '../../_shared/eigenesSchreiben.ts';
import { anredeFuerSchreiben } from '../../_shared/kuendigungsbestaetigung.ts';
import { getVertragsende, istLaufenderVertrag } from '../../_shared/mietkonto.ts';
import {
  AENDERUNGSAKTIONEN,
  aendereVorlage,
  alsLesetext,
  beispielKontext,
  benutzteBausteine,
  EIGENE_KATEGORIEN,
  einstellungenMitVorgabe,
  pruefeVorlage,
  pruefeVorSpeichern,
  rendereVorlage,
  SCHREIBARTEN,
  type Schreibart,
  type Schreibvorlage,
  schluesselAusName,
  vergleicheVorlagen,
  type VorlagenAenderung,
  VorlagenFehler,
  type VorlagenKatalog,
} from '../../_shared/schreibvorlage.ts';
import { anschrift, einheitText, IMMOBILIE_SPALTEN, objektName, type ImmobilieZeile } from '../daten.ts';
import { ID, objekt, TEXT, type Schema } from '../eingabe.ts';
import { ergebnis, Fachfehler, genauEine, type Kontext, loescheZeile, NUR_ADMIN, pruefeKiRecht, schreibfehler, type Werkzeug } from '../werkzeug.ts';
import {
  BILDER_FEHLEN,
  briefDatum,
  briefempfaenger,
  EMPFAENGER_FELDER,
  ladeUnterzeichner,
  ladeVertragsakte,
  legeSchreibenAb,
  linkZu,
  titelDatum,
} from './schreiben.ts';

const TABELLE = 'schreibvorlagen';
const SPALTEN = 'id, schluessel, art, version, status, name, notiz, basis_version, kanal, created_at, updated_at, aktiviert_am';

export const KATALOGE: Record<Schreibart, VorlagenKatalog> = {
  betriebskostenabrechnung: BKA_KATALOG,
  eigen: EIGEN_KATALOG,
};

/** Schlüssel, die eine eigene Vorlage nicht tragen darf (wie die CHECK-Regel der Migration) */
const RESERVIERT = ['betriebskostenabrechnung', 'mahnung', 'mieterhoehung', 'kuendigung', 'kuendigungsbestaetigung', 'mietvertrag'];

/** Wo eine Vorlage verwendet wird — für die Liste und die Hinweise nach dem Aktivieren */
const VERWENDUNG: Record<Schreibart, string> = {
  betriebskostenabrechnung: 'Betriebskostenabrechnung: Schritt 3 der App und bka_abrechnung_* im Konnektor',
  eigen: 'Eigenes Schreiben: brief_vorschau und brief_ablegen im Konnektor',
};

export interface VorlagenFassung {
  id: string;
  schluessel: string;
  art: Schreibart;
  version: number;
  status: 'entwurf' | 'aktiv' | 'abgeloest';
  name: string | null;
  notiz: string | null;
  basis_version: number | null;
  kanal: string;
  created_at: string;
  updated_at: string;
  aktiviert_am: string | null;
  inhalt?: unknown;
}

const VERSION = (description: string): Schema => ({ type: 'integer', minimum: 1, maximum: 100_000, description });
const SCHLUESSEL: Schema = {
  type: 'string',
  pattern: '^[a-z][a-z0-9_]{0,49}$',
  description: 'Schlüssel der Vorlage (aus schreibvorlagen_auflisten), z. B. betriebskostenabrechnung oder vermieterbescheinigung',
};
const NAMENSLISTE = (description: string): Schema => ({
  type: 'array',
  maxItems: 80,
  items: { type: 'string', maxLength: 60, description: 'Name einer Bedingung oder eines eigenen Felds' },
  description,
});
const FELDWERTE: Schema = {
  type: 'object',
  description: 'Werte der eigenen Felder der Vorlage: { name: "Wert" } (Felder nennt schreibvorlage_anzeigen)',
};
const WEITERE_ANLAGEN: Schema = {
  type: 'array',
  maxItems: 10,
  items: { type: 'string', maxLength: 200 },
  description: 'Weitere Anlagen nur für dieses Schreiben (stehen unter denen der Vorlage im Anlagenvermerk)',
};

/** Fehler der Vorlage (Prüfung, Ändern, Rendern) gehen im Wortlaut an Claude — sie nennen Stelle und Grund */
export function fachlich<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof VorlagenFehler) throw new Fachfehler(e.message);
    throw e;
  }
}

function ohneInhalt(f: VorlagenFassung): Omit<VorlagenFassung, 'inhalt'> {
  const { inhalt: _inhalt, ...rest } = f;
  return rest;
}

function katalogDer(f: Pick<VorlagenFassung, 'art'>): VorlagenKatalog {
  const k = (SCHREIBARTEN as readonly string[]).includes(f.art) ? KATALOGE[f.art] : undefined;
  if (!k) throw new Fachfehler(`Die Art „${f.art}“ kennt dieser Server nicht.`);
  return k;
}

async function ladeFassung(
  ctx: Kontext,
  schluessel: string,
  wahl: { version: number } | { status: 'aktiv' | 'entwurf' },
  mitInhalt: boolean,
): Promise<VorlagenFassung | null> {
  let q = ctx.db.from(TABELLE).select(mitInhalt ? `${SPALTEN}, inhalt` : SPALTEN).eq('schluessel', schluessel);
  q = 'version' in wahl ? q.eq('version', wahl.version) : q.eq('status', wahl.status);
  return ergebnis<VorlagenFassung | null>(await q.maybeSingle(), 'Lesen: Schreibvorlage');
}

async function gibtSchluessel(ctx: Kontext, schluessel: string): Promise<boolean> {
  const zeilen = ergebnis<Array<{ id: string }> | null>(
    await ctx.db.from(TABELLE).select('id').eq('schluessel', schluessel).limit(1),
    'Lesen: Schreibvorlagen',
  );
  return (zeilen ?? []).length > 0;
}

/** Bestimmte Version, sonst der Entwurf (wenn gewünscht und vorhanden), sonst die aktive Fassung */
export async function waehleFassung(ctx: Kontext, schluessel: string, version: unknown, entwurfZuerst: boolean): Promise<VorlagenFassung> {
  if (typeof version === 'number') {
    const f = await ladeFassung(ctx, schluessel, { version }, true);
    if (!f) throw new Fachfehler(`Version ${version} der Vorlage „${schluessel}“ gibt es nicht. Die Versionen nennt schreibvorlagen_auflisten mit schluessel.`);
    return f;
  }
  const entwurf = entwurfZuerst ? await ladeFassung(ctx, schluessel, { status: 'entwurf' }, true) : null;
  const f = entwurf ?? (await ladeFassung(ctx, schluessel, { status: 'aktiv' }, true));
  if (f) return f;
  const alle = ergebnis<Array<{ version: number; status: string }> | null>(
    await ctx.db.from(TABELLE).select('version, status').eq('schluessel', schluessel).limit(2),
    'Lesen: Schreibvorlagen',
  ) ?? [];
  const nurEntwurf = alle.length === 1 && alle[0].status === 'entwurf' ? alle[0] : null;
  if (nurEntwurf) {
    throw new Fachfehler(
      `Die Vorlage „${schluessel}“ ist noch nicht aktiviert — es gibt nur den Entwurf (Version ${nurEntwurf.version}). Ansehen mit version ${nurEntwurf.version}, ` +
        'nach Zustimmung des Nutzers schreibvorlage_aktivieren.',
    );
  }
  throw new Fachfehler(
    alle.length > 0
      ? `Die Vorlage „${schluessel}“ hat keine aktive Fassung (stillgelegt). Eine ältere Version mit version wählen oder einen Entwurf daraus anlegen.`
      : `Eine Vorlage „${schluessel}“ gibt es nicht. Die Vorlagen nennt schreibvorlagen_auflisten.`,
  );
}

async function offenerEntwurf(ctx: Kontext, schluessel: string): Promise<VorlagenFassung> {
  const f = await ladeFassung(ctx, schluessel, { status: 'entwurf' }, true);
  if (!f) throw new Fachfehler(`Die Vorlage „${schluessel}“ hat keinen offenen Entwurf. Zuerst schreibvorlage_entwurf_anlegen aufrufen.`);
  return f;
}

/** Eine gespeicherte Vorlage, geprüft; bei Fehlern mit Liste statt Absturz */
export function geprueft(f: VorlagenFassung): Schreibvorlage {
  const p = pruefeVorlage(f.inhalt, katalogDer(f));
  if (p.fehler.length > 0) {
    throw new Fachfehler(
      `Version ${f.version} der Vorlage „${f.schluessel}“ besteht die Prüfung nicht: ${p.fehler.slice(0, 10).join(' ')}${p.fehler.length > 10 ? ` (und ${p.fehler.length - 10} weitere)` : ''}`,
    );
  }
  return f.inhalt as Schreibvorlage;
}

/**
 * Die Vorlage, nach der ein Schreiben entsteht: die aktive Fassung, für eine Vorschau auch eine bestimmte Version (etwa
 * der Entwurf, um ihn mit echten Daten zu sehen). Ohne aktive Fassung entsteht kein Schreiben — es gibt keinen Rückfall
 * auf einen Text im Code (wie beim Vertragsgerüst).
 */
export async function vorlageFuerSchreiben(
  ctx: Kontext,
  schluessel: string,
  version?: unknown,
): Promise<{ fassung: VorlagenFassung; vorlage: Schreibvorlage }> {
  const fassung = await waehleFassung(ctx, schluessel, version, false);
  return { fassung, vorlage: geprueft(fassung) };
}

function beispielBlock(katalog: VorlagenKatalog): (name: string) => string[] {
  return (name) => katalog.bloecke[name]?.beispiel.map((z) => `  ${z}`) ?? [`[Block: ${name}]`];
}

// ─── Lesen ──────────────────────────────────────────────────────────────────────

const auflisten: Werkzeug = {
  name: 'schreibvorlagen_auflisten',
  titel: 'Schreibvorlagen auflisten',
  beschreibung:
    'Alle Vorlagen für Schreiben: die Betriebskostenabrechnung und eigene Vorlagen (z. B. Vermieterbescheinigung), je ' +
    'Schlüssel mit Name, Art, aktiver Version und offenem Entwurf. Mit schluessel alle Versionen dieser Vorlage, ' +
    'neueste zuerst. Mahnung, Mieterhöhungsverlangen und Kündigung haben (noch) keine Vorlage, ihr Text steht im Programm.',
  eingabe: objekt({ schluessel: SCHLUESSEL }),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    let q = ctx.db.from(TABELLE).select(`${SPALTEN}, beschreibung:inhalt->>beschreibung`);
    if (typeof e.schluessel === 'string') q = q.eq('schluessel', e.schluessel);
    const zeilen =
      ergebnis<Array<VorlagenFassung & { beschreibung: string | null }>>(
        await q.order('schluessel').order('version', { ascending: false }).range(0, 999),
        'Lesen: Schreibvorlagen',
      ) ?? [];
    if (typeof e.schluessel === 'string') {
      if (zeilen.length === 0) throw new Fachfehler(`Eine Vorlage „${e.schluessel}“ gibt es nicht.`);
      return {
        schluessel: e.schluessel,
        versionen: zeilen,
        aktive_version: zeilen.find((z) => z.status === 'aktiv')?.version ?? null,
        entwurf_version: zeilen.find((z) => z.status === 'entwurf')?.version ?? null,
      };
    }
    const je = new Map<string, typeof zeilen>();
    for (const z of zeilen) je.set(z.schluessel, [...(je.get(z.schluessel) ?? []), z]);
    return {
      vorlagen: [...je.entries()].map(([schluessel, liste]) => {
        const aktiv = liste.find((z) => z.status === 'aktiv');
        const entwurf = liste.find((z) => z.status === 'entwurf');
        const zuletzt = aktiv ?? entwurf ?? liste[0];
        return {
          schluessel,
          art: zuletzt.art,
          name: zuletzt.name,
          beschreibung: zuletzt.beschreibung,
          aktive_version: aktiv?.version ?? null,
          entwurf_version: entwurf?.version ?? null,
          versionen: liste.length,
          stillgelegt: !aktiv,
          verwendung: VERWENDUNG[zuletzt.art] ?? null,
        };
      }),
      hinweis: 'Eine neue eigene Vorlage legt schreibvorlage_entwurf_anlegen mit name und inhalt an; die Schreibweise erklärt schreibvorlage_bausteine.',
    };
  },
};

const bausteine: Werkzeug = {
  name: 'schreibvorlage_bausteine',
  titel: 'Schreibvorlagen: Bausteine und Schreibweise',
  beschreibung:
    'Erklärt den Aufbau einer Schreibvorlage und listet für eine Art (betriebskostenabrechnung oder eigen) alle ' +
    'Platzhalter, Bedingungen, Blöcke, festen Texte und Schalter mit Beschreibung und Beispiel sowie die ' +
    'Änderungsaktionen für schreibvorlage_bearbeiten. Vor der ersten Änderung oder neuen Vorlage aufrufen.',
  eingabe: objekt({ art: { type: 'string', enum: [...SCHREIBARTEN], description: 'Art der Vorlage' } }, ['art']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e) {
    const k = KATALOGE[e.art as Schreibart];
    return {
      art: k.art,
      titel: k.titel,
      aufbau: {
        vorlage:
          '{ format: 1, art, name, beschreibung?, betreff, anrede, abschnitte: [...], schlusssatz?, gruss?, anlagen?: [...], ' +
          'texte?: {...}, einstellungen?: {...}' + (k.eigeneFelder ? ', felder?: [...], kategorie?' : '') + ' }',
        briefbogen:
          'Das Schreiben steht immer auf dem Briefbogen der Firma: Logo, Absenderzeile, Anschrift des Empfängers, Datum, ' +
          'Betreff fett, Unterschrift mit Name und Funktion des Unterzeichners, Fußzeile mit Pflichtangaben. Diese Teile ' +
          'setzt der Druck selbst; die Vorlage bestimmt Betreff, Anrede, Text, Schlusssatz, Gruß und Anlagenvermerk.',
        abschnitt:
          '{ id, text } oder { id, block } — dazu wahlweise titel (fette Zeile darüber), wenn (Bedingung), fett, ' +
          'linksbuendig (Flattersatz statt Blocksatz), aufzaehlung (jede Zeile des Texts wird ein Punkt). Zeilenumbrüche ' +
          'im text werden eigene Absätze.',
        ids: 'Kleinbuchstaben, Ziffern, Unterstrich; je Vorlage eindeutig.',
        text:
          '{{platzhalter}} setzt einen Wert ein; {{#bedingung}}…{{/bedingung}} erscheint nur, wenn sie gilt, ' +
          '{{^bedingung}}…{{/bedingung}} nur, wenn nicht. Ein Absatz, dessen Text ganz wegfällt, entfällt.',
        wenn: 'Name, „!Name“ (nicht), { "alle": [ … ] } oder { "eine": [ … ] }.',
        nur_wenn: 'Platzhalter mit nur_wenn haben nur unter dieser Bedingung einen Wert — nur innerhalb dieser Bedingung verwenden.',
        ...(k.eigeneFelder
          ? {
              felder:
                'Eigene Felder { name, beschreibung, pflicht?, beispiel? } werden beim Erstellen ausgefüllt (brief_* mit felder). ' +
                'Im Text als {{name}}; ein Feld ohne pflicht ist zugleich Bedingung ({{#name}}…{{/name}}), die nur gilt, wenn ein Wert angegeben ist.',
              kategorie: `Kategorie unter Dokumente, in die das Schreiben abgelegt wird: ${EIGENE_KATEGORIEN.join(', ')} (Vorgabe Schriftverkehr).`,
            }
          : {}),
      },
      platzhalter: Object.entries(k.platzhalter).map(([name, p]) => ({ name, beschreibung: p.beschreibung, beispiel: p.beispiel, nur_wenn: p.nurWenn ?? null })),
      bedingungen: Object.entries(k.bedingungen).map(([name, b]) => ({ name, beschreibung: b.beschreibung })),
      bloecke: Object.entries(k.bloecke).map(([name, b]) => ({ name, beschreibung: b.beschreibung, beispiel: b.beispiel })),
      texte: Object.entries(k.texte).map(([name, t]) => ({ name, beschreibung: t.beschreibung })),
      einstellungen: Object.entries(k.einstellungen).map(([name, s]) => ({ name, beschreibung: s.beschreibung, vorgabe: s.vorgabe })),
      aenderungsaktionen: Object.entries(AENDERUNGSAKTIONEN).map(([aktion, was]) => ({ aktion, was })),
      ablauf:
        'schreibvorlage_entwurf_anlegen → schreibvorlage_bearbeiten (beliebig oft) → schreibvorlage_vorschau und ' +
        'schreibvorlage_unterschiede dem Nutzer zeigen → nach ausdrücklicher Zustimmung schreibvorlage_aktivieren.',
      grenzen:
        'Neue Platzhalter, Bedingungen oder Blöcke einer festen Art gibt es nur mit einer Änderung der Software; was ' +
        'die Software rechnet (Beträge, Kostenaufstellung, Fristen), bleibt gerechnet. Eigene Vorlagen bringen dafür eigene Felder mit.',
    };
  },
};

const anzeigen: Werkzeug = {
  name: 'schreibvorlage_anzeigen',
  titel: 'Schreibvorlage anzeigen',
  beschreibung:
    'Eine Fassung einer Schreibvorlage als JSON — ohne Angabe die aktive, mit entwurf: true der offene Entwurf — mit ' +
    'Prüfergebnis und den benutzten Bausteinen. Daraus stammen die ids für schreibvorlage_bearbeiten. Den Wortlaut ' +
    'zeigt schreibvorlage_vorschau.',
  eingabe: objekt({
    schluessel: SCHLUESSEL,
    version: VERSION('Bestimmte Version; ohne Angabe die aktive Fassung'),
    entwurf: { type: 'boolean', description: 'true: den offenen Entwurf anzeigen' },
  }, ['schluessel']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const s = e.schluessel as string;
    const f = e.entwurf === true && e.version == null ? await offenerEntwurf(ctx, s) : await waehleFassung(ctx, s, e.version, false);
    const pruefung = pruefeVorlage(f.inhalt, katalogDer(f));
    return {
      fassung: ohneInhalt(f),
      pruefung,
      vorlage: f.inhalt,
      ...(pruefung.fehler.length === 0 ? { benutzt: benutzteBausteine(f.inhalt as Schreibvorlage) } : {}),
    };
  },
};

const unterschiede: Werkzeug = {
  name: 'schreibvorlage_unterschiede',
  titel: 'Schreibvorlage: Unterschiede zweier Fassungen',
  beschreibung:
    'Was sich zwischen zwei Fassungen einer Vorlage geändert hat (Betreff, Anrede, Abschnitte neu, entfernt, geändert, ' +
    'Reihenfolge, feste Texte, Schalter, Felder — mit Wert vorher und nachher). Ohne Angabe: offener Entwurf gegenüber ' +
    'der aktiven Fassung.',
  eingabe: objekt({
    schluessel: SCHLUESSEL,
    von: VERSION('Ältere Fassung; ohne Angabe die aktive'),
    bis: VERSION('Neuere Fassung; ohne Angabe der offene Entwurf'),
  }, ['schluessel']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const s = e.schluessel as string;
    const von = await waehleFassung(ctx, s, e.von, false);
    const bis = typeof e.bis === 'number' ? await waehleFassung(ctx, s, e.bis, false) : await offenerEntwurf(ctx, s);
    const liste = vergleicheVorlagen(geprueft(von), geprueft(bis));
    return { schluessel: s, von: von.version, bis: bis.version, anzahl: liste.length, unterschiede: liste };
  },
};

const vorschau: Werkzeug = {
  name: 'schreibvorlage_vorschau',
  titel: 'Schreibvorlage: Vorschau des Wortlauts',
  beschreibung:
    'Das Schreiben, wie es gedruckt würde, mit Beispielwerten statt echter Daten — als Text, Blöcke (etwa die ' +
    'Kostenübersicht) mit Beispielzeilen. Ohne Angabe der offene Entwurf, sonst die aktive Fassung. Bedingungen und ' +
    'eigene Felder lassen sich an- und ausschalten, um jede Variante zu sehen (etwa guthaben, gewerbe, ' +
    'nachzahlung_teilweise). Mit echten Daten: bka_abrechnung_vorschau bzw. brief_vorschau mit vorlage_version.',
  eingabe: objekt({
    schluessel: SCHLUESSEL,
    version: VERSION('Bestimmte Version; ohne Angabe der Entwurf, sonst die aktive'),
    bedingungen_an: NAMENSLISTE('Diese Bedingungen (oder eigenen Felder) gelten'),
    bedingungen_aus: NAMENSLISTE('Diese gelten nicht'),
  }, ['schluessel']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const f = await waehleFassung(ctx, e.schluessel as string, e.version, true);
    const v = geprueft(f);
    const katalog = katalogDer(f);
    const an = (e.bedingungen_an as string[] | undefined) ?? [];
    const aus = (e.bedingungen_aus as string[] | undefined) ?? [];
    const doppelt = an.filter((n) => aus.includes(n));
    if (doppelt.length > 0) throw new Fachfehler(`Gleichzeitig an und aus: ${doppelt.join(', ')}.`);
    const bekannt = new Set([...Object.keys(katalog.bedingungen), ...(v.felder ?? []).map((x) => x.name)]);
    const fremd = [...an, ...aus].filter((n) => !bekannt.has(n));
    if (fremd.length > 0) throw new Fachfehler(`Unbekannte Bedingung: ${fremd.join(', ')} (bekannt: ${[...bekannt].join(', ')}).`);
    const kontext = beispielKontext(v, katalog, Object.fromEntries([...an.map((n) => [n, true]), ...aus.map((n) => [n, false])]));
    const s = fachlich(() => rendereVorlage(v, kontext, katalog));
    return {
      schluessel: f.schluessel,
      version: f.version,
      status: f.status,
      stand: f.updated_at,
      geltende_bedingungen: Object.entries(kontext.bedingungen).filter(([, x]) => x).map(([k]) => k),
      einstellungen: einstellungenMitVorgabe(v, katalog),
      text: alsLesetext(s, beispielBlock(katalog)),
      hinweis: 'Beispielwerte, keine echten Daten.' + (f.status === 'entwurf' ? ' Zum Aktivieren version und stand übernehmen.' : ''),
    };
  },
};

// ─── Schreiben an Vorlagen ──────────────────────────────────────────────────────

const entwurfAnlegen: Werkzeug = {
  name: 'schreibvorlage_entwurf_anlegen',
  titel: 'Schreibvorlage: Entwurf anlegen',
  beschreibung:
    'Legt einen Entwurf an. Für eine vorhandene Vorlage (schluessel) als Kopie der aktiven Fassung oder einer älteren ' +
    'Version; die aktive bleibt unverändert, bis der Entwurf aktiviert wird. Für eine neue eigene Vorlage (etwa ' +
    'Vermieterbescheinigung) mit inhalt (art: "eigen", Aufbau siehe schreibvorlage_bausteine) und ohne schluessel — ' +
    'der Schlüssel entsteht aus dem Namen. Je Vorlage höchstens ein Entwurf.',
  eingabe: objekt({
    schluessel: SCHLUESSEL,
    von_version: VERSION('Grundlage bei einer vorhandenen Vorlage; ohne Angabe die aktive Fassung'),
    inhalt: { type: 'object', description: 'Nur für eine neue eigene Vorlage: die vollständige Vorlage { format: 1, art: "eigen", name, betreff, anrede, abschnitte, … }' },
    notiz: TEXT('Worum es geht, z. B. „Zusatztext zur WEG-Abrechnung“', 2000),
  }),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'vorlagen_pflegen');
    const notiz = (e.notiz as string | undefined)?.trim() || null;

    if (e.inhalt != null) {
      if (e.von_version != null) throw new Fachfehler('Entweder von_version (Kopie) oder inhalt (neue Vorlage), nicht beides.');
      const { vorlage, hinweise } = fachlich(() => pruefeVorSpeichern(e.inhalt, EIGEN_KATALOG));
      const schluessel = typeof e.schluessel === 'string' ? e.schluessel : schluesselAusName(vorlage.name);
      if (RESERVIERT.includes(schluessel)) {
        throw new Fachfehler(`Der Schlüssel „${schluessel}“ ist für ein Schreiben der App vorgesehen. Bitte einen anderen Namen oder schluessel wählen (etwa „${schluessel}_eigen“).`);
      }
      if (await gibtSchluessel(ctx, schluessel)) {
        throw new Fachfehler(
          `Eine Vorlage „${schluessel}“ gibt es schon. Sie mit schreibvorlage_entwurf_anlegen (nur schluessel) und ` +
            'schreibvorlage_bearbeiten ändern, oder für eine weitere Vorlage einen anderen Namen bzw. schluessel wählen.',
        );
      }
      const { data, error } = await ctx.db.from(TABELLE).insert({ schluessel, art: 'eigen', inhalt: vorlage, notiz }).select(SPALTEN).single();
      if (error) throw schreibfehler(error, 'Vorlage anlegen');
      return {
        entwurf: data as VorlagenFassung,
        neu: true,
        hinweise,
        naechster_schritt: 'Dem Nutzer mit schreibvorlage_vorschau zeigen; aktivieren erst nach seiner Zustimmung. Danach entstehen Schreiben mit brief_ablegen.',
      };
    }

    if (typeof e.schluessel !== 'string') throw new Fachfehler('Bitte schluessel (vorhandene Vorlage) oder inhalt (neue eigene Vorlage) angeben.');
    const s = e.schluessel;
    const vorhanden = await ladeFassung(ctx, s, { status: 'entwurf' }, false);
    if (vorhanden) {
      throw new Fachfehler(
        `Die Vorlage „${s}“ hat schon einen Entwurf (Version ${vorhanden.version}${vorhanden.notiz ? `: ${vorhanden.notiz}` : ''}). Ihn mit ` +
          'schreibvorlage_bearbeiten weiterbearbeiten oder — nach Rückfrage — mit schreibvorlage_entwurf_verwerfen verwerfen.',
      );
    }
    const quelle = await waehleFassung(ctx, s, e.von_version, false);
    if (quelle.status === 'entwurf') throw new Fachfehler('Grundlage eines Entwurfs ist eine aktive oder abgelöste Fassung.');
    const { data, error } = await ctx.db
      .from(TABELLE)
      .insert({ schluessel: s, art: quelle.art, inhalt: quelle.inhalt, basis_version: quelle.version, notiz })
      .select(SPALTEN)
      .single();
    if (error) throw schreibfehler(error, 'Entwurf anlegen');
    return {
      entwurf: data as VorlagenFassung,
      grundlage: quelle.version,
      naechster_schritt: 'Mit schreibvorlage_bearbeiten ändern; ids aus schreibvorlage_anzeigen.',
    };
  },
};

const bearbeiten: Werkzeug = {
  name: 'schreibvorlage_bearbeiten',
  titel: 'Schreibvorlage: Entwurf bearbeiten',
  beschreibung:
    'Ändert den offenen Entwurf einer Vorlage — entweder mit einer Liste von Änderungen (aenderungen, Aktionen siehe ' +
    'schreibvorlage_bausteine; alle oder keine) oder durch die vollständige Vorlage (inhalt). Gespeichert wird nur, ' +
    'was die Prüfung und Probeläufe mit Beispielwerten besteht; die Fehler nennen Stelle und Grund.',
  eingabe: objekt({
    schluessel: SCHLUESSEL,
    aenderungen: {
      type: 'array',
      minItems: 1,
      maxItems: 100,
      items: { type: 'object', description: 'Eine Änderung mit aktion und ihren Feldern' },
      description: 'Änderungen in dieser Reihenfolge',
    },
    inhalt: { type: 'object', description: 'Die vollständige Vorlage' },
    notiz: TEXT('Notiz zum Entwurf ersetzen', 2000),
  }, ['schluessel']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const mitListe = Array.isArray(e.aenderungen);
    const mitInhalt = e.inhalt != null;
    if (mitListe === mitInhalt) throw new Fachfehler('Bitte entweder aenderungen oder inhalt angeben.');
    await pruefeKiRecht(ctx, 'vorlagen_pflegen');
    const entwurf = await offenerEntwurf(ctx, e.schluessel as string);
    const katalog = katalogDer(entwurf);
    // Mit vollständigem inhalt darf der alte Stand fehlerhaft sein (wie beim Vertragsgerüst)
    const altOk = pruefeVorlage(entwurf.inhalt, katalog).fehler.length === 0;
    const alt = mitInhalt && !altOk ? null : geprueft(entwurf);

    let neu: unknown;
    let ersetzungen: number | undefined;
    if (mitListe && alt) {
      const r = fachlich(() => aendereVorlage(alt, e.aenderungen as VorlagenAenderung[]));
      neu = r.vorlage;
      ersetzungen = r.ersetzungen;
    } else {
      neu = e.inhalt;
    }
    const { vorlage, hinweise } = fachlich(() => pruefeVorSpeichern(neu, katalog));
    const liste = alt ? vergleicheVorlagen(alt, vorlage) : [];
    if (alt && liste.length === 0 && e.notiz == null) return { version: entwurf.version, stand: entwurf.updated_at, unveraendert: true, hinweis: 'Der Entwurf hatte diesen Stand schon.' };

    const felder: Record<string, unknown> = { inhalt: vorlage };
    if (typeof e.notiz === 'string') felder.notiz = e.notiz.trim() || null;
    // Nur, wenn niemand den Entwurf seit dem Lesen geändert hat (zweites Gespräch)
    const { data, error } = await ctx.db.from(TABELLE).update(felder).eq('id', entwurf.id).eq('updated_at', entwurf.updated_at).select('id, updated_at');
    if (error) throw schreibfehler(error, 'Entwurf speichern');
    if (!data || data.length === 0) {
      throw new Fachfehler('Der Entwurf wurde inzwischen geändert, aktiviert oder verworfen. Bitte neu lesen (schreibvorlage_anzeigen mit entwurf: true) und die Änderung wiederholen.');
    }
    return {
      schluessel: entwurf.schluessel,
      version: entwurf.version,
      stand: (data[0] as { updated_at?: string }).updated_at ?? null,
      geaendert: alt ? liste.map((u) => ({ art: u.art, wo: u.wo })) : 'vollständig ersetzt (der vorige Stand bestand die Prüfung nicht)',
      ersetzungen,
      hinweise,
      vorher: alt ? (liste.length <= 30 ? liste.map((u) => ({ wo: u.wo, vorher: u.vorher ?? null })) : { anzahl: liste.length }) : { ersetzt_fehlerhaft: true },
      naechster_schritt: 'Dem Nutzer mit schreibvorlage_vorschau zeigen; aktivieren erst nach seiner Zustimmung.',
    };
  },
};

const aktivieren: Werkzeug = {
  name: 'schreibvorlage_aktivieren',
  titel: 'Schreibvorlage: Entwurf aktivieren',
  beschreibung:
    'Macht den offenen Entwurf einer Vorlage zur aktiven Fassung: Neue Schreiben dieser Art entstehen ab dann nach ' +
    'diesem Text (Betriebskostenabrechnung auch in Schritt 3 der App); die bisherige Fassung wird abgelöst und bleibt ' +
    'im Verlauf. Bereits erstellte Schreiben ändern sich nicht. Nur nach ausdrücklicher Zustimmung des Nutzers und mit ' +
    'version und stand aus der Vorschau.',
  eingabe: objekt({
    schluessel: SCHLUESSEL,
    version: VERSION('Version des Entwurfs, wie in der Vorschau gezeigt'),
    stand: TEXT('stand aus schreibvorlage_vorschau (bzw. schreibvorlage_bearbeiten) — wurde der Entwurf danach geändert, wird nicht aktiviert', 40),
  }, ['schluessel', 'version', 'stand']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'vorlagen_pflegen');
    const entwurf = await offenerEntwurf(ctx, e.schluessel as string);
    if (entwurf.version !== e.version) {
      throw new Fachfehler(`Der offene Entwurf ist Version ${entwurf.version}, nicht ${e.version}. Bitte die Vorschau erneut zeigen.`);
    }
    if (entwurf.updated_at !== e.stand) {
      throw new Fachfehler(`Der Entwurf (Version ${entwurf.version}) wurde nach der Vorschau noch geändert. Bitte die Vorschau erneut zeigen.`);
    }
    fachlich(() => pruefeVorSpeichern(entwurf.inhalt, katalogDer(entwurf)));
    // Die Datenbank prüft Version und Stand unter Sperre noch einmal; den Kanal liest sie aus dem Token
    const { data, error } = await ctx.db.rpc('schreibvorlage_aktivieren', {
      p_schluessel: entwurf.schluessel,
      p_version: entwurf.version,
      p_stand: entwurf.updated_at,
    });
    if (error) throw schreibfehler(error, 'Aktivieren');
    const r = data as { version: number; abgeloest: number | null };
    return {
      schluessel: entwurf.schluessel,
      aktiv: r.version,
      abgeloest: r.abgeloest ?? null,
      vorher: { aktive_version: r.abgeloest ?? null },
      verwendung: VERWENDUNG[entwurf.art],
      hinweis: 'Neue Schreiben entstehen ab jetzt nach dieser Fassung; bereits erstellte bleiben, wie sie sind.',
    };
  },
};

const entwurfVerwerfen: Werkzeug = {
  name: 'schreibvorlage_entwurf_verwerfen',
  titel: 'Schreibvorlage: Entwurf verwerfen',
  beschreibung: 'Löscht den offenen Entwurf einer Vorlage. Aktive und abgelöste Fassungen bleiben immer stehen. Nur nach Rückfrage.',
  eingabe: objekt({ schluessel: SCHLUESSEL, version: VERSION('Version des Entwurfs') }, ['schluessel', 'version']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'vorlagen_pflegen');
    const entwurf = await offenerEntwurf(ctx, e.schluessel as string);
    if (entwurf.version !== e.version) throw new Fachfehler(`Der offene Entwurf ist Version ${entwurf.version}, nicht ${e.version}.`);
    await loescheZeile(ctx, TABELLE, entwurf.id, 'Entwurf verwerfen');
    return {
      schluessel: entwurf.schluessel,
      verworfen: entwurf.version,
      geloescht: { version: entwurf.version, notiz: entwurf.notiz, basis_version: entwurf.basis_version, inhalt: entwurf.inhalt },
    };
  },
};

const stilllegen: Werkzeug = {
  name: 'schreibvorlage_stilllegen',
  titel: 'Eigene Schreibvorlage stilllegen',
  beschreibung:
    'Nimmt eine eigene Vorlage aus dem Gebrauch: Die aktive Fassung wird abgelöst, danach entstehen keine Schreiben ' +
    'mehr nach ihr. Alle Fassungen bleiben im Verlauf; ein neuer Entwurf daraus macht sie wieder nutzbar. Die ' +
    'Vorlage der Betriebskostenabrechnung lässt sich nicht stilllegen. Nur nach Rückfrage.',
  eingabe: objekt({ schluessel: SCHLUESSEL, version: VERSION('Aktive Version, die stillgelegt wird') }, ['schluessel', 'version']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'vorlagen_pflegen');
    const s = e.schluessel as string;
    if (s === BKA_SCHLUESSEL) throw new Fachfehler('Die Vorlage der Betriebskostenabrechnung lässt sich nicht stilllegen, nur durch einen neuen Entwurf ändern.');
    const { data, error } = await ctx.db.rpc('schreibvorlage_stilllegen', { p_schluessel: s, p_version: e.version });
    if (error) throw schreibfehler(error, 'Stilllegen');
    return { schluessel: s, stillgelegt: (data as { version: number }).version, vorher: { aktive_version: (data as { version: number }).version } };
  },
};

// ─── Eigene Schreiben erstellen ─────────────────────────────────────────────────

const BRIEF_EINGABE: Record<string, Schema> = {
  schluessel: SCHLUESSEL,
  mietvertrag_id: ID('Mietvertrag, an dessen Mieter das Schreiben geht (Platzhalter aus dem Vertrag)'),
  immobilie_id: ID('Nur ohne Vertrag (Vorlage ohne vertrag_noetig): Objekt, unter dem das Schreiben abgelegt wird'),
  empfaenger_name: TEXT('Nur ohne Vertrag: Name des Empfängers', 200),
  felder: FELDWERTE,
  weitere_anlagen: WEITERE_ANLAGEN,
  ...EMPFAENGER_FELDER,
};

interface BriefEntwurf {
  fassung: { schluessel: string; version: number; status: string; name: string | null };
  vorlage: Schreibvorlage;
  daten: EigenesSchreibenDaten;
  unterzeichner: Unterzeichner;
  ablage: { vertragId?: string; immobilieId?: string };
  weitereAnlagen: string[];
  /** Am Vertrag: woher die Anschrift kommt (Korrespondenzanschrift, Mietsache, nach Auszug fehlend; 17.12.2026) */
  anschriftWahl: AnschriftWahl | null;
}

async function briefEntwerfen(e: Record<string, unknown>, ctx: Kontext, version?: unknown): Promise<BriefEntwurf> {
  const { fassung, vorlage } = await vorlageFuerSchreiben(ctx, e.schluessel as string, version);
  if (fassung.art !== 'eigen') {
    throw new Fachfehler(`„${fassung.schluessel}“ ist keine eigene Vorlage. Die Betriebskostenabrechnung entsteht mit bka_abrechnung_vorschau und bka_abrechnung_ablegen.`);
  }
  const vertragNoetig = einstellungenMitVorgabe(vorlage, EIGEN_KATALOG).vertrag_noetig;
  const vertragId = typeof e.mietvertrag_id === 'string' ? e.mietvertrag_id : null;
  if (vertragId && e.immobilie_id != null) throw new Fachfehler('Entweder mietvertrag_id oder immobilie_id, nicht beides.');
  if (!vertragId && vertragNoetig) throw new Fachfehler(`Die Vorlage „${fassung.name ?? fassung.schluessel}“ entsteht immer für einen Mietvertrag — bitte mietvertrag_id angeben.`);
  const briefdatum = briefDatum(ctx.heute);
  const weitereAnlagen = ((e.weitere_anlagen as string[] | undefined) ?? []).map((x) => x.trim()).filter(Boolean);
  const unterzeichner = await ladeUnterzeichner(ctx, e.unterzeichner_email);
  const felder = (e.felder as Record<string, unknown> | undefined) ?? undefined;

  let daten: EigenesSchreibenDaten;
  let ablage: BriefEntwurf['ablage'];
  let anschriftWahl: AnschriftWahl | null = null;
  if (vertragId) {
    if (typeof e.empfaenger_name === 'string') throw new Fachfehler('empfaenger_name gibt es nur ohne Vertrag; am Vertrag gehen Schreiben an dessen Mieter.');
    const akte = await ladeVertragsakte(ctx, vertragId);
    const empfaenger = briefempfaenger(akte, e);
    const { anschrift: anschriftZeile, gruss } = anredeFuerSchreiben(empfaenger.anrede, empfaenger.mieter);
    const v = akte.vertrag;
    daten = {
      briefdatum,
      empfaenger: {
        anschrift: anschriftZeile || undefined,
        name: empfaenger.mieter.map((m) => `${m.vorname} ${m.nachname}`.trim()),
        zeilen: empfaenger.zeilen,
        gruss,
      },
      vertrag: {
        mieterNamen: empfaenger.mieter.map((m) => `${m.vorname} ${m.nachname}`.trim()),
        objektName: objektName(akte.immobilie),
        objektAdresse: akte.immobilie ? anschrift(akte.immobilie) : '',
        einheit: einheitText(akte.einheit),
        einheitentyp: akte.einheit?.einheitentyp ?? null,
        etage: akte.einheit?.etage ?? null,
        qm: akte.einheit?.qm ?? null,
        zimmer: akte.einheit?.anzahl_zimmer ?? null,
        mietbeginn: v.start_datum,
        vertragsende: getVertragsende(v),
        laufend: istLaufenderVertrag(v, ctx.stichtag),
        kaltmiete: v.kaltmiete,
        betriebskosten: v.betriebskosten,
      },
      felder,
    };
    ablage = { vertragId };
    anschriftWahl = empfaenger.wahl;
  } else {
    if (typeof e.immobilie_id !== 'string') throw new Fachfehler('Ohne Vertrag bitte immobilie_id angeben — unter diesem Objekt wird das Schreiben abgelegt.');
    const objektZeile = genauEine<ImmobilieZeile>(await ctx.db.from('immobilien').select(IMMOBILIE_SPALTEN).eq('id', e.immobilie_id).maybeSingle(), 'Objekt');
    const name = typeof e.empfaenger_name === 'string' ? e.empfaenger_name.trim() : '';
    const strasse = typeof e.anschrift_strasse === 'string' ? e.anschrift_strasse.trim() : '';
    const plzOrt = typeof e.anschrift_plz_ort === 'string' ? e.anschrift_plz_ort.trim() : '';
    if (!name || !strasse || !plzOrt) throw new Fachfehler('Ohne Vertrag bitte empfaenger_name, anschrift_strasse und anschrift_plz_ort angeben.');
    const teile = name.split(/\s+/);
    const { anschrift: anschriftZeile, gruss } = anredeFuerSchreiben(
      typeof e.anrede === 'string' ? e.anrede : '',
      [{ vorname: teile.slice(0, -1).join(' '), nachname: teile[teile.length - 1] }],
    );
    daten = { briefdatum, empfaenger: { anschrift: anschriftZeile || undefined, name, zeilen: [strasse, plzOrt], gruss }, vertrag: null, felder };
    ablage = { immobilieId: objektZeile.id };
  }
  // Fehlende Pflichtfelder oder Platzhalter ohne Wert gehen im Wortlaut an Claude
  fachlich(() => eigenesSchreiben(vorlage, daten, unterzeichner));
  return {
    fassung: { schluessel: fassung.schluessel, version: fassung.version, status: fassung.status, name: fassung.name },
    vorlage,
    daten,
    unterzeichner,
    ablage,
    weitereAnlagen,
    anschriftWahl,
  };
}

/** Herkunft und Hinweise der Anschrift für Vorschau und Ablage — die Anschrift selbst steht schon unter empfaenger */
function anschriftHinweise(w: AnschriftWahl) {
  const { anschrift_herkunft, anschrift_hinweise, neue_anschrift_fehlt } = anschriftAngaben(w);
  return { anschrift_herkunft, anschrift_hinweise, neue_anschrift_fehlt };
}

/** Setzt das PDF und zeichnet den gedruckten Text auf */
async function briefSetzen(ctx: Kontext, b: BriefEntwurf): Promise<{ pdf: Blob; seiten: string[][]; bilderVollstaendig: boolean }> {
  if (!ctx.briefMittel) throw new Fachfehler('Schreiben lassen sich in dieser Umgebung nicht erzeugen.');
  const mittel = await ctx.briefMittel();
  const aufnahme = mitTextaufnahme(mittel.neuesPdf);
  const pdf = fachlich(() =>
    eigenesSchreibenSetzen(b.daten, { neuesPdf: aufnahme.neuesPdf, bilder: mittel.bilder }, {
      vorlage: b.vorlage,
      unterzeichner: b.unterzeichner,
      weitereAnlagen: b.weitereAnlagen,
    }),
  );
  const { logo, ihk, creditreform } = mittel.bilder;
  return { pdf, seiten: aufnahme.seiten(), bilderVollstaendig: !!(logo && ihk && creditreform) };
}

const briefVorschau: Werkzeug = {
  name: 'brief_vorschau',
  titel: 'Schreiben aus eigener Vorlage ansehen (Vorschau)',
  beschreibung:
    'Entwirft ein Schreiben nach einer eigenen Vorlage (z. B. Vermieterbescheinigung) mit echten Daten und speichert ' +
    'nichts: an die Mieter eines Vertrags (mietvertrag_id) oder, wenn die Vorlage es zulässt, an eine freie Anschrift ' +
    '(immobilie_id, empfaenger_name, anschrift_*). Eigene Felder der Vorlage mit felder. Zeigt den gedruckten Text je ' +
    'Seite. Mit vorlage_version auch einen Entwurf der Vorlage. Dem Nutzer zeigen; dann brief_ablegen.',
  eingabe: objekt({ ...BRIEF_EINGABE, vorlage_version: VERSION('Bestimmte Version der Vorlage, etwa der Entwurf; ohne Angabe die aktive') }, ['schluessel']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const b = await briefEntwerfen(e, ctx, e.vorlage_version);
    const gesetzt = await briefSetzen(ctx, b);
    return {
      vorlage: b.fassung,
      unterzeichner: b.unterzeichner.unterschrift,
      empfaenger: { name: b.daten.empfaenger.name, anschrift: b.daten.empfaenger.zeilen },
      ...(b.anschriftWahl ? anschriftHinweise(b.anschriftWahl) : {}),
      ablage: b.ablage.vertragId ? 'am Mietvertrag' : 'am Objekt',
      kategorie: b.vorlage.kategorie ?? 'Schriftverkehr',
      seiten: gesetzt.seiten.length,
      text: gesetzt.seiten.map((s, i) => `— Seite ${i + 1} —\n${s.join('\n')}`).join('\n\n'),
      ...(b.fassung.status !== 'aktiv' ? { hinweis: `Version ${b.fassung.version} ist nicht aktiv; abgelegt wird nur nach der aktiven Fassung.` } : {}),
      ...(gesetzt.bilderVollstaendig ? {} : { warnung: BILDER_FEHLEN }),
    };
  },
};

const briefAblegen: Werkzeug = {
  name: 'brief_ablegen',
  titel: 'Schreiben aus eigener Vorlage erstellen und ablegen',
  beschreibung:
    'Erstellt ein Schreiben nach der aktiven Fassung einer eigenen Vorlage als PDF und legt es unter Dokumente ab — am ' +
    'Mietvertrag, ohne Vertrag am Objekt — in der Kategorie der Vorlage. Versendet nichts. Vorher brief_vorschau zeigen; ' +
    'dieselben Angaben übergeben.',
  eingabe: objekt(BRIEF_EINGABE, ['schluessel']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const b = await briefEntwerfen(e, ctx);
    const gesetzt = await briefSetzen(ctx, b);
    if (!gesetzt.bilderVollstaendig) throw new Fachfehler(BILDER_FEHLEN);
    const titelName = b.fassung.name ?? b.fassung.schluessel;
    const ablage = await legeSchreibenAb(ctx, {
      ordner: 'schreiben',
      ...b.ablage,
      name: schluesselAusName(titelName),
      titel: `${titelName} (${titelDatum(ctx.heute)})`,
      kategorie: b.vorlage.kategorie ?? 'Schriftverkehr',
      pdf: gesetzt.pdf,
    });
    return {
      ok: true,
      dokument_id: ablage.dokumentId,
      dokument_pfad: ablage.pfad,
      link: await linkZu(ctx, ablage.pfad),
      vorlage: { schluessel: b.fassung.schluessel, version: b.fassung.version },
      seiten: gesetzt.seiten.length,
      // Auch hier: „neue Anschrift fehlt“ soll nicht nur in der Vorschau stehen (Review 17.12.2026)
      ...(b.anschriftWahl ? anschriftHinweise(b.anschriftWahl) : {}),
      hinweis: 'Abgelegt unter Dokumente; versendet ist nichts.',
    };
  },
};

export const SCHREIBVORLAGEN_WERKZEUGE: readonly Werkzeug[] = [
  auflisten,
  bausteine,
  anzeigen,
  unterschiede,
  vorschau,
  entwurfAnlegen,
  bearbeiten,
  aktivieren,
  entwurfVerwerfen,
  stilllegen,
  briefVorschau,
  briefAblegen,
];
