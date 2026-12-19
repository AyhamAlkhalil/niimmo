// Schriftstücke über Claude (06.12.2026; Kundenwunsch „alles, was im Portal möglich ist“, Wahl „Erzeugen + ablegen“):
// Claude erstellt die Schreiben der App im selben Briefbogen und legt sie ab wie der jeweilige Dialog. Versendet wird
// hier nichts; Mahnung und Kündigungsbestätigung verschickt versand.ts (seit 06.12.2026) über die Functions der App.
// Der Satz liegt in _shared (mieterhoehungSchreiben.ts usw.), App und Server setzen byteweise dasselbe PDF.
//
// Je Schreiben zwei Werkzeuge: …_vorschau (liest nur, zeigt Eckdaten, Hinweise und den gedruckten Text) und …_ablegen
// (prüft erneut, speichert Datei, Dokumentzeile und Vorgang). So sieht der Nutzer den Brief, bevor er im System steht.

import { MIETERHOEHUNG_SCHLUESSEL } from '../../_shared/mieterhoehungVorlage.ts';
import { type SchreibenSatz, type Schreibvorlage, VorlagenFehler } from '../../_shared/schreibvorlage.ts';
import { FREIGEGEBENE_VERSION, ladeSchreibvorlage, pruefeFreigegebeneVersion, VORLAGE_VERSION } from '../vorlagen.ts';
import { mitTextaufnahme, type BriefMittel, type Unterzeichner } from '../../_shared/briefbogen.ts';
import { anredeAusDatenbank } from '../../_shared/kuendigungsbestaetigung.ts';
import {
  kappungsBasis,
  kappungsgrenzeProzent,
  maximaleKaltmiete,
  offeneVerlangenIds,
  SPERRFRIST_MONATE,
  vereinbarteErhoehung,
  wirksamAbAusZugang,
  zugangFehler,
  zugangVorgabe,
  type ErhoehungsVorgang,
} from '../../_shared/mieterhoehung.ts';
import {
  BEGRUENDUNGS_BEZEICHNUNG,
  mieterhoehungSetzen,
  pruefeErhoehungsdaten,
  type BegruendungsArt,
  type MieterhoehungPdfData,
} from '../../_shared/mieterhoehungSchreiben.ts';
import { getVertragsende, istLaufenderVertrag } from '../../_shared/mietkonto.ts';
import { anschrift, EINHEIT_SPALTEN, einheitText, IMMOBILIE_SPALTEN, objektName, type EinheitZeile, type ImmobilieZeile } from '../daten.ts';
import { BETRAG, DATUM_FELD, ID, objekt, TEXT, type Schema } from '../eingabe.ts';
import {
  cent,
  ergebnis,
  Fachfehler,
  genauEine,
  heuteInBerlin,
  type Kontext,
  NUR_ADMIN,
  pruefeKiRecht,
  schreibfehler,
  type Werkzeug,
} from '../werkzeug.ts';
import { anschriftAngaben, ladeKorrespondenzanschriften, waehleAnschrift, type AnschriftWahl } from '../anschriften.ts';
import type { Korrespondenzanschrift } from '../../_shared/korrespondenzanschrift.ts';
import { erhoehungsFehler } from './vertraege.ts';
import { LINK_SEKUNDEN } from './verwaltung.ts';

const BUCKET = 'dokumente';

// ---------- Gemeinsam für alle Schreiben ----------

/** TT.MM.JJJJ — Datum im Briefkopf, wie toLocaleDateString('de-DE', 2-stellig) der App */
export function briefDatum(isoTag: string): string {
  return isoTag.slice(0, 10).split('-').reverse().join('.');
}

/** „6.12.2026“ — wie toLocaleDateString('de-DE') im Dokumenttitel der App */
export function titelDatum(isoTag: string): string {
  const [j, m, t] = isoTag.slice(0, 10).split('-').map(Number);
  return `${t}.${m}.${j}`;
}

/** HHmmss in Berlin — trennt zwei Schreiben desselben Tages im Pfad wie schriftstueckPfad (utils/storagePfad.ts) */
function uhrzeitBerlin(jetzt: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(jetzt).replace(/:/g, '');
}

interface UnterzeichnerZeile extends Unterzeichner {
  id: string;
}

/**
 * Wer unterschreibt — wie useUnterzeichnerWahl der App: ohne Angabe der Angemeldete, sonst die genannte E-Mail. Ist
 * niemand passend eingetragen, entsteht kein Schreiben (es soll nie still jemand anderes unterzeichnen).
 */
export async function ladeUnterzeichner(ctx: Kontext, email?: unknown): Promise<Unterzeichner> {
  const liste = (ergebnis<UnterzeichnerZeile[] | null>(
    await ctx.db.from('briefunterzeichner').select('id, email, kontaktname, unterschrift, funktion, telefon').order('kontaktname'),
    'Unterzeichner lesen',
  ) ?? []);
  const gewuenscht = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
  const gesucht = gewuenscht ?? (ctx.email ?? '').trim().toLowerCase();
  const treffer = liste.find((u) => (u.email ?? '').trim().toLowerCase() === gesucht);
  if (treffer) {
    const { email: e, kontaktname, unterschrift, funktion, telefon } = treffer;
    return { email: e, kontaktname, unterschrift, funktion, telefon };
  }
  const eingetragen = liste.map((u) => `${u.unterschrift} (${u.email})`).join(', ') || 'niemand';
  throw new Fachfehler(
    gewuenscht
      ? `${gewuenscht} ist nicht als Unterzeichner eingetragen. Eingetragen sind: ${eingetragen}.`
      : `Ihr Konto unterzeichnet keine Schreiben. Bitte mit unterzeichner_email wählen, wer unterschreibt: ${eingetragen}.`,
  );
}

