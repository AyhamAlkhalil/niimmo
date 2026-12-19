// Versand über Claude (06.12.2026). Kunde: „Man soll auch per Konnektor … Mails verschicken … Mahnungen verschicken … zeig
// auch dort die Vorlage … im Chat“ — ersetzt für Mahnung und Kündigungsbestätigung die frühere Linie „erzeugen und
// ablegen, nie versenden“.
//
// Je Schreiben vier Werkzeuge, im Ablauf der Dialoge der App:
//   …_vorschau          liest nur: Eckdaten, Sperren, Hinweise und der gedruckte Text
//   …_ablegen           PDF unter Dokumente; die Mahnung wird außerdem bei send-mahnung vorgemerkt (wie „Speichern“)
//   …_versand_vorschau  liest nur: genau die Mail (Betreff, Text, Empfänger, Anhang) bzw. die Postbuchung, dazu ein
//                       Freigabe-Code
//   …_versenden         nur mit diesem Code, über dieselbe Edge Function wie die App (send-mahnung,
//                       send-kuendigungsbestaetigung) — einen eigenen Versandweg gibt es nicht
// Der Code ist ein Hash über alles, was rausgeht (Empfänger, Kopie, Betreff, Text, Anhang, Tag, Postangaben): Ändert sich
// etwas, passt er nicht mehr. Was versendet wird, hat der Nutzer also vorher im Chat gesehen. Versenden braucht das Recht
// schreiben_versenden (ki_rechte); die Functions prüfen es mit dem Token des Nutzers selbst noch einmal.

import { MAHNUNG_MAIL_SCHLUESSEL, mahnungMail, mailDatenAusVormerkung } from '../../_shared/mahnungMail.ts';
import { MAHNUNG_SCHLUESSEL } from '../../_shared/mahnungVorlage.ts';
import { BESTAETIGUNG_SCHLUESSEL } from '../../_shared/kuendigungVorlage.ts';
import { fachlich, FREIGEGEBENE_VERSION, ladeSchreibvorlage, pruefeFreigegebeneVersion, VORLAGE_VERSION } from '../vorlagen.ts';
import { mahnungSetzen, type MahnungPdfData } from '../../_shared/mahnungSchreiben.ts';
import { mahnfolgeAusgeglichen } from '../../_shared/mahnfolge.ts';
import {
  angeboteneVormerkung,
  berlinerKalendertag,
  betraegeDesSchreibens,
  deutschAusIso,
  fristloseKuendigungFelder,
  fristVorgaben,
  istAblehnung,
  mailversandErlaubt,
  MAX_EMPFAENGER,
  postversandFehler,
  sendungsnummerFehler,
  STUFE3_SCHRIFTFORM_HINWEIS,
  tagPlus,
  unklarerVersand,
  vorgabeVersandart,
  vorgemerkteKuendigungFehler,
  zugangBeiPost,
  type KuendigungsFelder,
  type MahnungVormerkung,
  type UnklarerVersand,
  type Versandart,
} from '../../_shared/mahnungVersand.ts';
import {
  BASISZINSSATZ_PERIODEN_FALLBACK,
  berechneAlleVerzugszinsen,
  mitAelterenPerioden,
  verzugspostenAusRueckstand,
  verzugszinsAufschlag,
} from '../../_shared/verzugszinsen.ts';
import {
  berechneMietkontostand,
  getVertragsende,
  kuendigungsSperrgrund,
  monatText,
  pruefeKuendigungsrueckstand,
  rueckstandInMonatsmieten,
  type KontoForderung,
  type KontoZahlung,
} from '../../_shared/mietkonto.ts';
import {
  anredeAusDatenbank,
  briefanrede,
  mailadressenDerMieter,
  vorausgewaehlteEmpfaenger,
  type Anrede,
} from '../../_shared/kuendigungsbestaetigung.ts';
import { anredeDerMail, BESTAETIGUNG_MAIL_SCHLUESSEL, bestaetigungsMail, lageDerMietsache } from '../../_shared/kuendigungsbestaetigungMail.ts';
import { kuendigungsbestaetigungSetzen, type KuendigungsbestaetigungPdfData } from '../../_shared/kuendigungSchreiben.ts';
import {
  abweichendeFristMoeglich,
  abweichungTraegt,
  fristArtDerMieterkuendigung,
  istIsoTag,
  mietartFuerFrist,
  pruefeVertragsende,
  type FristAbweichung,
  type MieterKuendigungsart,
} from '../../_shared/kuendigungsfristen.ts';
import { anschrift, einheitText, objektName } from '../daten.ts';
import { anschriftAngaben, ladeKorrespondenzanschriften, waehleAnschrift } from '../anschriften.ts';
import { neueAnschriftBekannt } from '../../_shared/korrespondenzanschrift.ts';
import { ANZAHL, BETRAG, DATUM_FELD, ID, objekt, TEXT, type Schema } from '../eingabe.ts';
import { alleZeilen, cent, ergebnis, Fachfehler, genauEine, type Kontext, NUR_ADMIN, pruefeKiRecht, type Werkzeug } from '../werkzeug.ts';
import {
  BILDER_FEHLEN,
  briefDatum,
  briefempfaenger,
  EMPFAENGER_FELDER,
  ladeUnterzeichner,
  ladeVertragsakte,
  legeSchreibenAb,
  linkZu,
  setzeSchreiben,
  titelDatum,
  type Vertragsakte,
} from './schreiben.ts';

// ---------- Gemeinsam ----------

/** Wie MAILADRESSE in send-mahnung: eine Adresse ohne Leerraum, Komma, Semikolon, Klammern oder Anführungszeichen */
const MAILADRESSE = /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]+$/;
const MAX_KOPIEN = 5;

/**
 * Freigabe-Code: die ersten 8 Hex-Zeichen des SHA-256 über alles, was rausgeht. Kein Geheimnis — er beweist nur, dass
 * der Versand genau dem entspricht, was die Versand-Vorschau gezeigt hat.
 */
export async function freigabeCode(inhalt: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(inhalt));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function pruefeFreigabe(eingabe: unknown, erwartet: string): void {
  const code = typeof eingabe === 'string' ? eingabe.trim().toUpperCase() : '';
  if (code !== erwartet) {
    throw new Fachfehler(
      'Der Freigabe-Code passt nicht zum aktuellen Stand (Empfänger, Text, Schreiben oder Tag haben sich geändert, oder es ' +
        'wurde keine Versand-Vorschau gezeigt). Es wurde nichts versendet. Bitte die Versand-Vorschau erneut abrufen, dem ' +
        'Nutzer zeigen und erst nach seiner ausdrücklichen Freigabe mit dem neuen Code versenden.',
    );
  }
}

/** Empfänger aus der Eingabe (klein geschrieben, ohne Doppelte) — nur Adressen, die an einem Mieter des Vertrags stehen */
export function waehleEmpfaenger(eingabe: unknown, hinterlegt: string[], vorgabe: string[]): string[] {
  const roh = Array.isArray(eingabe) ? eingabe : vorgabe;
  const adressen = [...new Set(roh.map((a) => String(a ?? '').trim().toLowerCase()).filter(Boolean))];
  if (adressen.length === 0) {
    throw new Fachfehler(
      hinterlegt.length === 0
        ? 'An keinem Mieter dieses Vertrags ist eine Mailadresse hinterlegt. Versand nur per Post, oder zuerst die Adresse in den Mieterdaten eintragen.'
        : `Bitte mindestens einen Empfänger wählen. Hinterlegt sind: ${hinterlegt.join(', ')}.`,
    );
  }
  if (adressen.length > MAX_EMPFAENGER) throw new Fachfehler(`Höchstens ${MAX_EMPFAENGER} Empfänger.`);
  const fremd = adressen.filter((a) => !hinterlegt.includes(a));
  if (fremd.length > 0) {
    throw new Fachfehler(
      `${fremd.join(', ')} ist an diesem Mietvertrag nicht hinterlegt. Versendet wird nur an Adressen der Mieter ` +
        `(hinterlegt: ${hinterlegt.join(', ') || 'keine'}); eine neue Adresse zuerst in den Mieterdaten eintragen.`,
    );
  }
  return adressen;
}

function waehleKopie(eingabe: unknown): string[] {
  const kopie = Array.isArray(eingabe) ? [...new Set(eingabe.map((a) => String(a ?? '').trim()).filter(Boolean))] : [];
  if (kopie.length > MAX_KOPIEN || kopie.some((a) => !MAILADRESSE.test(a))) {
    throw new Fachfehler(`Die Kopie-Adressen sind ungültig. Erlaubt sind höchstens ${MAX_KOPIEN} vollständige Mailadressen.`);
  }
  return kopie;
}

/** Alle Adressen der Vertragsmieter, zerlegt wie in den Dialogen (mailadressenDerMieter) */
function adressenDerAkte(akte: Vertragsakte): { hinterlegt: string[]; vorgabe: string[] } {
  const mieter = akte.mieter.map((m) => ({ hauptmail: m?.hauptmail ?? null, weitere_mails: m?.weitere_mails ?? null }));
  return { hinterlegt: mailadressenDerMieter(mieter), vorgabe: vorausgewaehlteEmpfaenger(mieter) };
}

/** „Max Muster & Erika Muster“ — wie recipientName im Mahndialog */
function namenDerMieter(akte: Vertragsakte): string {
  return akte.mieter
    .map((m) => `${m?.vorname ?? ''} ${m?.nachname ?? ''}`.trim() || (m?.firmenname ?? '').trim())
    .filter(Boolean)
    .join(' & ') || 'Mieter';
}