interface VertragsmieterZeile {
  mieter: {
    id?: string;
    vorname: string | null;
    nachname: string | null;
    firmenname: string | null;
    anrede: string | null;
    /** Für den Versand (06.12.2026): Empfänger wählt der Nutzer aus diesen Adressen */
    hauptmail?: string | null;
    weitere_mails?: string | null;
  } | null;
}

export interface Briefempfaenger {
  /** Für Anrede und Anschrift; eine Firma steht mit ihrem Namen als Nachname */
  mieter: Array<{ vorname: string; nachname: string }>;
  /** „Max Muster & Erika Muster“ wie in den Dialogen */
  name: string;
  /** 'Herr' | 'Frau' | '' — nur bei genau einem Mieter wirksam (anredeFuerSchreiben) */
  anrede: string;
  /** Anschrift unter dem Namen, je Zeile (17.12.2026; auch im Ausland mehr als zwei) */
  zeilen: string[];
  /** Erste Zeile und der Rest — für die Felder mieterAdresse/mieterPlzOrt der Generatoren */
  strasse: string;
  plzOrt: string;
  /** Woher die Anschrift kommt und was zu beachten ist — für Vorschau und Ablage */
  wahl: AnschriftWahl;
}

/** Vertrag mit Einheit, Objekt und Mietern — was jedes Schreiben im Kopf braucht */
export interface Vertragsakte {
  vertrag: {
    id: string;
    einheit_id: string | null;
    status: string | null;
    start_datum: string | null;
    ende_datum: string | null;
    kuendigungsdatum: string | null;
    kaltmiete: number | null;
    betriebskosten: number | null;
    letzte_mieterhoehung_am: string | null;
    mietanpassung_art: string | null;
    /** Gesetzt von der fristlosen Kündigung (Mahnstufe 3) — dann ohne ende_datum bis zur Rückgabe */
    raeumungsfrist_bis: string | null;
    mahnstufe?: number | null;
    letzte_mahnung_am?: string | null;
    /** Freitext bis 17.12.2026, nur noch Rückfall der Anschrift */
    neue_anschrift?: string | null;
    /** Mit dem Einheitentyp: Wohnraum oder Gewerbe (Bedingungen der Schreibvorlagen) */
    vertragsart?: string | null;
  };
  einheit: EinheitZeile | null;
  immobilie: ImmobilieZeile | null;
  mieter: VertragsmieterZeile['mieter'][];
  /** Korrespondenzanschriften der Mieter (17.12.2026) */
  anschriften?: Korrespondenzanschrift[];
}

export async function ladeVertragsakte(ctx: Kontext, vertragId: string): Promise<Vertragsakte> {
  const vertrag = genauEine<Vertragsakte['vertrag']>(
    await ctx.db.from('mietvertrag')
      .select('id, einheit_id, status, start_datum, ende_datum, kuendigungsdatum, kaltmiete, betriebskosten, letzte_mieterhoehung_am, mietanpassung_art, raeumungsfrist_bis, mahnstufe, letzte_mahnung_am, neue_anschrift, vertragsart')
      .eq('id', vertragId)
      .maybeSingle(),
    'Mietvertrag',
  );
  const einheit = vertrag.einheit_id
    ? ergebnis<EinheitZeile | null>(await ctx.db.from('einheiten').select(EINHEIT_SPALTEN).eq('id', vertrag.einheit_id).maybeSingle(), 'Einheit lesen')
    : null;
  const immobilie = einheit?.immobilie_id
    ? ergebnis<ImmobilieZeile | null>(await ctx.db.from('immobilien').select(IMMOBILIE_SPALTEN).eq('id', einheit.immobilie_id).maybeSingle(), 'Objekt lesen')
    : null;
  const zeilen = ergebnis<VertragsmieterZeile[] | null>(
    await ctx.db.from('mietvertrag_mieter')
      .select('position, mieter:mieter!mietvertrag_mieter_mieter_id_fkey(id, vorname, nachname, firmenname, anrede, hauptmail, weitere_mails)')
      .eq('mietvertrag_id', vertragId)
      .order('position'),
    'Vertragsmieter lesen',
  ) ?? [];
  const mieter = zeilen.map((z) => z.mieter).filter(Boolean);
  const anschriften = await ladeKorrespondenzanschriften(ctx, mieter.map((m) => m?.id ?? '').filter(Boolean));
  return { vertrag, einheit, immobilie, mieter, anschriften };
}

/**
 * Empfänger wie in den Dialogen: alle Mieter des Vertrags; Anschrift nach _shared/korrespondenzanschrift.ts
 * (Korrespondenzanschrift am Briefdatum, sonst die Mietsache — seit 17.12.2026, vorher immer die Mietsache). Eine
 * abweichende Postanschrift für nur dieses Schreiben und die Anrede gibt der Nutzer an.
 */
export function briefempfaenger(
  akte: Vertragsakte,
  eingabe: { anrede?: unknown; anschrift_strasse?: unknown; anschrift_plz_ort?: unknown },
  stichtag: string = heuteInBerlin(),
): Briefempfaenger {
  const mieter = akte.mieter
    .map((m) => {
      const vorname = (m?.vorname ?? '').trim();
      const nachname = (m?.nachname ?? '').trim();
      return vorname || nachname ? { vorname, nachname } : { vorname: '', nachname: (m?.firmenname ?? '').trim() };
    })
    .filter((m) => m.vorname || m.nachname);
  if (mieter.length === 0) throw new Fachfehler('Am Vertrag ist kein Mieter eingetragen — an wen sollte das Schreiben gehen?');
  // Eine Firma (ohne Vor- und Nachname) wird nie mit Herr/Frau angesprochen, auch wenn am Datensatz eine Anrede steht
  const person = akte.mieter.length === 1 && !!`${akte.mieter[0]?.vorname ?? ''}${akte.mieter[0]?.nachname ?? ''}`.trim();
  const ausDb = person ? anredeAusDatenbank(akte.mieter[0]?.anrede) : 'ohne';
  const anrede = typeof eingabe.anrede === 'string' ? eingabe.anrede : ausDb === 'ohne' ? '' : ausDb;
  const wahl = waehleAnschrift(
    {
      mieter: akte.mieter
        .filter((m): m is NonNullable<typeof m> => !!m)
        .map((m, i) => ({
          id: m.id ?? `ohne-id-${i}`,
          name: `${m.vorname ?? ''} ${m.nachname ?? ''}`.trim() || (m.firmenname ?? '').trim() || 'Mieter',
        })),
      anschriften: akte.anschriften ?? [],
      objekt: akte.immobilie,
      vertrag: akte.vertrag,
      stichtag,
    },
    eingabe,
  );
  return {
    mieter,
    name: mieter.map((m) => `${m.vorname} ${m.nachname}`.trim()).join(' & '),
    anrede,
    zeilen: wahl.zeilen,
    strasse: wahl.zeilen[0] ?? '',
    plzOrt: wahl.zeilen.slice(1).join(', '),
    wahl,
  };
}

/** Setzt ein Schreiben mit den Mitteln des Servers und zeichnet den gedruckten Text für die Vorschau auf */
/** Ein Schreiben ohne Logo und Fußzeilenbilder wird nicht abgelegt; jeder neue Versuch lädt fehlende Bilder nach */
export const BILDER_FEHLEN =
  'Logo oder Fußzeilenbilder des Briefbogens waren gerade nicht abrufbar. Bitte in einem Moment erneut versuchen.';

export async function setzeSchreiben<T>(
  ctx: Kontext,
  setzen: (daten: T, mittel: BriefMittel, satz: SchreibenSatz) => Blob,
  daten: T,
  vorlage: Schreibvorlage,
): Promise<{ pdf: Blob; seiten: string[][]; bilderVollstaendig: boolean }> {
  if (!ctx.briefMittel) throw new Fachfehler('Schreiben lassen sich in dieser Umgebung nicht erzeugen.');
  const mittel = await ctx.briefMittel();
  const aufnahme = mitTextaufnahme(mittel.neuesPdf);
  let pdf: Blob;
  try {
    pdf = setzen(daten, { neuesPdf: aufnahme.neuesPdf, bilder: mittel.bilder }, { vorlage });
  } catch (e) {
    // Was der Vorlage fehlt (Pflichtangabe, Wert eines Platzhalters), kann der Nutzer selbst ändern — im Wortlaut weitergeben
    if (e instanceof VorlagenFehler) throw new Fachfehler(`Das Schreiben lässt sich nach dieser Vorlage nicht setzen. ${e.message}`);
    // Pflichtangaben prüfen die Werkzeuge vorher (z. B. pruefeErhoehungsdaten); was hier noch scheitert, ist intern
    console.error('[mcp] Schreiben nicht gesetzt:', e instanceof Error ? e.message : String(e));
    throw new Fachfehler('Das Schreiben konnte nicht erzeugt werden.');
  }
  const { logo, ihk, creditreform } = mittel.bilder;
  return { pdf, seiten: aufnahme.seiten(), bilderVollstaendig: !!(logo && ihk && creditreform) };
}

export interface Ablage {
  dokumentId: string;
  pfad: string;
  /**
   * Nimmt Dokumentzeile und Datei wieder weg, wenn der Vorgang danach scheitert. null, wenn beides weg ist, sonst der
   * Satz für den Nutzer, was liegen blieb (eine Datei ohne Dokumentzeile ist in der App unsichtbar).
   */
  entfernen(): Promise<string | null>;
}