interface FunctionAntwort {
  [schluessel: string]: unknown;
}

/**
 * Ruft eine Versand-Function der App mit dem Token des Nutzers. Ihre Meldungen sind fachlich und fest formuliert
 * („Es wurde nichts versendet …“) und gehen unverändert an den Nutzer. Ohne Antwort ist der Ausgang unklar.
 */
export async function rufeFunction(
  ctx: Kontext,
  name: string,
  body: Record<string, unknown>,
  unklar: string,
): Promise<{ daten: FunctionAntwort } | { fehler: string; ablehnung: boolean }> {
  if (!ctx.db.functions?.invoke) throw new Fachfehler('Versand ist in dieser Umgebung nicht möglich.');
  let antwort: { data: FunctionAntwort | null; error: unknown };
  try {
    antwort = await ctx.db.functions.invoke(name, { body });
  } catch (e) {
    console.error(`[mcp] ${name} nicht erreichbar:`, e instanceof Error ? e.message : String(e));
    return { fehler: unklar, ablehnung: false };
  }
  const { data, error } = antwort;
  if (error) {
    let meldung: string | null = null;
    const kontext = (error as { context?: { json?: () => Promise<unknown> } }).context;
    if (kontext && typeof kontext.json === 'function') {
      try {
        const koerper = await kontext.json() as { error?: unknown } | null;
        if (koerper?.error) meldung = String(koerper.error);
      } catch {
        // kein JSON — dann gilt die Meldung für den unklaren Ausgang
      }
    }
    const ablehnung = istAblehnung(error);
    console.error(`[mcp] ${name} abgelehnt:`, (error as { context?: { status?: unknown } }).context?.status ?? 'ohne Status');
    return { fehler: meldung ?? (ablehnung ? 'Die Anfrage wurde abgelehnt. Es wurde nichts versendet.' : unklar), ablehnung };
  }
  if (data && typeof data.error === 'string') return { fehler: data.error, ablehnung: true };
  return { daten: data ?? {} };
}

// ---------- Mahnung (MahnungErstellungModal) ----------

interface MahnKonto {
  forderungen: KontoForderung[];
  zahlungen: KontoZahlung[];
  letzteMahnungAm: string | null;
  unklar: ReturnType<typeof unklarerVersand>;
}

/** Wie ladeMahnungKonto im Dialog: alle Forderungen und Zahlungen, letzte gebuchte Mahnung, dazu ein unklarer Versand */
async function ladeMahnKonto(ctx: Kontext, akte: Vertragsakte): Promise<MahnKonto> {
  const id = akte.vertrag.id;
  const [forderungen, zahlungen, versand, haengend] = await Promise.all([
    alleZeilen<KontoForderung>((von, bis) => ctx.db.from('mietforderungen')
      .select('sollmonat, sollbetrag, faelligkeitsdatum, typ, ruecklastschrift_am')
      .eq('mietvertrag_id', id)
      .order('sollmonat', { ascending: true })
      .order('id', { ascending: true })
      .range(von, bis), 'Forderungen'),
    alleZeilen<KontoZahlung>((von, bis) => ctx.db.from('zahlungen')
      .select('betrag, buchungsdatum, kategorie, zugeordneter_monat')
      .eq('mietvertrag_id', id)
      .order('id', { ascending: true })
      .range(von, bis), 'Zahlungen'),
    ctx.db.from('mahnung_versand').select('versendet_am').eq('mietvertrag_id', id).eq('status', 'versendet')
      .order('versendet_am', { ascending: false }).limit(1),
    ctx.db.from('mahnung_versand').select('id, stufe, dokument_pfad, versandart, erstellt_am, aktualisiert_am')
      .eq('mietvertrag_id', id).eq('status', 'wird_versendet').order('aktualisiert_am', { ascending: false }).limit(5),
  ]);
  const letzter = ergebnis<Array<{ versendet_am: string | null }> | null>(versand, 'Lesen: Mahnungsversand') ?? [];
  const offen = ergebnis<UnklarerVersand[] | null>(haengend, 'Lesen: Mahnungsversand') ?? [];
  const tage = [
    akte.vertrag.letzte_mahnung_am ? berlinerKalendertag(new Date(akte.vertrag.letzte_mahnung_am)) : null,
    letzter[0]?.versendet_am?.slice(0, 10) ?? null,
  ].filter((t): t is string => !!t).sort();
  return { forderungen, zahlungen, letzteMahnungAm: tage[tage.length - 1] ?? null, unklar: unklarerVersand(offen) };
}

const UNKLAR_TEXT =
  'Für diesen Vertrag ist ein Mahnungsversand unklar (begonnen, aber nicht abgeschlossen — die Mail ist vielleicht ' +
  'zugestellt). Bitte zuerst im Mahnungsdialog der App klären; solange entsteht und geht keine weitere Mahnung raus.';

/** Basiszinssätze aus marktdaten, wie useBasiszinsPerioden — ohne Daten die eingebaute Liste */
async function ladeBasiszinsPerioden(ctx: Kontext): Promise<Array<{ ab: string; satz: number }>> {
  const { data, error } = await ctx.db.from('marktdaten').select('stichtag, wert').eq('typ', 'basiszinssatz').order('stichtag', { ascending: false });
  if (error || !data || data.length === 0) {
    if (error) console.error('[mcp] Basiszins nicht lesbar, eingebaute Liste:', error.message);
    return BASISZINSSATZ_PERIODEN_FALLBACK;
  }
  return mitAelterenPerioden((data as Array<{ stichtag: string; wert: number }>).map((z) => ({ ab: z.stichtag, satz: Number(z.wert) })));
}

const MAHNUNG_EINGABE = objekt({
  mietvertrag_id: ID('ID des Mietvertrags'),
  versandweg: {
    type: 'string',
    enum: ['email', 'post'],
    description: 'Wie das Schreiben rausgehen soll — bestimmt nur die Vorgabe der Fristen (per Post 3 Tage länger). Ohne Angabe: E-Mail, wenn eine Adresse hinterlegt ist und nicht Stufe 3.',
  },
  rueckstand: BETRAG('Gemahnter Rückstand in Euro; ohne Angabe der fällige Rückstand laut Mietkonto (die offenen Posten stehen nur bei diesem Betrag im Schreiben)'),
  mahnkosten_pro_schreiben: BETRAG('Mahnkosten je Schreiben (Vorgabe 11,00 €)'),
  anzahl_schreiben: { type: 'integer', minimum: 0, maximum: 10, description: 'Anzahl der berechneten Schreiben dieser Mahnfolge (Vorgabe: die neue Stufe)' },
  verzugszinsen_berechnen: { type: 'boolean', description: 'Verzugszinsen nach § 288 BGB berechnen (Vorgabe ja, wie der Dialog); false = ohne Zinsen' },
  zahlungsfrist_tage: ANZAHL('Zahlungsfrist in Tagen ab heute (Vorgabe 7, per Post 10)', 60),
  raeumungsfrist_tage: ANZAHL('Nur Stufe 3: Räumungsfrist in Tagen (Vorgabe 14, per Post 17)', 365),
  uebergabe_datum: DATUM_FELD('Nur Stufe 3: vorgeschlagener Übergabetermin'),
  freitext: TEXT('Ersetzt den Standardtext des Schreibens vollständig (Absätze durch Leerzeilen getrennt)', 8000),
  folge_fortsetzen: { type: 'boolean', description: 'Die bisherige Mahnfolge ist ausgeglichen: trotzdem mit der nächsten Stufe fortsetzen (nur nach Rückfrage; sonst erst mahnstufe_zuruecksetzen)' },
  mietsache: TEXT('Bezeichnung der Mietsache im Schreiben; ohne Angabe aus der Einheit (Art, Lage, Zimmer, Fläche)', 200),
  ...EMPFAENGER_FELDER,
}, ['mietvertrag_id']);

interface MahnungEntwurf {
  akte: Vertragsakte;
  stufe: number;
  daten: MahnungPdfData;
  fristIso: string;
  kuendigung: KuendigungsFelder | null;
  sperren: string[];
  hinweise: string[];
  eckdaten: Record<string, unknown>;
}

const STUFEN_TITEL: Record<number, string> = { 1: '1. Zahlungserinnerung', 2: '2. Mahnung', 3: '3. Mahnung / Letzte Zahlungsaufforderung' };