/** Entfernt eine Datei des Schreibens; false (und protokolliert), wenn sie bleibt */
async function dateiEntfernen(ctx: Kontext, pfad: string): Promise<boolean> {
  const { data, error } = await ctx.db.storage.from(BUCKET).remove([pfad]);
  if (error || !data || data.length === 0) {
    console.error('[mcp] Datei des Schreibens nicht entfernt:', pfad, error?.message ?? '0 Dateien');
    return false;
  }
  return true;
}

/**
 * Legt ein Schreiben ab wie die Dialoge: Datei im Bucket unter <ordner>/<vertrag>/<name>_<Tag>_<Uhrzeit>.pdf (ohne
 * Mieternamen — Supabase lehnt Umlaute ab), Zeile in dokumente (Kategorie Schriftverkehr; ohne sie ist die Datei in der
 * App unsichtbar). Scheitert die Zeile, verschwindet die Datei wieder.
 */
export async function legeSchreibenAb(
  ctx: Kontext,
  /** kategorie: wie im jeweiligen Dialog (Vorgabe Schriftverkehr; die Kündigungsbestätigung legt unter Kündigung ab) */
  a: {
    ordner: string;
    /** Am Vertrag ablegen — oder, für ein Schreiben ohne Vertrag (eigene Vorlage, 16.12.2026), am Objekt */
    vertragId?: string;
    immobilieId?: string;
    name: string;
    titel: string;
    pdf: Blob;
    kategorie?: string;
    /** Datum des Dokuments in der Liste (JJJJ-MM-TT); die Kündigung steht wie im Dialog unter dem Kündigungstag */
    hochgeladenAm?: string;
  },
): Promise<Ablage> {
  // dokumente_reference_check: genau eines von beiden
  if (!a.vertragId === !a.immobilieId) throw new Error('legeSchreibenAb: genau eines von vertragId und immobilieId');
  await pruefeKiRecht(ctx, 'dokumente_ablegen');
  const pfad = `${a.ordner}/${a.vertragId ?? a.immobilieId}/${a.name}_${ctx.heute}_${uhrzeitBerlin()}.pdf`;
  const bytes = new Uint8Array(await a.pdf.arrayBuffer());
  const { error: hochladeFehler } = await ctx.db.storage.from(BUCKET).upload(pfad, bytes, { contentType: 'application/pdf', upsert: false });
  if (hochladeFehler) {
    console.error('[mcp] Schreiben nicht gespeichert:', hochladeFehler.message);
    throw new Fachfehler('Das Schreiben konnte nicht gespeichert werden. Bitte später erneut versuchen.');
  }
  const { data: dokument, error } = await ctx.db.from('dokumente')
    .insert({
      titel: a.titel,
      pfad,
      kategorie: a.kategorie ?? 'Schriftverkehr',
      dateityp: 'application/pdf',
      ...(a.vertragId ? { mietvertrag_id: a.vertragId } : { immobilie_id: a.immobilieId }),
      groesse_bytes: bytes.length,
      erstellt_von: ctx.benutzerId,
      kanal: 'claude',
      ...(a.hochgeladenAm ? { hochgeladen_am: new Date(`${a.hochgeladenAm}T12:00:00Z`).toISOString() } : {}),
    })
    .select('id')
    .single();
  if (error || !dokument) {
    await dateiEntfernen(ctx, pfad);
    throw schreibfehler(error ?? { message: 'keine Zeile angelegt' }, 'Schreiben unter Dokumente ablegen');
  }
  return {
    dokumentId: dokument.id,
    pfad,
    async entfernen() {
      const { data: weg, error: loeschFehler } = await ctx.db.from('dokumente').delete().eq('id', dokument.id).select('id');
      if (loeschFehler || !weg || weg.length === 0) {
        console.error('[mcp] Dokumentzeile nicht entfernt:', loeschFehler?.message ?? '0 Zeilen');
        return 'Das Schreiben ließ sich nicht wieder entfernen und liegt unter Dokumente — bitte dort löschen.';
      }
      // Erst die Zeile, dann die Datei: Bleibt die Datei, ist sie unsichtbar, aber kein Schreiben ohne Vorgang
      return (await dateiEntfernen(ctx, pfad))
        ? null
        : `Die PDF-Datei blieb im Speicher (${pfad}); in der App ist sie nicht sichtbar.`;
    },
  };
}

/** Link zum abgelegten PDF (10 Minuten), damit der Nutzer es gleich ansehen oder drucken kann */
export async function linkZu(ctx: Kontext, pfad: string): Promise<string | null> {
  const { data, error } = await ctx.db.storage.from(BUCKET).createSignedUrl(pfad, LINK_SEKUNDEN);
  if (error || !data?.signedUrl) {
    console.error('[mcp] Link nicht erzeugt:', error?.message ?? 'ohne Antwort');
    return null;
  }
  return data.signedUrl;
}