async function mahnungEntwerfen(e: Record<string, unknown>, ctx: Kontext): Promise<MahnungEntwurf> {
  const akte = await ladeVertragsakte(ctx, e.mietvertrag_id as string);
  const { vertrag, einheit, immobilie } = akte;
  const gespeicherteStufe = Number(vertrag.mahnstufe) || 0;
  if (gespeicherteStufe >= 3) {
    throw new Fachfehler('Der Vertrag steht bereits auf Mahnstufe 3 (fristlose Kündigung). Eine weitere Mahnung gibt es nicht.');
  }
  const stufe = gespeicherteStufe + 1;
  const konto = await ladeMahnKonto(ctx, akte);
  const sperren: string[] = [];
  const hinweise: string[] = [];
  if (konto.unklar) sperren.push(UNKLAR_TEXT);

  // Rückstand wie MietvertragDetailsModal (mahnRueckstand): fällig laut Mietkonto, nie negativ
  const kontoRueckstand = cent(Math.max(0, berechneMietkontostand(vertrag, konto.forderungen, konto.zahlungen, ctx.stichtag).rueckstand));
  const rueckstand = typeof e.rueckstand === 'number' ? cent(e.rueckstand) : kontoRueckstand;
  if (!(rueckstand > 0)) sperren.push('Es ist kein fälliger Rückstand offen — es gibt nichts zu mahnen.');
  if (typeof e.rueckstand === 'number' && Math.abs(rueckstand - kontoRueckstand) >= 0.005) {
    hinweise.push(`Der gemahnte Betrag (${rueckstand.toFixed(2)} €) weicht vom fälligen Rückstand laut Mietkonto (${kontoRueckstand.toFixed(2)} €) ab; die offenen Posten stehen dann nicht im Schreiben.`);
  }

  // Offene Posten und Stufe-3-Prüfung genau wie Dialog und send-mahnung (pruefeKuendigungsrueckstand)
  const pruefung = pruefeKuendigungsrueckstand(vertrag, konto.forderungen, konto.zahlungen, ctx.stichtag, rueckstand);
  const monatsmiete = (Number(vertrag.kaltmiete) || 0) + (Number(vertrag.betriebskosten) || 0);
  const anzahlMonatsmieten = rueckstandInMonatsmieten(pruefung.mietrueckstand, monatsmiete) ?? 0;
  const posten = Math.abs(rueckstand - pruefung.rueckstand) < 0.005 ? pruefung.posten : [];
  const postenZeilen = posten.map((p) => ({
    monat: p.monat ? `${monatText(p.monat)}${p.art === 'Miete' ? '' : ` – ${p.art}`}` : 'Sonstige Forderungen',
    betrag: p.betrag,
  }));
  if (stufe >= 3) {
    if (!pruefung.erreicht) sperren.push(kuendigungsSperrgrund(pruefung) ?? 'Der Rückstand trägt keine fristlose Kündigung (§ 543 Abs. 2 Satz 1 Nr. 3 BGB).');
    if (vertrag.status === 'beendet') sperren.push('Der Vertrag ist beendet — eine fristlose Kündigung ist nicht mehr möglich.');
  }

  // Ausgeglichene Mahnfolge (Abnahmeprüfung 30.11.2026, 1.7): neue Folge oder ausdrücklich fortsetzen
  if (gespeicherteStufe > 0) {
    const folge = mahnfolgeAusgeglichen({
      vertrag,
      forderungen: konto.forderungen,
      zahlungen: konto.zahlungen,
      letzteMahnungAm: konto.letzteMahnungAm,
      stichtag: ctx.stichtag,
    });
    if (folge.ausgeglichen && e.folge_fortsetzen !== true) {
      sperren.push(
        `Die bisherige Mahnfolge (Stufe ${gespeicherteStufe}) ist ausgeglichen${folge.ausgeglichenAm ? ` (seit ${briefDatum(folge.ausgeglichenAm)})` : ''}. ` +
          'Für den neuen Rückstand beginnt eine neue Folge: erst mahnstufe_zuruecksetzen, dann eine erste Mahnung. Nur nach ' +
          'Rückfrage beim Nutzer mit folge_fortsetzen=true die nächste Stufe schreiben.',
      );
    }
  }

  const { hinterlegt } = adressenDerAkte(akte);
  const versandweg: Versandart = e.versandweg === 'email' || e.versandweg === 'post' ? e.versandweg : vorgabeVersandart(hinterlegt, stufe);
  if (versandweg === 'email' && !mailversandErlaubt(stufe)) sperren.push(STUFE3_SCHRIFTFORM_HINWEIS);
  if (versandweg === 'email' && hinterlegt.length === 0) {
    hinweise.push('An keinem Mieter ist eine Mailadresse hinterlegt — das Schreiben kann nur per Post raus (Fristen dann mit versandweg=post).');
  }
  const vorgaben = fristVorgaben(versandweg);
  const zahlungsfristTage = typeof e.zahlungsfrist_tage === 'number' ? e.zahlungsfrist_tage : Number(vorgaben.zahlungsfristTage);
  const raeumungsfristTage = typeof e.raeumungsfrist_tage === 'number' ? e.raeumungsfrist_tage : Number(vorgaben.raeumungsfristTage);
  const fristIso = tagPlus(ctx.heute, zahlungsfristTage);
  // Dasselbe Räumungsende, das der Vertrag beim Versand bekommt — mit dem bestehenden Vertragsende (wie der Dialog)
  const raeumung = fristloseKuendigungFelder(raeumungsfristTage, ctx.stichtag, getVertragsende(vertrag));
  const kuendigung = stufe >= 3 ? raeumung : null;

  // Verzugszinsen wie im Dialog beim Öffnen: jüngste fällige Monate, Verzug ab dem Tag nach dem 3. Werktag
  let zinsen: { details: Array<{ monat: string; betrag: number }>; gesamt: number } = { details: [], gesamt: 0 };
  if (e.verzugszinsen_berechnen !== false && rueckstand > 0) {
    const perioden = await ladeBasiszinsPerioden(ctx);
    const berechnet = berechneAlleVerzugszinsen(
      verzugspostenAusRueckstand(rueckstand, monatsmiete, ctx.stichtag),
      ctx.stichtag,
      perioden,
      verzugszinsAufschlag(einheit?.einheitentyp),
    );
    zinsen = {
      details: berechnet.details.map((d) => ({ monat: `${d.monat} (${d.tage} Tage, ${d.verzugszinssatz.toFixed(2)}%)`, betrag: d.zinsbetrag })),
      gesamt: berechnet.gesamt,
    };
  }

  const proSchreiben = typeof e.mahnkosten_pro_schreiben === 'number' ? cent(e.mahnkosten_pro_schreiben) : 11;
  if (proSchreiben < 0) throw new Fachfehler('Mahnkosten können nicht negativ sein.');
  const anzahlSchreiben = typeof e.anzahl_schreiben === 'number' ? e.anzahl_schreiben : stufe;
  const mahnkostenGesamt = cent(proSchreiben * anzahlSchreiben);

  const empfaenger = briefempfaenger(akte, e);
  const unterzeichner = await ladeUnterzeichner(ctx, e.unterzeichner_email);
  const mietsache = typeof e.mietsache === 'string' && e.mietsache.trim() ? e.mietsache.trim() : einheitText(einheit);
  const freitext = typeof e.freitext === 'string' && e.freitext.trim() ? e.freitext : undefined;
  const daten: MahnungPdfData = {
    anrede: empfaenger.anrede,
    mieterName: empfaenger.name,
    mieterNachname: empfaenger.mieter[0]?.nachname ?? '',
    mieter: empfaenger.mieter,
    mieterAdresse: empfaenger.strasse,
    mieterPlzOrt: empfaenger.plzOrt,
    anschriftZeilen: empfaenger.zeilen,
    einheitBezeichnung: mietsache,
    immobilieAdresse: immobilie ? anschrift(immobilie) : '',
    vertragStart: vertrag.start_datum ? briefDatum(vertrag.start_datum) : 'N/A',
    vertragsart: vertrag.vertragsart,
    einheitentyp: einheit?.einheitentyp ?? null,
    mahnstufe: stufe,
    datum: briefDatum(ctx.heute),
    offeneForderungen: postenZeilen,
    gesamtRueckstand: rueckstand,
    anzahlMonatsmieten,
    mietrueckstand: pruefung.mietrueckstand,
    kuendigungsgrund: pruefung.variante ?? undefined,
    kuendigungsgrundAm: pruefung.entstandenAm ? deutschAusIso(pruefung.entstandenAm) : undefined,
    verzugszinsenDetails: zinsen.details,
    verzugszinsenGesamt: zinsen.gesamt,
    mahnkostenProSchreiben: proSchreiben,
    anzahlMahnschreiben: anzahlSchreiben,
    mahnkostenGesamt,
    zahlungsfristDatum: deutschAusIso(fristIso),
    zahlungsfristTage,
    raeumungsfristDatum: deutschAusIso(raeumung.ende_datum),
    uebergabeDatum: typeof e.uebergabe_datum === 'string' ? briefDatum(e.uebergabe_datum) : undefined,
    freitext,
    unterzeichner,
  };

  const gesamt = cent(rueckstand + mahnkostenGesamt + zinsen.gesamt);
  return {
    akte,
    stufe,
    daten,
    fristIso,
    kuendigung,
    sperren,
    hinweise,
    eckdaten: {
      mietvertrag_id: vertrag.id,
      mieter: empfaenger.name,
      objekt: immobilie?.name?.trim() || objektName(immobilie),
      mahnstufe_bisher: gespeicherteStufe,
      mahnstufe_neu: stufe,
      art: STUFEN_TITEL[stufe],
      rueckstand,
      rueckstand_laut_mietkonto: kontoRueckstand,
      offene_posten: postenZeilen,
      monatsmieten_im_rueckstand: anzahlMonatsmieten,
      verzugszinsen: zinsen.gesamt,
      verzugszinsen_details: zinsen.details,
      mahnkosten: { je_schreiben: proSchreiben, schreiben: anzahlSchreiben, gesamt: mahnkostenGesamt },
      gesamtbetrag: gesamt,
      zahlungsfrist: briefDatum(fristIso),
      ...(stufe >= 3 && kuendigung
        ? {
            fristlose_kuendigung: {
              grund: pruefung.variante ? `§ 543 Abs. 2 Satz 1 Nr. 3 Buchst. ${pruefung.variante} BGB` : null,
              raeumungsfrist_bis: briefDatum(kuendigung.ende_datum),
              hinweis: STUFE3_SCHRIFTFORM_HINWEIS,
            },
          }
        : {}),
      versandweg,
      mailadressen: hinterlegt,
      ...anschriftAngaben(empfaenger.wahl),
      unterzeichner: unterzeichner.unterschrift,
    },
  };
}