export const EMPFAENGER_FELDER: Record<string, Schema> = {
  anrede: {
    type: 'string',
    enum: ['Herr', 'Frau', ''],
    description: 'Nur bei genau einem Mieter: „Sehr geehrter Herr …“; leer = alle Mieter neutral beim Namen. Ohne Angabe gilt die Anrede am Mieter.',
  },
  anschrift_strasse: TEXT(
    'Nur für eine einmalige abweichende Anschrift dieses Schreibens: Straße und Hausnummer (zusammen mit anschrift_plz_ort). ' +
      'Ohne Angabe gilt die hinterlegte Korrespondenzanschrift, sonst die Mietsache. Dauerhaft: korrespondenzanschrift_hinterlegen.',
    200,
  ),
  anschrift_plz_ort: TEXT('Einmalige abweichende Anschrift: PLZ und Ort', 200),
  unterzeichner_email: TEXT('Wer unterschreibt (E-Mail aus den Briefunterzeichnern); ohne Angabe der Angemeldete', 200),
};

// ---------- Mieterhöhungsverlangen (§ 558 BGB) — wie RentIncreaseModal ----------

const BEGRUENDUNGSARTEN = Object.keys(BEGRUENDUNGS_BEZEICHNUNG) as BegruendungsArt[];

const ERHOEHUNG_EINGABE = objekt({
  mietvertrag_id: ID('ID des Mietvertrags'),
  neue_kaltmiete: BETRAG('Verlangte Nettokaltmiete in Euro (höher als bisher, höchstens bis zur Kappungsgrenze)'),
  neue_betriebskosten: BETRAG('Betriebskosten-Vorauszahlung im Schreiben; ohne Angabe die bisherige'),
  begruendungsart: {
    type: 'string',
    enum: BEGRUENDUNGSARTEN,
    description: 'Begründungsmittel nach § 558a Abs. 2 BGB: mietspiegel, mietdatenbank, gutachten, vergleichswohnungen',
  },
  begruendung: TEXT(
    'Begründung, die der Mieter nachprüfen kann (z. B. Mietspiegel mit Feld und Spanne, drei Vergleichswohnungen). Jede Zeile ' +
      'wird ein Absatz, mit Leerzeichen eingerückte Zeilen eine Aufzählung.',
    4000,
  ),
  zugang_am: DATUM_FELD('Tag, an dem das Schreiben dem Mieter zugeht; ohne Angabe heute + 3 Tage Postlaufzeit. Bestimmt den Wirksamkeitstag.'),
  mietsache: TEXT('Bezeichnung der Mietsache im Brieftext; ohne Angabe aus der Einheit (Art, Lage, Zimmer, m²)', 200),
  ...EMPFAENGER_FELDER,
}, ['mietvertrag_id', 'neue_kaltmiete', 'begruendungsart', 'begruendung']);

interface ErhoehungsEntwurf {
  akte: Vertragsakte;
  daten: MieterhoehungPdfData;
  wirksamAb: string;
  zugangAm: string;
  alteKaltmiete: number;
  alteBetriebskosten: number;
  neueKaltmiete: number;
  neueBetriebskosten: number;
  /** Offene Verlangen, die das neue Schreiben ersetzt (der Dialog zieht sie danach zurück) */
  offeneIds: string[];
  /** Gesetzt, wenn die Kappungsgrenze überschritten ist */
  kappungsHinweis: string | null;
  eckdaten: Record<string, unknown>;
  hinweise: string[];
}

/** Monate zwischen zwei Kalendertagen, abgerundet */
function volleMonate(vonIso: string, bisIso: string): number {
  const [j1, m1, t1] = vonIso.slice(0, 10).split('-').map(Number);
  const [j2, m2, t2] = bisIso.slice(0, 10).split('-').map(Number);
  return (j2 - j1) * 12 + (m2 - m1) - (t2 < t1 ? 1 : 0);
}