const mahnungVorschau: Werkzeug = {
  name: 'mahnung_vorschau',
  titel: 'Mahnung ansehen (Vorschau)',
  beschreibung:
    'Entwirft die nächste Mahnung eines Vertrags wie der Mahnungsdialog der App und speichert nichts: Stufe (1 Zahlungs' +
    'erinnerung, 2 Mahnung, 3 Mahnung mit fristloser Kündigung), Rückstand mit offenen Posten, Verzugszinsen, Mahnkosten, ' +
    'Frist, Sperren und den Text, wie er gedruckt wird. Dem Nutzer zeigen; ist nichts gesperrt, mit denselben Angaben ' +
    'mahnung_ablegen.',
  eingabe: objekt({ ...(MAHNUNG_EINGABE.properties as Record<string, Schema>), vorlage_version: VORLAGE_VERSION }, MAHNUNG_EINGABE.required ?? []),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const entwurf = await mahnungEntwerfen(e, ctx);
    const vorlage = await ladeSchreibvorlage(ctx, MAHNUNG_SCHLUESSEL, e.vorlage_version);
    const satz = await setzeSchreiben(ctx, mahnungSetzen, entwurf.daten, vorlage.vorlage);
    return {
      ...entwurf.eckdaten,
      ...vorlage.angaben,
      gesperrt: entwurf.sperren.length > 0,
      sperren: entwurf.sperren,
      hinweise: entwurf.hinweise,
      brieftext: satz.seiten,
      seiten: satz.seiten.length,
      ...(satz.bilderVollstaendig ? {} : { hinweis_briefbogen: BILDER_FEHLEN }),
    };
  },
};

const mahnungAblegen: Werkzeug = {
  name: 'mahnung_ablegen',
  titel: 'Mahnung erstellen und ablegen',
  beschreibung:
    'Erstellt die Mahnung als PDF, legt sie unter Dokumente ab (Schriftverkehr) und merkt sie bei send-mahnung zum ' +
    'Versand vor — wie „Speichern“ im Mahnungsdialog. Versendet nichts und ändert die Mahnstufe nicht; danach ' +
    'mahnung_versand_vorschau. Vorher mahnung_vorschau zeigen; dieselben Angaben verwenden, dazu die gezeigte Version der ' +
    'Schreibvorlage.',
  eingabe: objekt(
    { ...(MAHNUNG_EINGABE.properties as Record<string, Schema>), freigegebene_vorlage_version: FREIGEGEBENE_VERSION },
    [...(MAHNUNG_EINGABE.required ?? []), 'freigegebene_vorlage_version'],
  ),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const entwurf = await mahnungEntwerfen(e, ctx);
    if (entwurf.sperren.length > 0) throw new Fachfehler(entwurf.sperren.join(' '));
    const vorlage = await ladeSchreibvorlage(ctx, MAHNUNG_SCHLUESSEL);
    pruefeFreigegebeneVersion(e.freigegebene_vorlage_version, vorlage.kennung.version);
    const satz = await setzeSchreiben(ctx, mahnungSetzen, entwurf.daten, vorlage.vorlage);
    if (!satz.bilderVollstaendig) throw new Fachfehler(BILDER_FEHLEN);
    const vertragId = entwurf.akte.vertrag.id;
    const ablage = await legeSchreibenAb(ctx, {
      ordner: 'mahnungen',
      vertragId,
      name: `Mahnung_Stufe${entwurf.stufe}`,
      titel: `${STUFEN_TITEL[entwurf.stufe]} ${titelDatum(ctx.heute)}`,
      pdf: satz.pdf,
    });

    // Vormerken wie handleSaveAndUpload: send-mahnung prüft Stufe, Frist und Kündigung und hält sie fest. Ohne eindeutige
    // Ablehnung einmal wiederholen (mit denselben Werten meldet send-mahnung Erfolg); scheitert es, verschwindet das Schreiben.
    const body = {
      versandart: 'vormerken',
      mietvertragId: vertragId,
      mahnstufe: entwurf.stufe,
      pdfPath: ablage.pfad,
      fristDatum: entwurf.fristIso,
      kuendigung: entwurf.kuendigung ?? undefined,
      betraege: betraegeDesSchreibens(entwurf.daten),
    };
    const unklar = 'Das Schreiben konnte nicht zum Versand vorgemerkt werden.';
    let vorgemerkt = await rufeFunction(ctx, 'send-mahnung', body, unklar);
    if ('fehler' in vorgemerkt && !vorgemerkt.ablehnung) vorgemerkt = await rufeFunction(ctx, 'send-mahnung', body, unklar);
    if ('fehler' in vorgemerkt) {
      const rest = await ablage.entfernen();
      throw new Fachfehler(`${vorgemerkt.fehler}${rest ? ` ${rest}` : ' Das Schreiben wurde wieder entfernt.'}`);
    }

    return {
      ok: true,
      dokument_id: ablage.dokumentId,
      dokument_pfad: ablage.pfad,
      ...vorlage.angaben,
      mahnstufe: entwurf.stufe,
      gesamtbetrag: entwurf.eckdaten.gesamtbetrag,
      zahlungsfrist: briefDatum(entwurf.fristIso),
      link: await linkZu(ctx, ablage.pfad),
      hinweise: [
        ...entwurf.hinweise,
        mailversandErlaubt(entwurf.stufe)
          ? 'Gespeichert und vorgemerkt, noch nicht versendet. Weiter mit mahnung_versand_vorschau (E-Mail oder Post).'
          : `Gespeichert und vorgemerkt, noch nicht versendet. ${STUFE3_SCHRIFTFORM_HINWEIS} Nach dem Einwurf mahnung_versand_vorschau mit versandart=post.`,
      ],
    };
  },
};

const MAHNUNG_VERSAND_EINGABE = objekt({
  mietvertrag_id: ID('ID des Mietvertrags'),
  dokument_pfad: TEXT('Pfad des abgelegten Schreibens (aus mahnung_ablegen); ohne Angabe das jüngste vorgemerkte, noch gültige Schreiben', 300),
  versandart: {
    type: 'string',
    enum: ['email', 'post'],
    description: 'email = Mail an die Mieter mit dem Schreiben als PDF (nicht bei Stufe 3); post = buchen, dass der Brief zur Post gegeben wurde',
  },
  empfaenger: {
    type: 'array',
    items: { type: 'string', maxLength: 200 },
    maxItems: MAX_EMPFAENGER,
    description: 'Nur E-Mail: Adressen aus den Mieterdaten des Vertrags; ohne Angabe die Hauptadressen',
  },
  kopie: {
    type: 'array',
    items: { type: 'string', maxLength: 200 },
    maxItems: MAX_KOPIEN,
    description: 'Nur E-Mail: Kopie (CC), etwa ans eigene Postfach',
  },
  versendet_am: DATUM_FELD('Nur Post: Tag, an dem der Brief zur Post gegeben wurde (nicht in der Zukunft)'),
  sendungsnummer: TEXT('Nur Post, optional: Sendungsnummer eines Einschreibens', 64),
}, ['mietvertrag_id', 'versandart']);

interface MahnungVersandEntwurf {
  vormerkung: MahnungVormerkung;
  body: Record<string, unknown>;
  anzeige: Record<string, unknown>;
  code: string;
}