async function erhoehungEntwerfen(e: Record<string, unknown>, ctx: Kontext): Promise<ErhoehungsEntwurf> {
  const vertragId = e.mietvertrag_id as string;
  const akte = await ladeVertragsakte(ctx, vertragId);
  const { vertrag, einheit, immobilie } = akte;
  const ende = getVertragsende(vertrag);
  if (ende && ende.slice(0, 10) < ctx.heute) throw new Fachfehler(`Der Vertrag ist zum ${briefDatum(ende)} beendet.`);
  // Fristlos gekündigt (Stufe 3): bis zur Rückgabe ohne ende_datum, aber kein Mietverhältnis für ein Verlangen mehr
  if (vertrag.raeumungsfrist_bis) {
    throw new Fachfehler(`Der Vertrag ist fristlos gekündigt (Räumung bis ${briefDatum(vertrag.raeumungsfrist_bis)}); ein Erhöhungsverlangen ist nicht möglich.`);
  }
  if (!istLaufenderVertrag(vertrag, ctx.stichtag)) {
    throw new Fachfehler('Der Vertrag läuft derzeit nicht (noch nicht begonnen oder nicht aktiv); ein Erhöhungsverlangen ist nicht möglich.');
  }
  // Ohne Objekt fehlten Anschrift im Brief und der angespannte Markt für die Kappungsgrenze
  if (!einheit || !immobilie) throw new Fachfehler('Einheit oder Objekt des Vertrags sind nicht lesbar.');
  if (vertrag.mietanpassung_art === 'staffel' || vertrag.mietanpassung_art === 'index') {
    throw new Fachfehler(
      vertrag.mietanpassung_art === 'index'
        ? 'Der Vertrag hat eine Indexmiete; eine Erhöhung nach § 558 BGB ist ausgeschlossen (§ 557b Abs. 2 BGB). Die Indexanpassung erfasst indexanpassung_erfassen.'
        : 'Der Vertrag hat eine Staffelmiete; eine Erhöhung nach § 558 BGB ist ausgeschlossen (§ 557a Abs. 2 BGB).',
    );
  }

  const erhoehungen = ergebnis<ErhoehungsVorgang[] | null>(
    await ctx.db.from('mieterhoehungen')
      .select('id, verlangt_am, wirksam_ab, alte_kaltmiete, alte_betriebskosten, neue_kaltmiete, neue_betriebskosten, status, zugestimmt_am, begruendungsart')
      .eq('mietvertrag_id', vertragId),
    'Frühere Mieterhöhungen lesen',
  ) ?? [];
  const vereinbart = vereinbarteErhoehung(erhoehungen);
  if (vereinbart) {
    throw new Fachfehler(
      `Eine Erhöhung ab ${briefDatum(vereinbart.wirksam_ab as string)} ist bereits vereinbart. Ein neues Verlangen erst nach deren Wirksamwerden.`,
    );
  }

  const alteKaltmiete = Number(vertrag.kaltmiete) || 0;
  const alteBetriebskosten = Number(vertrag.betriebskosten) || 0;
  const neueKaltmiete = cent(e.neue_kaltmiete as number);
  const neueBetriebskosten = e.neue_betriebskosten != null ? cent(e.neue_betriebskosten as number) : alteBetriebskosten;
  if (neueBetriebskosten < 0) throw new Fachfehler('Die Betriebskosten dürfen nicht negativ sein.');

  const zugangAm = typeof e.zugang_am === 'string' ? e.zugang_am : zugangVorgabe(ctx.heute);
  const zugangProblem = zugangFehler(zugangAm, ctx.heute);
  if (zugangProblem) throw new Fachfehler(zugangProblem);
  const wirksamAb = wirksamAbAusZugang(zugangAm);
  if (ende && ende.slice(0, 10) < wirksamAb) {
    throw new Fachfehler(`Der Vertrag endet am ${briefDatum(ende)}, vor dem Wirksamwerden der Erhöhung am ${briefDatum(wirksamAb)}.`);
  }

  const angespannt = immobilie.ist_angespannt ?? false;
  const grenze = kappungsgrenzeProzent(angespannt);
  const basis = kappungsBasis(alteKaltmiete, wirksamAb, vertrag.letzte_mieterhoehung_am, erhoehungen);
  const hoechstens = maximaleKaltmiete(basis.betrag, angespannt);
  const prozentZurBasis = basis.betrag > 0 ? ((neueKaltmiete - basis.betrag) / basis.betrag) * 100 : 0;
  const ueberKappung = prozentZurBasis > grenze + 1e-9;

  const hinweise: string[] = [];
  const kappungsHinweis = ueberKappung
    ? `Die verlangte Kaltmiete liegt über der Kappungsgrenze von ${grenze} % (höchstens ${hoechstens.toFixed(2)} € ab ` +
      `${basis.betrag.toFixed(2)} € Ausgangsmiete, § 558 Abs. 3 BGB). Insoweit wäre das Verlangen unwirksam.`
    : null;
  if (kappungsHinweis) hinweise.push(kappungsHinweis);
  if (!basis.sicher) {
    hinweise.push('Die Miete wurde in den letzten drei Jahren erhöht, ohne dass der Vorgang gespeichert ist: Die Ausgangsmiete der Kappungsgrenze ist unsicher.');
  }
  // § 558 Abs. 1 BGB: Zum Wirksamwerden muss die Miete seit 15 Monaten unverändert sein. Die App zeigt die Regel nur an.
  const letzteAenderung = [
    vertrag.start_datum,
    vertrag.letzte_mieterhoehung_am,
    ...erhoehungen.filter((v) => v.status === 'wirksam').map((v) => v.wirksam_ab),
  ].filter((d): d is string => !!d).map((d) => d.slice(0, 10)).sort().pop();
  if (letzteAenderung && volleMonate(letzteAenderung, wirksamAb) < SPERRFRIST_MONATE) {
    hinweise.push(
      `Die Miete ist zum ${briefDatum(wirksamAb)} erst seit ${volleMonate(letzteAenderung, wirksamAb)} Monaten unverändert ` +
        `(letzte Änderung ${briefDatum(letzteAenderung)}); § 558 Abs. 1 BGB verlangt ${SPERRFRIST_MONATE} Monate.`,
    );
  }
  const offeneIds = offeneVerlangenIds(erhoehungen);
  if (offeneIds.length > 0) {
    hinweise.push(`Es ${offeneIds.length === 1 ? 'ist ein Verlangen' : `sind ${offeneIds.length} Verlangen`} offen; das neue Schreiben ersetzt es und zieht es zurück.`);
  }

  const empfaenger = briefempfaenger(akte, e);
  const unterzeichner = await ladeUnterzeichner(ctx, e.unterzeichner_email);
  const mietsache = typeof e.mietsache === 'string' && e.mietsache.trim() ? e.mietsache.trim() : einheitText(einheit);
  const daten: MieterhoehungPdfData = {
    anrede: empfaenger.anrede,
    mieterName: empfaenger.name,
    mieterNachname: empfaenger.mieter[0]?.nachname ?? '',
    mieter: empfaenger.mieter,
    mieterAdresse: empfaenger.strasse,
    mieterPlzOrt: empfaenger.plzOrt,
    anschriftZeilen: empfaenger.zeilen,
    immobilieName: immobilie?.name?.trim() || objektName(immobilie),
    immobilieAdresse: immobilie ? anschrift(immobilie) : '',
    einheitBezeichnung: mietsache,
    aktuelleKaltmiete: alteKaltmiete,
    aktuelleBetriebskosten: alteBetriebskosten,
    neueKaltmiete,
    neueBetriebskosten,
    datum: briefDatum(ctx.heute),
    wirksamDatum: briefDatum(wirksamAb),
    begruendungsart: e.begruendungsart as BegruendungsArt,
    begruendungText: (e.begruendung as string) ?? '',
    unterzeichner,
  };
  const fehlt = pruefeErhoehungsdaten(daten);
  if (fehlt.length > 0) throw new Fachfehler(`Das Erhöhungsverlangen kann nicht erstellt werden: ${fehlt.join(' ')}`);

  return {
    akte,
    daten,
    wirksamAb,
    zugangAm,
    alteKaltmiete,
    alteBetriebskosten,
    neueKaltmiete,
    neueBetriebskosten,
    offeneIds,
    kappungsHinweis,
    hinweise,
    eckdaten: {
      mietvertrag_id: vertragId,
      empfaenger: empfaenger.name,
      ...anschriftAngaben(empfaenger.wahl),
      briefdatum: ctx.heute,
      zugang_am: zugangAm,
      wirksam_ab: wirksamAb,
      bisher: { kaltmiete: alteKaltmiete, betriebskosten: alteBetriebskosten },
      neu: { kaltmiete: neueKaltmiete, betriebskosten: neueBetriebskosten },
      erhoehung_kaltmiete_prozent: alteKaltmiete > 0 ? Math.round(((neueKaltmiete - alteKaltmiete) / alteKaltmiete) * 10000) / 100 : null,
      kappungsgrenze: {
        prozent: grenze,
        angespannter_markt: angespannt,
        ausgangsmiete: basis.betrag,
        hoechstens_kaltmiete: hoechstens,
        ueberschritten: ueberKappung,
      },
      unterzeichner: unterzeichner.unterschrift,
    },
  };
}

const erhoehungsverlangenVorschau: Werkzeug = {
  name: 'mieterhoehungsverlangen_vorschau',
  titel: 'Mieterhöhungsverlangen ansehen (Vorschau)',
  beschreibung:
    'Entwirft das Schreiben „Zustimmung zur Mieterhöhung nach § 558 BGB“ wie der Dialog Mieterhöhung der App und speichert ' +
    'nichts: Eckdaten (Wirksamkeitstag aus dem Zugang, Kappungsgrenze), Hinweise und den Text, wie er gedruckt wird. Dem ' +
    'Nutzer zeigen, dann mit denselben Angaben mieterhoehungsverlangen_ablegen.',
  eingabe: objekt({ ...(ERHOEHUNG_EINGABE.properties as Record<string, Schema>), vorlage_version: VORLAGE_VERSION }, ERHOEHUNG_EINGABE.required ?? []),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const entwurf = await erhoehungEntwerfen(e, ctx);
    const vorlage = await ladeSchreibvorlage(ctx, MIETERHOEHUNG_SCHLUESSEL, e.vorlage_version);
    const satz = await setzeSchreiben(ctx, mieterhoehungSetzen, entwurf.daten, vorlage.vorlage);
    return {
      ...entwurf.eckdaten,
      ...vorlage.angaben,
      hinweise: entwurf.hinweise,
      brieftext: satz.seiten,
      seiten: satz.seiten.length,
      ...(satz.bilderVollstaendig ? {} : { hinweis_briefbogen: BILDER_FEHLEN }),
    };
  },
};