async function mahnungVersandEntwerfen(e: Record<string, unknown>, ctx: Kontext): Promise<MahnungVersandEntwurf> {
  const akte = await ladeVertragsakte(ctx, e.mietvertrag_id as string);
  const { vertrag, immobilie } = akte;
  const gespeicherteStufe = Number(vertrag.mahnstufe) || 0;
  if (gespeicherteStufe >= 3) throw new Fachfehler('Der Vertrag steht bereits auf Mahnstufe 3. Es wird nichts mehr versendet.');
  const stufe = gespeicherteStufe + 1;
  const konto = await ladeMahnKonto(ctx, akte);
  if (konto.unklar) throw new Fachfehler(UNKLAR_TEXT);

  // Vorgemerkte Schreiben, die noch unter Dokumente liegen (wie das Angebot im Dialog)
  const liste = ergebnis<MahnungVormerkung[] | null>(
    await ctx.db.from('mahnung_versand')
      .select('id, stufe, dokument_pfad, zahlungsfrist, kuendigung, betraege, erstellt_am')
      .eq('mietvertrag_id', vertrag.id)
      .eq('status', 'vorgemerkt')
      .order('erstellt_am', { ascending: false })
      .limit(20),
    'Lesen: vorgemerkte Mahnungen',
  ) ?? [];
  const dokumente = liste.length === 0 ? [] : ergebnis<Array<{ pfad: string }> | null>(
    await ctx.db.from('dokumente').select('pfad').eq('mietvertrag_id', vertrag.id).eq('geloescht', false).in('pfad', liste.map((v) => v.dokument_pfad)),
    'Lesen: Dokumente',
  ) ?? [];
  const vorhanden = new Set(dokumente.map((d) => d.pfad));
  const kontoRueckstand = cent(Math.max(0, berechneMietkontostand(vertrag, konto.forderungen, konto.zahlungen, ctx.stichtag).rueckstand));

  let v: MahnungVormerkung | null;
  if (typeof e.dokument_pfad === 'string' && e.dokument_pfad.trim()) {
    const pfad = e.dokument_pfad.trim();
    v = liste.find((z) => z.dokument_pfad === pfad) ?? null;
    if (!v || !vorhanden.has(pfad)) {
      throw new Fachfehler('Zu diesem Pfad gibt es kein gespeichertes, noch nicht versendetes Schreiben des Vertrags. Bitte mahnung_ablegen.');
    }
    if (Number(v.stufe) !== stufe) {
      throw new Fachfehler(`Das Schreiben gehört zu Mahnstufe ${v.stufe}, der Vertrag steht inzwischen auf Stufe ${gespeicherteStufe}. Bitte ein neues Schreiben ablegen.`);
    }
    if (!v.zahlungsfrist || v.zahlungsfrist.slice(0, 10) < ctx.heute) {
      throw new Fachfehler('Die Zahlungsfrist im Schreiben ist schon vorbei. Bitte ein neues Schreiben ablegen (mahnung_ablegen).');
    }
  } else {
    v = angeboteneVormerkung(liste, stufe, ctx.heute, vorhanden, kontoRueckstand);
    if (!v) {
      throw new Fachfehler(
        `Es liegt kein gültiges, noch nicht versendetes Schreiben der Stufe ${stufe} mit dem heutigen Rückstand vor. ` +
          'Bitte zuerst mahnung_vorschau und mahnung_ablegen (oder dokument_pfad angeben).',
      );
    }
  }
  const betraege = v.betraege as { gesamtRueckstand?: number } | null;
  const fristIso = v.zahlungsfrist.slice(0, 10);
  const schreibtag = berlinerKalendertag(new Date(v.erstellt_am));
  const hinweise: string[] = [];
  if (typeof betraege?.gesamtRueckstand === 'number' && Math.abs(betraege.gesamtRueckstand - kontoRueckstand) >= 0.005) {
    hinweise.push(`Das Schreiben nennt ${betraege.gesamtRueckstand.toFixed(2)} € Rückstand, laut Mietkonto sind heute ${kontoRueckstand.toFixed(2)} € fällig. Hat der Mieter inzwischen gezahlt, besser ein neues Schreiben ablegen.`);
  }
  const kern = {
    mietvertrag_id: vertrag.id,
    dokument_pfad: v.dokument_pfad,
    mahnstufe: stufe,
    zahlungsfrist: briefDatum(fristIso),
    gesamtrueckstand_im_schreiben: betraege?.gesamtRueckstand ?? null,
    link: await linkZu(ctx, v.dokument_pfad),
  };

  if (e.versandart === 'email') {
    if (!mailversandErlaubt(stufe)) throw new Fachfehler(`${STUFE3_SCHRIFTFORM_HINWEIS} Nach dem Einwurf versandart=post buchen.`);
    const { hinterlegt, vorgabe } = adressenDerAkte(akte);
    const empfaenger = waehleEmpfaenger(e.empfaenger, hinterlegt, vorgabe);
    const kopie = waehleKopie(e.kopie);
    const recipientName = namenDerMieter(akte);
    const immobilieName = immobilie?.name?.trim() || objektName(immobilie) || 'N/A';
    const immobilieAdresse = (immobilie ? anschrift(immobilie) : '') || 'N/A';
    // Die Mail nennt Stufe, Beträge und Frist des gespeicherten Schreibens — so baut send-mahnung sie (mailDatenAusVormerkung)
    const b = v.betraege ?? {};
    const zahl = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
    const gespeichert = {
      gesamtRueckstand: zahl(b.gesamtRueckstand),
      mahnkostenGesamt: zahl(b.mahnkostenGesamt),
      verzugszinsenGesamt: zahl(b.verzugszinsenGesamt),
      zahlungsfristTage: zahl(b.zahlungsfristTage) || 7,
    };
    const anfrage = {
      recipientName,
      mahnstufe: stufe,
      gesamtbetrag: gespeichert.gesamtRueckstand + gespeichert.mahnkostenGesamt + gespeichert.verzugszinsenGesamt,
      rueckstandBetrag: gespeichert.gesamtRueckstand,
      mahngebuehren: gespeichert.mahnkostenGesamt,
      verzugszinsen: gespeichert.verzugszinsenGesamt,
      zusaetzlicheKosten: 0,
      zahlungsfristTage: gespeichert.zahlungsfristTage,
      immobilieName,
      immobilieAdresse,
    };
    const mailvorlage = await ladeSchreibvorlage(ctx, MAHNUNG_MAIL_SCHLUESSEL);
    const { betreff, text } = fachlich(() => mahnungMail(mailDatenAusVormerkung(anfrage, stufe, gespeichert), fristIso, mailvorlage.vorlage));
    const body = {
      versandart: 'email',
      recipientEmails: empfaenger,
      ccEmails: kopie,
      ...anfrage,
      fristDatum: fristIso,
      pdfPath: v.dokument_pfad,
      mietvertragId: vertrag.id,
      // send-mahnung versendet nur, wenn diese Fassung noch aktiv ist — der Nutzer hat genau ihren Text gesehen
      mailVorlageVersion: mailvorlage.kennung.version,
    };
    const code = await freigabeCode({ art: 'mahnung_email', tag: ctx.heute, pfad: v.dokument_pfad, empfaenger, kopie, betreff, text, vorlage: mailvorlage.kennung });
    return {
      vormerkung: v,
      body,
      code,
      anzeige: {
        ...kern,
        versandart: 'email',
        mail: { an: empfaenger, kopie, betreff, text, anhang: v.dokument_pfad.split('/').pop(), vorlage: mailvorlage.angaben.vorlage },
        folgen: `Nach dem Versand steht der Vertrag auf Mahnstufe ${stufe}; Zugang heute.`,
        hinweise,
      },
    };
  }

  // Post: buchen, dass der Brief rausging — mit denselben Prüfungen wie der Dialog (postversandFehler)
  if (typeof e.versendet_am !== 'string') {
    throw new Fachfehler('Für die Postbuchung bitte versendet_am angeben: den Tag, an dem der Brief zur Post gegeben wurde (beim Nutzer erfragen).');
  }
  const sendungsnummer = typeof e.sendungsnummer === 'string' ? e.sendungsnummer.trim() : '';
  const fehler = postversandFehler({
    aufgabeIso: e.versendet_am,
    schreibtagIso: schreibtag,
    heuteIso: ctx.heute,
    fristIso,
    raeumungsendeIso: v.kuendigung?.ende_datum?.slice(0, 10) ?? null,
  }) ?? sendungsnummerFehler(sendungsnummer)
    ?? (stufe >= 3 ? vorgemerkteKuendigungFehler(v.kuendigung, ctx.heute, zugangBeiPost(e.versendet_am)) : null);
  if (fehler) throw new Fachfehler(fehler);
  const zugang = zugangBeiPost(e.versendet_am);
  const body = {
    versandart: 'post',
    mietvertragId: vertrag.id,
    mahnstufe: stufe,
    pdfPath: v.dokument_pfad,
    versendetAm: e.versendet_am,
    sendungsnummer: sendungsnummer || undefined,
  };
  const code = await freigabeCode({ art: 'mahnung_post', tag: ctx.heute, pfad: v.dokument_pfad, versendet_am: e.versendet_am, sendungsnummer });
  return {
    vormerkung: v,
    body,
    code,
    anzeige: {
      ...kern,
      versandart: 'post',
      post: { zur_post_gegeben_am: briefDatum(e.versendet_am), zugang_voraussichtlich: briefDatum(zugang), sendungsnummer: sendungsnummer || null },
      folgen: stufe >= 3 && v.kuendigung
        ? `Bucht die fristlose Kündigung: Mahnstufe 3, Vertrag „gekündigt“, Räumungsfrist bis ${briefDatum(v.kuendigung.ende_datum)}. Das Vertragsende erst mit der Rückgabe eintragen; bis dahin läuft die Miete als Nutzungsentschädigung weiter (§ 546a BGB). Nur buchen, wenn der unterschriebene Brief wirklich eingeworfen bzw. zugestellt ist.`
        : `Bucht den Postversand: Mahnstufe ${stufe}. Es wird nichts verschickt — nur buchen, wenn der Brief wirklich zur Post gegeben wurde.`,
      hinweise,
    },
  };
}

const mahnungVersandVorschau: Werkzeug = {
  name: 'mahnung_versand_vorschau',
  titel: 'Mahnung: Versand ansehen (Vorschau)',
  beschreibung:
    'Zeigt vor dem Versand einer abgelegten Mahnung genau, was passiert, und sendet nichts: bei E-Mail Empfänger, Kopie, ' +
    'Betreff, den vollständigen Mailtext und das angehängte Schreiben (Link); bei Post die Buchung (Tag, Zugang, Folgen für ' +
    'Mahnstufe und Vertrag). Liefert einen Freigabe-Code. Dem Nutzer alles zeigen und ausdrücklich fragen, ob versendet ' +
    'werden soll; erst nach seinem Ja mahnung_versenden mit denselben Angaben und diesem Code.',
  eingabe: MAHNUNG_VERSAND_EINGABE,
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const entwurf = await mahnungVersandEntwerfen(e, ctx);
    return { ...entwurf.anzeige, freigabe_code: entwurf.code };
  },
};

const mahnungVersenden: Werkzeug = {
  name: 'mahnung_versenden',
  titel: 'Mahnung versenden oder Postversand buchen',
  beschreibung:
    'Versendet eine abgelegte Mahnung per E-Mail an die Mieter oder bucht „per Post versandt“ — über send-mahnung wie der ' +
    'Mahnungsdialog; danach steigt die Mahnstufe. Nur mit dem Freigabe-Code aus mahnung_versand_vorschau und nur, nachdem ' +
    'der Nutzer die gezeigte Mail bzw. Buchung ausdrücklich freigegeben hat. Stufe 3 (fristlose Kündigung) nur per Post.',
  eingabe: objekt({
    ...(MAHNUNG_VERSAND_EINGABE.properties as Record<string, Schema>),
    freigabe_code: TEXT('Code aus mahnung_versand_vorschau', 20),
  }, ['mietvertrag_id', 'versandart', 'freigabe_code']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'schreiben_versenden');
    const entwurf = await mahnungVersandEntwerfen(e, ctx);
    pruefeFreigabe(e.freigabe_code, entwurf.code);
    const post = e.versandart === 'post';
    const unklar = post
      ? 'send-mahnung antwortete nicht; ob die Postbuchung steht, ist unklar. Bitte im Mahnungsdialog der App nachsehen, nicht einfach wiederholen.'
      : 'send-mahnung antwortete nicht; ob die Mail zugestellt wurde, ist unklar. Nicht erneut versenden — im Mahnungsdialog der App „Versand unklar“ klären.';
    const antwort = await rufeFunction(ctx, 'send-mahnung', entwurf.body, unklar);
    if ('fehler' in antwort) throw new Fachfehler(antwort.fehler);
    const d = antwort.daten;
    const warnung = typeof d.warnung === 'string' && d.warnung ? d.warnung : null;
    return {
      ok: true,
      versandart: post ? 'post' : 'email',
      mahnstufe: entwurf.vormerkung.stufe,
      bereits_versendet: d.bereitsVersendet === true,
      ...(post
        ? { zugang_am: typeof d.zugangAm === 'string' ? briefDatum(d.zugangAm) : null, kuendigung_gesetzt: d.kuendigungGesetzt === true }
        : { empfaenger: Array.isArray(d.recipients) ? d.recipients : entwurf.body.recipientEmails }),
      meldung: d.bereitsVersendet === true
        ? 'Dieses Schreiben war bereits versendet bzw. gebucht; es ging nichts zweites raus.'
        : post
          ? `Postversand gebucht, Mahnstufe ${entwurf.vormerkung.stufe}.`
          : `Mahnung Stufe ${entwurf.vormerkung.stufe} per E-Mail versendet.`,
      ...(warnung ? { warnung } : {}),
    };
  },
};

// ---------- Kündigungsbestätigung (KuendigungsbestaetigungDialog) ----------

interface BestaetigungsVertrag {
  id: string;
  einheit_id: string | null;
  start_datum: string | null;
  ende_datum: string | null;
  kuendigungsdatum: string | null;
  vertragsart: string | null;
  kuendigungsverzicht_bis: string | null;
  kaution_betrag: number | null;
  kaution_ist: number | null;
  neue_anschrift: string | null;
  einheiten: {
    bezeichnung: string | null;
    zaehler: number | null;
    einheitentyp: string | null;
    immobilien: {
      name: string | null;
      adresse: string | null;
      strasse: string | null;
      hausnummer: string | null;
      plz: string | null;
      ort: string | null;
    } | null;
  } | null;
}

interface BestaetigungsMieterZeile {
  mieter: { id: string; vorname: string | null; nachname: string | null; anrede: string | null; hauptmail: string | null; weitere_mails: string | null } | null;
}

/** Wie ladeVertragsdaten im Dialog: Vertrag mit Einheit und Objekt, Mieter mit Anrede und Adressen */
async function ladeBestaetigungsVertrag(ctx: Kontext, vertragId: string) {
  const vertrag = genauEine<BestaetigungsVertrag>(
    await ctx.db.from('mietvertrag')
      .select('id, einheit_id, start_datum, ende_datum, kuendigungsdatum, vertragsart, kuendigungsverzicht_bis, kaution_betrag, kaution_ist, neue_anschrift, einheiten ( bezeichnung, zaehler, einheitentyp, immobilien ( name, adresse, strasse, hausnummer, plz, ort ) )')
      .eq('id', vertragId)
      .maybeSingle(),
    'Mietvertrag',
  );
  const zeilen = ergebnis<BestaetigungsMieterZeile[] | null>(
    await ctx.db.from('mietvertrag_mieter')
      .select('position, mieter ( id, vorname, nachname, anrede, hauptmail, weitere_mails )')
      .eq('mietvertrag_id', vertragId)
      // Feste Reihenfolge wie im Dialog: sonst wechselt bei Mitmietern, wessen Anschrift ins Feld kommt (Review 17.12.2026)
      .order('position'),
    'Vertragsmieter lesen',
  ) ?? [];
  const mieter = zeilen.map((z) => z.mieter).filter((m): m is NonNullable<BestaetigungsMieterZeile['mieter']> => !!m);
  const einheit = vertrag.einheiten;
  // Einheitennummer wie in der Detailansicht: Zähler, sonst die letzten zwei Stellen der ID
  const nummer = einheit?.zaehler ? String(einheit.zaehler).padStart(2, '0') : (vertrag.einheit_id ?? '').slice(-2);
  return {
    vertrag,
    mieter,
    einheit,
    vertragsende: getVertragsende(vertrag),
    immobilieAdresse: einheit?.immobilien?.adresse ?? '',
    einheitVorschlag: einheit?.bezeichnung?.trim() || (nummer ? `WE ${nummer}` : ''),
  };
}

const BESTAETIGUNG_EINGABE = objekt({
  mietvertrag_id: ID('ID des Mietvertrags (das Vertragsende muss eingetragen sein, z. B. mit kuendigung_erfassen)'),
  eingang_am: DATUM_FELD('Tag, an dem die Kündigung des Mieters bei uns einging — davon hängt die Frist ab'),
  schreiben_vom: DATUM_FELD('Datum auf dem Kündigungsschreiben des Mieters'),
  kuendigungsart: {
    type: 'string',
    enum: ['ordentlich', 'sonderkuendigung'],
    description: 'ordentlich (Vorgabe) oder Sonderkündigung mit gesetzlicher Frist (§ 561 nach Mieterhöhung, § 540 verweigerte Untervermietung)',
  },
  abweichung: {
    type: 'string',
    enum: ['einvernehmlich', 'frist'],
    description: 'Nur wenn das Vertragsende vor Ablauf der Frist liegt und der Nutzer es ausdrücklich bestätigt: einvernehmlich (Brief erklärt das Einverständnis) oder frist (abweichende Frist, nicht bei Wohnraum ordentlich)',
  },
  anrede: {
    type: 'string',
    enum: ['Herr', 'Frau', ''],
    description: 'Nur bei genau einem Mieter; leer = neutral beim Namen. Ohne Angabe gilt die Anrede an den Mietern.',
  },
  anschrift_strasse: EMPFAENGER_FELDER.anschrift_strasse,
  anschrift_plz_ort: EMPFAENGER_FELDER.anschrift_plz_ort,
  einheit_bezeichnung: TEXT('Bezeichnung der Mietsache im Brief (Vorgabe wie im Dialog)', 100),
  freitext: TEXT('Ersetzt den Standardtext vollständig (Absätze durch Leerzeilen getrennt)', 8000),
  bemerkungen: TEXT('Zusätzliche Bemerkungen am Ende des Standardtexts', 2000),
  unterzeichner_email: EMPFAENGER_FELDER.unterzeichner_email,
}, ['mietvertrag_id', 'eingang_am']);

interface BestaetigungsEntwurf {
  vertragId: string;
  daten: KuendigungsbestaetigungPdfData;
  sperren: string[];
  eckdaten: Record<string, unknown>;
}