const erhoehungsverlangenAblegen: Werkzeug = {
  name: 'mieterhoehungsverlangen_ablegen',
  titel: 'Mieterhöhungsverlangen erstellen und ablegen',
  beschreibung:
    'Erstellt das Erhöhungsverlangen als PDF und legt es ab wie der Dialog Mieterhöhung: Schreiben unter Dokumente ' +
    '(Schriftverkehr) und Vorgang „verlangt“; offene Verlangen werden zurückgezogen. Verschickt nichts — der Brief geht ' +
    'per Post oder Bote raus. Die Vertragsmiete bleibt; stimmt der Mieter zu, mieterhoehung_zustimmung_erfassen. Vorher ' +
    'mieterhoehungsverlangen_vorschau zeigen. Über der Kappungsgrenze nur mit trotz_kappungsgrenze, bei offenem Verlangen ' +
    'nur mit offene_verlangen_ersetzen — beides erst nach Rückfrage beim Nutzer.',
  eingabe: objekt({
    ...(ERHOEHUNG_EINGABE.properties as Record<string, Schema>),
    trotz_kappungsgrenze: { type: 'boolean', description: 'Auch über der Kappungsgrenze ablegen (nach Rückfrage)' },
    offene_verlangen_ersetzen: { type: 'boolean', description: 'Offene Verlangen zurückziehen und ersetzen (nach Rückfrage)' },
    freigegebene_vorlage_version: FREIGEGEBENE_VERSION,
  }, [...(ERHOEHUNG_EINGABE.required ?? []), 'freigegebene_vorlage_version']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const entwurf = await erhoehungEntwerfen(e, ctx);
    if (entwurf.kappungsHinweis && e.trotz_kappungsgrenze !== true) {
      throw new Fachfehler(`${entwurf.kappungsHinweis} Nur nach Rückfrage mit trotz_kappungsgrenze=true ablegen.`);
    }
    if (entwurf.offeneIds.length > 0 && e.offene_verlangen_ersetzen !== true) {
      throw new Fachfehler(
        'Für diesen Vertrag ist ein Erhöhungsverlangen offen. Stimmt der Mieter zu, mieterhoehung_zustimmung_erfassen; soll das ' +
          'neue Schreiben es ersetzen, nach Rückfrage mit offene_verlangen_ersetzen=true ablegen.',
      );
    }
    const vorlage = await ladeSchreibvorlage(ctx, MIETERHOEHUNG_SCHLUESSEL);
    pruefeFreigegebeneVersion(e.freigegebene_vorlage_version, vorlage.kennung.version);
    const satz = await setzeSchreiben(ctx, mieterhoehungSetzen, entwurf.daten, vorlage.vorlage);
    if (!satz.bilderVollstaendig) throw new Fachfehler(BILDER_FEHLEN);
    const vertragId = entwurf.akte.vertrag.id;
    const ablage = await legeSchreibenAb(ctx, {
      ordner: 'mieterhoehungen',
      vertragId,
      name: 'Mieterhoehung',
      titel: `Mieterhöhung ${titelDatum(ctx.heute)}`,
      pdf: satz.pdf,
    });

    // Ohne Vorgang kein Schreiben (RentIncreaseModal): Scheitert er, verschwinden Datei und Dokumentzeile wieder
    const { data: vorgang, error } = await ctx.db.from('mieterhoehungen')
      .insert({
        mietvertrag_id: vertragId,
        verlangt_am: ctx.heute,
        wirksam_ab: entwurf.wirksamAb,
        alte_kaltmiete: entwurf.alteKaltmiete,
        alte_betriebskosten: entwurf.alteBetriebskosten,
        neue_kaltmiete: entwurf.neueKaltmiete,
        neue_betriebskosten: entwurf.neueBetriebskosten,
        begruendungsart: entwurf.daten.begruendungsart,
        begruendung_text: entwurf.daten.begruendungText.trim(),
        dokument_pfad: ablage.pfad,
        status: 'verlangt',
        zugestimmt_am: null,
      })
      .select('id')
      .single();
    if (error || !vorgang) {
      const rest = await ablage.entfernen();
      const grund = error?.hint ? erhoehungsFehler(error, 'Erhöhungsverlangen anlegen') : schreibfehler(error ?? { message: 'kein Vorgang' }, 'Erhöhungsverlangen anlegen');
      throw rest ? new Fachfehler(`${grund.message} ${rest}`) : grund;
    }

    // Das neue Schreiben ersetzt offene Verlangen (wie im Dialog), nur solange sie noch offen sind
    let zurueckgezogen = 0;
    let rueckzugFehlgeschlagen = false;
    if (entwurf.offeneIds.length > 0) {
      const { data: weg, error: rueckzugFehler } = await ctx.db.from('mieterhoehungen')
        .update({ status: 'zurueckgezogen', aktualisiert_am: new Date().toISOString() })
        .in('id', entwurf.offeneIds)
        .eq('status', 'verlangt')
        .select('id');
      if (rueckzugFehler) console.error('[mcp] Offene Verlangen nicht zurückgezogen:', rueckzugFehler.message);
      rueckzugFehlgeschlagen = !!rueckzugFehler;
      zurueckgezogen = weg?.length ?? 0;
    }

    return {
      ok: true,
      mieterhoehung_id: vorgang.id,
      ...vorlage.angaben,
      dokument_id: ablage.dokumentId,
      wirksam_ab: entwurf.wirksamAb,
      zugang_am: entwurf.zugangAm,
      link: await linkZu(ctx, ablage.pfad),
      zurueckgezogene_verlangen: zurueckgezogen,
      hinweise: [
        ...entwurf.hinweise,
        ...(rueckzugFehlgeschlagen ? ['Das bisherige offene Verlangen steht weiter auf „verlangt“ — bitte in der App prüfen.'] : []),
        'Das Schreiben ist nicht verschickt. Geht es später zu als angenommen, vor der Zustimmung den Zugang in der App korrigieren.',
      ],
    };
  },
};

export const SCHREIBEN_WERKZEUGE: Werkzeug[] = [erhoehungsverlangenVorschau, erhoehungsverlangenAblegen];