async function bestaetigungEntwerfen(e: Record<string, unknown>, ctx: Kontext): Promise<BestaetigungsEntwurf> {
  const g = await ladeBestaetigungsVertrag(ctx, e.mietvertrag_id as string);
  const { vertrag, einheit } = g;
  if (!g.vertragsende) {
    throw new Fachfehler('Am Vertrag ist kein Vertragsende eingetragen. Zuerst die Kündigung erfassen (kuendigung_erfassen), dann bestätigen.');
  }
  if (g.mieter.length === 0) throw new Fachfehler('Am Vertrag ist kein Mieter eingetragen.');
  const eingang = e.eingang_am as string;
  const sperren: string[] = [];
  if (!istIsoTag(eingang)) sperren.push('Das Eingangsdatum ist kein gültiges Datum.');
  else if (eingang > ctx.heute) sperren.push('Das Eingangsdatum liegt in der Zukunft.');

  // Gesetzliche Frist ab dem Eingang (§ 573c, § 580a, Kündigungsverzicht) — wie der Dialog (Abnahmeprüfung 30.11.2026, 1.2)
  const mietart = mietartFuerFrist(vertrag.vertragsart, einheit?.einheitentyp);
  const art = (e.kuendigungsart === 'sonderkuendigung' ? 'sonderkuendigung' : 'ordentlich') as MieterKuendigungsart;
  const fristArt = fristArtDerMieterkuendigung(art);
  const ende = g.vertragsende.slice(0, 10);
  const frist = istIsoTag(eingang) && istIsoTag(ende)
    ? pruefeVertragsende(ende, { mietart, kuendigender: 'mieter', zugang: eingang, art: fristArt, verzichtBis: vertrag.kuendigungsverzicht_bis })
    : null;
  const vorzeitig = frist?.vorzeitig ?? false;
  const abweichung = (e.abweichung === 'einvernehmlich' || e.abweichung === 'frist' ? e.abweichung : null) as FristAbweichung | null;
  const traegt = abweichungTraegt(abweichung, mietart, fristArt);
  if (vorzeitig && !traegt) {
    sperren.push(
      `Das Vertragsende (${briefDatum(ende)}) liegt vor Ablauf der Kündigungsfrist (frühestens ${briefDatum(frist!.wirksamesEnde)}). ` +
        'Entweder das Vertragsende korrigieren oder — nur nach ausdrücklicher Rückfrage — abweichung=einvernehmlich ' +
        `(Einverständnis mit dem früheren Ende)${abweichendeFristMoeglich(mietart, fristArt) ? ' bzw. abweichung=frist (abweichende Frist)' : ''} angeben.`,
    );
  }

  const einzeln = g.mieter.length === 1;
  const anreden: Anrede[] = g.mieter.map((m) =>
    einzeln && typeof e.anrede === 'string' ? (e.anrede === '' ? 'ohne' : e.anrede as Anrede) : anredeAusDatenbank(m.anrede));
  const text = (wert: unknown, ersatz: string) => (typeof wert === 'string' && wert.trim() ? wert.trim() : ersatz);
  // Anschrift wie in allen Schreiben (17.12.2026): Korrespondenzanschrift am Briefdatum, sonst die Mietsache aus den
  // Einzelfeldern. Bis dahin der Objekt-Freitext am Komma zerlegt — der führt PLZ und Ort voran, die Zeilen standen vertauscht.
  const anschriften = await ladeKorrespondenzanschriften(ctx, g.mieter.map((m) => m.id));
  const wahl = waehleAnschrift(
    {
      mieter: g.mieter.map((m) => ({ id: m.id, name: `${m.vorname ?? ''} ${m.nachname ?? ''}`.trim() || 'Mieter' })),
      anschriften,
      objekt: einheit?.immobilien ?? null,
      vertrag,
      stichtag: ctx.heute,
    },
    e,
  );
  const unterzeichner = await ladeUnterzeichner(ctx, e.unterzeichner_email);
  const daten: KuendigungsbestaetigungPdfData = {
    mieter: g.mieter.map((m, i) => ({ vorname: m.vorname ?? '', nachname: m.nachname ?? '', anrede: anreden[i] })),
    strasse: wahl.zeilen[0] ?? '',
    plzOrt: wahl.zeilen.slice(1).join(', '),
    anschriftZeilen: wahl.zeilen,
    einheitBezeichnung: text(e.einheit_bezeichnung, g.einheitVorschlag),
    immobilieAdresse: g.immobilieAdresse,
    vertragsart: vertrag.vertragsart,
    einheitentyp: einheit?.einheitentyp ?? null,
    vertragStart: vertrag.start_datum,
    vertragsende: g.vertragsende,
    schreibenVom: typeof e.schreiben_vom === 'string' ? e.schreiben_vom : null,
    eingangAm: eingang,
    datum: ctx.heute,
    hatKaution: Number(vertrag.kaution_betrag || 0) > 0 || Number(vertrag.kaution_ist || 0) > 0,
    neueAnschriftBekannt: neueAnschriftBekannt({
      anschriften,
      mieterIds: g.mieter.map((m) => m.id),
      vertragStart: vertrag.start_datum,
      altAnschrift: vertrag.neue_anschrift,
    }),
    freitext: typeof e.freitext === 'string' && e.freitext.trim() ? e.freitext : undefined,
    bemerkungen: typeof e.bemerkungen === 'string' && e.bemerkungen.trim() ? e.bemerkungen : undefined,
    einvernehmlich: vorzeitig && traegt && abweichung === 'einvernehmlich',
    fruehestesEnde: vorzeitig ? frist?.wirksamesEnde ?? null : null,
    unterzeichner,
  };
  return {
    vertragId: vertrag.id,
    daten,
    sperren,
    eckdaten: {
      mietvertrag_id: vertrag.id,
      vertragsende: briefDatum(ende),
      eingang_am: istIsoTag(eingang) ? briefDatum(eingang) : eingang,
      fristpruefung: frist
        ? { fruehestes_ende: briefDatum(frist.wirksamesEnde), vorzeitig, rechtsgrundlage: frist.rechtsgrundlage, meldung: frist.meldung }
        : null,
      mailadressen: mailadressenDerMieter(g.mieter),
      ...anschriftAngaben(wahl),
      unterzeichner: unterzeichner.unterschrift,
    },
  };
}

const bestaetigungVorschau: Werkzeug = {
  name: 'kuendigungsbestaetigung_vorschau',
  titel: 'Kündigungsbestätigung ansehen (Vorschau)',
  beschreibung:
    'Entwirft die Bestätigung einer Mieterkündigung wie der Dialog der App und speichert nichts: Fristprüfung ab dem ' +
    'Eingang, Sperren und den Text, wie er gedruckt wird. Dem Nutzer zeigen; ist nichts gesperrt, mit denselben Angaben ' +
    'kuendigungsbestaetigung_ablegen.',
  eingabe: objekt({ ...(BESTAETIGUNG_EINGABE.properties as Record<string, Schema>), vorlage_version: VORLAGE_VERSION }, BESTAETIGUNG_EINGABE.required ?? []),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const entwurf = await bestaetigungEntwerfen(e, ctx);
    const vorlage = await ladeSchreibvorlage(ctx, BESTAETIGUNG_SCHLUESSEL, e.vorlage_version);
    const satz = await setzeSchreiben(ctx, kuendigungsbestaetigungSetzen, entwurf.daten, vorlage.vorlage);
    return {
      ...entwurf.eckdaten,
      ...vorlage.angaben,
      gesperrt: entwurf.sperren.length > 0,
      sperren: entwurf.sperren,
      brieftext: satz.seiten,
      seiten: satz.seiten.length,
      ...(satz.bilderVollstaendig ? {} : { hinweis_briefbogen: BILDER_FEHLEN }),
    };
  },
};

const bestaetigungAblegen: Werkzeug = {
  name: 'kuendigungsbestaetigung_ablegen',
  titel: 'Kündigungsbestätigung erstellen und ablegen',
  beschreibung:
    'Erstellt die Kündigungsbestätigung als PDF und legt sie unter Dokumente ab (Kategorie Kündigung) — wie „Speichern“ im ' +
    'Dialog. Versendet nichts; danach kuendigungsbestaetigung_versand_vorschau (oder per Post schicken). Vorher ' +
    'kuendigungsbestaetigung_vorschau zeigen; dieselben Angaben verwenden, dazu die gezeigte Version der Schreibvorlage.',
  eingabe: objekt(
    { ...(BESTAETIGUNG_EINGABE.properties as Record<string, Schema>), freigegebene_vorlage_version: FREIGEGEBENE_VERSION },
    [...(BESTAETIGUNG_EINGABE.required ?? []), 'freigegebene_vorlage_version'],
  ),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const entwurf = await bestaetigungEntwerfen(e, ctx);
    if (entwurf.sperren.length > 0) throw new Fachfehler(entwurf.sperren.join(' '));
    const vorlage = await ladeSchreibvorlage(ctx, BESTAETIGUNG_SCHLUESSEL);
    pruefeFreigegebeneVersion(e.freigegebene_vorlage_version, vorlage.kennung.version);
    const satz = await setzeSchreiben(ctx, kuendigungsbestaetigungSetzen, entwurf.daten, vorlage.vorlage);
    if (!satz.bilderVollstaendig) throw new Fachfehler(BILDER_FEHLEN);
    const ablage = await legeSchreibenAb(ctx, {
      ordner: 'kuendigungen',
      vertragId: entwurf.vertragId,
      name: 'Kuendigungsbestaetigung',
      titel: `Kündigungsbestätigung ${briefDatum(ctx.heute)}`,
      kategorie: 'Kündigung',
      pdf: satz.pdf,
    });
    return {
      ok: true,
      dokument_id: ablage.dokumentId,
      dokument_pfad: ablage.pfad,
      ...vorlage.angaben,
      link: await linkZu(ctx, ablage.pfad),
      hinweis: 'Gespeichert, noch nicht versendet. Per E-Mail: kuendigungsbestaetigung_versand_vorschau mit diesem dokument_pfad.',
    };
  },
};

const BESTAETIGUNG_VERSAND_EINGABE = objekt({
  mietvertrag_id: ID('ID des Mietvertrags'),
  dokument_pfad: TEXT('Pfad der abgelegten Bestätigung (aus kuendigungsbestaetigung_ablegen)', 300),
  empfaenger: {
    type: 'array',
    items: { type: 'string', maxLength: 200 },
    maxItems: MAX_EMPFAENGER,
    description: 'Adressen aus den Mieterdaten des Vertrags; ohne Angabe die Hauptadressen',
  },
  briefanrede: TEXT('Anrede der Mail, endet mit Komma (Vorgabe aus den Anreden der Mieter, wie im Dialog)', 200),
}, ['mietvertrag_id', 'dokument_pfad']);

/** Gleich wie kuendigungsPdfErlaubt in send-kuendigungsbestaetigung: nur ein Dateiname im Ordner des Vertrags */
function bestaetigungsPfadErlaubt(pfad: string, vertragId: string): boolean {
  const praefix = `kuendigungen/${vertragId}/`;
  return pfad.startsWith(praefix) && /^[A-Za-z0-9_.-]+\.pdf$/.test(pfad.slice(praefix.length)) && !pfad.includes('..');
}

const BESTAETIGUNG_VERSENDET = 'kuendigungsbestaetigung_versendet';

async function bestaetigungVersandEntwerfen(e: Record<string, unknown>, ctx: Kontext) {
  const g = await ladeBestaetigungsVertrag(ctx, e.mietvertrag_id as string);
  if (!g.vertragsende) throw new Fachfehler('Am Vertrag ist kein Vertragsende eingetragen. Es wird nichts versendet.');
  const pfad = (e.dokument_pfad as string).trim();
  if (!bestaetigungsPfadErlaubt(pfad, g.vertrag.id)) {
    throw new Fachfehler('Der Pfad gehört nicht zu einer Kündigungsbestätigung dieses Vertrags (kuendigungen/<Vertrag>/…pdf).');
  }
  const dokument = ergebnis<{ id: string; hochgeladen_am: string | null } | null>(
    await ctx.db.from('dokumente').select('id, hochgeladen_am').eq('mietvertrag_id', g.vertrag.id).eq('pfad', pfad).eq('geloescht', false).maybeSingle(),
    'Lesen: Dokument',
  );
  if (!dokument) throw new Fachfehler('Diese Bestätigung liegt nicht (mehr) unter Dokumente. Bitte kuendigungsbestaetigung_ablegen.');
  // Zweiter Versand derselben Datei nur bewusst: Die Function selbst merkt sich nichts (der Dialog sperrt den zweiten Klick)
  const frueher = (ergebnis<Array<{ details: { dokument_pfad?: string } | null; created_at: string }> | null>(
    await ctx.db.from('activity_logs').select('details, created_at').eq('action', BESTAETIGUNG_VERSENDET).eq('entity_id', g.vertrag.id)
      .order('created_at', { ascending: false }).limit(50),
    'Lesen: Änderungsprotokoll',
  ) ?? []).find((z) => z.details?.dokument_pfad === pfad);

  const { hinterlegt, vorgabe } = (() => {
    const mieter = g.mieter.map((m) => ({ hauptmail: m.hauptmail, weitere_mails: m.weitere_mails }));
    return { hinterlegt: mailadressenDerMieter(mieter), vorgabe: vorausgewaehlteEmpfaenger(mieter) };
  })();
  const empfaenger = waehleEmpfaenger(e.empfaenger, hinterlegt, vorgabe);
  const roheAnrede = typeof e.briefanrede === 'string' && e.briefanrede.trim()
    ? e.briefanrede
    : briefanrede(g.mieter.map((m) => ({ vorname: m.vorname ?? '', nachname: m.nachname ?? '', anrede: anredeAusDatenbank(m.anrede) })));
  const anrede = anredeDerMail(roheAnrede);
  const mailvorlage = await ladeSchreibvorlage(ctx, BESTAETIGUNG_MAIL_SCHLUESSEL);
  const vertragsende = g.vertragsende;
  const mail = fachlich(() => bestaetigungsMail({
    anrede,
    vertragsart: g.vertrag.vertragsart,
    einheitentyp: g.einheit?.einheitentyp,
    lage: lageDerMietsache(g.einheit?.bezeichnung, g.einheit?.immobilien?.adresse),
    vertragsende,
  }, mailvorlage.vorlage));
  const code = await freigabeCode({ art: 'kuendigungsbestaetigung', tag: ctx.heute, pfad, empfaenger, betreff: mail.betreff, text: mail.text, vorlage: mailvorlage.kennung });
  return {
    vertragId: g.vertrag.id,
    pfad,
    empfaenger,
    anrede,
    code,
    mailVorlageVersion: mailvorlage.kennung.version,
    frueher,
    anzeige: {
      mietvertrag_id: g.vertrag.id,
      dokument_pfad: pfad,
      link: await linkZu(ctx, pfad),
      mail: { an: empfaenger, betreff: mail.betreff, text: mail.text, anhang: mail.anhangName, vorlage: mailvorlage.angaben.vorlage },
      ...(frueher ? { hinweis: `Diese Bestätigung wurde schon am ${briefDatum(berlinerKalendertag(new Date(frueher.created_at)))} per E-Mail versendet.` } : {}),
    },
  };
}

const bestaetigungVersandVorschau: Werkzeug = {
  name: 'kuendigungsbestaetigung_versand_vorschau',
  titel: 'Kündigungsbestätigung: Versand ansehen (Vorschau)',
  beschreibung:
    'Zeigt vor dem Versand einer abgelegten Kündigungsbestätigung genau die Mail — Empfänger, Betreff, vollständiger Text, ' +
    'Anhang (Link) — und sendet nichts. Liefert einen Freigabe-Code. Dem Nutzer alles zeigen und ausdrücklich fragen; erst ' +
    'nach seinem Ja kuendigungsbestaetigung_versenden mit denselben Angaben und diesem Code.',
  eingabe: BESTAETIGUNG_VERSAND_EINGABE,
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const entwurf = await bestaetigungVersandEntwerfen(e, ctx);
    return { ...entwurf.anzeige, freigabe_code: entwurf.code };
  },
};

const bestaetigungVersenden: Werkzeug = {
  name: 'kuendigungsbestaetigung_versenden',
  titel: 'Kündigungsbestätigung per E-Mail versenden',
  beschreibung:
    'Versendet eine abgelegte Kündigungsbestätigung per E-Mail an die Mieter — über send-kuendigungsbestaetigung wie der ' +
    'Dialog. Nur mit dem Freigabe-Code aus kuendigungsbestaetigung_versand_vorschau und nachdem der Nutzer die gezeigte ' +
    'Mail ausdrücklich freigegeben hat. Wurde dieselbe Datei schon versendet, nur mit erneut_senden=true.',
  eingabe: objekt({
    ...(BESTAETIGUNG_VERSAND_EINGABE.properties as Record<string, Schema>),
    freigabe_code: TEXT('Code aus kuendigungsbestaetigung_versand_vorschau', 20),
    erneut_senden: { type: 'boolean', description: 'Dieselbe Bestätigung ein zweites Mal senden (nur nach Rückfrage)' },
  }, ['mietvertrag_id', 'dokument_pfad', 'freigabe_code']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'schreiben_versenden');
    const entwurf = await bestaetigungVersandEntwerfen(e, ctx);
    pruefeFreigabe(e.freigabe_code, entwurf.code);
    if (entwurf.frueher && e.erneut_senden !== true) {
      throw new Fachfehler(`${entwurf.anzeige.hinweis} Ein zweites Mal nur nach Rückfrage mit erneut_senden=true.`);
    }
    const antwort = await rufeFunction(ctx, 'send-kuendigungsbestaetigung', {
      mietvertragId: entwurf.vertragId,
      pdfPath: entwurf.pfad,
      empfaenger: entwurf.empfaenger,
      briefanrede: entwurf.anrede,
      mailVorlageVersion: entwurf.mailVorlageVersion,
    }, 'send-kuendigungsbestaetigung antwortete nicht; ob die Mail zugestellt wurde, ist unklar. Bitte im Postfach bzw. beim Mieter nachfragen, nicht einfach wiederholen.');
    if ('fehler' in antwort) throw new Fachfehler(antwort.fehler);
    // Wie logActivity im Dialog, dazu der Pfad: Daran erkennt der nächste Versuch, dass diese Datei schon raus ist
    const { error } = await ctx.db.from('activity_logs').insert({
      user_id: ctx.benutzerId,
      user_email: ctx.email ?? null,
      action: BESTAETIGUNG_VERSENDET,
      entity_type: 'mietvertrag',
      entity_id: entwurf.vertragId,
      details: { empfaenger: entwurf.empfaenger.length, dokument_pfad: entwurf.pfad, quelle: 'mcp' },
    });
    if (error) console.error('[mcp] Versand der Bestätigung nicht protokolliert:', error.message);
    return {
      ok: true,
      empfaenger: entwurf.empfaenger,
      meldung: `Die Kündigungsbestätigung ging an ${entwurf.empfaenger.length === 1 ? '1 Adresse' : `${entwurf.empfaenger.length} Adressen`}.`,
      // Ohne Protokoll erkennt der nächste Aufruf den Versand nicht: dann ausdrücklich sagen, statt still weiterzumachen
      ...(error ? { hinweis: 'Der Versand wurde nicht im Änderungsprotokoll vermerkt. Diese Bestätigung nicht noch einmal senden — ein zweiter Versand würde nicht erkannt.' } : {}),
    };
  },
};

export const VERSAND_WERKZEUGE: Werkzeug[] = [
  mahnungVorschau,
  mahnungAblegen,
  mahnungVersandVorschau,
  mahnungVersenden,
  bestaetigungVorschau,
  bestaetigungAblegen,
  bestaetigungVersandVorschau,
  bestaetigungVersenden,
];
