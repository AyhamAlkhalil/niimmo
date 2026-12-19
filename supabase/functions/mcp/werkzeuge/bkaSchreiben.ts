// Betriebskostenabrechnung als Schreiben und Versand über Claude (11.12.2026; Nutzer: „komplett implementieren und
// zulassen“ — der Konnektor kann jetzt auch das, was bis dahin nur Schritt 3 der App konnte).
//
// Gerechnet wird wie in nebenkosten.ts mit _shared/nebenkostenAbrechnung.ts, gesetzt mit
// _shared/nebenkostenAbrechnungSchreiben.ts — derselben Funktion, die Schritt 3 aufruft (NebenkostenStep3Abrechnung.tsx,
// handleDownloadPdf und handleSendEmail). Die Mail baut _shared/nebenkostenabrechnungMail.ts, versendet wird nur über
// send-nebenkostenabrechnung mit dem Token des Nutzers. Vier Werkzeuge im Ablauf von versand.ts:
//   bka_abrechnung_vorschau          liest nur: Empfänger, Zeitraum, Kosten, Saldo, Forderung, Sperren
//   bka_abrechnung_ablegen           PDF unter Dokumente (Kategorie Betriebskostenabrechnung), Nachweis „PDF erstellt“
//                                    wie der Download in Schritt 3 — für den Postversand, danach bka_zugang_bestaetigen
//   bka_abrechnung_versand_vorschau  liest nur: genau die Mail und ein Freigabe-Code
//   bka_abrechnung_versenden         nur mit diesem Code und Recht schreiben_versenden; danach Versandnachweis und Anteile
//
// Seit 16.12.2026 steht der Text in der Schreibvorlage „betriebskostenabrechnung“ (schreibvorlagen.ts): Das Schreiben
// entsteht auf dem Briefbogen nach der aktiven Fassung, mit wählbarem Unterzeichner, einem Zusatztext und weiteren
// Anlagen für dieses eine Schreiben.

import { quelleText } from '../../_shared/korrespondenzanschrift.ts';
import { mitTextaufnahme, type Unterzeichner } from '../../_shared/briefbogen.ts';
import { BKA_KATALOG, BKA_SCHLUESSEL } from '../../_shared/bkaVorlage.ts';
import { berechneNebenkostenabrechnung, mieterNamenText, type MieterAbrechnung, type NebenkostenAbrechnung } from '../../_shared/nebenkostenAbrechnung.ts';
import {
  abrechnungDateiname,
  abrechnungPdfDaten,
  abrechnungsSchreiben,
  kostenpositionAnteile,
  kostenuebersichtZeilen,
  nebenkostenAbrechnungSetzen,
  type NebenkostenAbrechnungPdfData,
} from '../../_shared/nebenkostenAbrechnungSchreiben.ts';
import { alsLesetext, type Schreibvorlage } from '../../_shared/schreibvorlage.ts';
import {
  abrechnungsAnhangName,
  ABRECHNUNG_MAIL_SCHLUESSEL,
  abrechnungsMail,
  type AbrechnungsMailDaten,
} from '../../_shared/nebenkostenabrechnungMail.ts';
import { objektAdresseEinzeilig } from '../../_shared/nebenkostenBerechnung.ts';
import {
  ausschlussText,
  forderbareNachzahlung,
  istLetzterFristtag,
  mitteilungsstand,
  type ForderbareNachzahlung,
} from '../../_shared/nebenkostenFrist.ts';
import { berlinerKalendertag, MAX_EMPFAENGER } from '../../_shared/mahnungVersand.ts';
import { ID, objekt, TEXT, type Schema } from '../eingabe.ts';
import { cent, Fachfehler, type Kontext, NUR_ADMIN, pruefeKiRecht, type Werkzeug } from '../werkzeug.ts';
import { eingabeFuerJahr, IMMOBILIE, JAHR, ladeObjektDaten, type ObjektDaten, type VersandZeile } from './nebenkosten.ts';
import { BILDER_FEHLEN, briefDatum, ladeUnterzeichner, legeSchreibenAb, linkZu } from './schreiben.ts';
import { fachlich, FREIGEGEBENE_VERSION, ladeSchreibvorlage, pruefeFreigegebeneVersion, vorlageFuerSchreiben } from '../vorlagen.ts';
import { freigabeCode, pruefeFreigabe, rufeFunction, waehleEmpfaenger } from './versand.ts';

const PFLICHT = ['immobilie_id', 'jahr', 'mietvertrag_id'];

/** Was das Schreiben bestimmt; geht in den Freigabe-Code ein */
const SCHREIBEN_FELDER: Record<string, Schema> = {
  zusatztext: TEXT(
    'Zusatz nur für dieses Schreiben, z. B. „Grundlage der Abrechnung ist die WEG-Jahresabrechnung 2025 der Hausverwaltung …“ ' +
      '(steht, wo die Vorlage {{zusatztext}} vorsieht; Zeilenumbrüche werden Absätze)',
    2000,
  ),
  weitere_anlagen: {
    type: 'array',
    maxItems: 10,
    items: { type: 'string', maxLength: 200 },
    description: 'Weitere Anlagen nur für dieses Schreiben, z. B. „WEG-Jahresabrechnung 2025“ (stehen im Anlagenvermerk)',
  },
  unterzeichner_email: TEXT('Wer unterschreibt (E-Mail aus den Briefunterzeichnern); ohne Angabe der Angemeldete', 200),
};

const EINGABE = objekt({
  immobilie_id: IMMOBILIE,
  jahr: JAHR('Abrechnungsjahr'),
  mietvertrag_id: ID('Mietvertrag, dessen Abrechnung entsteht (aus nebenkostenabrechnung_berechnen)'),
  ...SCHREIBEN_FELDER,
}, PFLICHT);

interface Entwurf {
  d: ObjektDaten;
  r: NebenkostenAbrechnung;
  abrechnung: MieterAbrechnung;
  versand: VersandZeile | null;
  forderbar: ForderbareNachzahlung;
  objektAdresse: string;
  daten: NebenkostenAbrechnungPdfData;
  vorlage: Schreibvorlage;
  vorlageFehler: string | null;
  vorlageFassung: { version: number; status: string; stand: string };
  unterzeichner: Unterzeichner;
  weitereAnlagen: string[];
  /** Gründe, aus denen weder PDF noch Mail entstehen darf (wie die gesperrten Knöpfe in Schritt 3) */
  sperren: string[];
}

/** Rechnet wie Schritt 3 und baut die Daten des Schreibens für genau einen Vertrag */
async function entwerfen(e: Record<string, unknown>, ctx: Kontext, vorlageVersion?: unknown): Promise<Entwurf> {
  const jahr = e.jahr as number;
  const vertragId = e.mietvertrag_id as string;
  const d = await ladeObjektDaten(ctx, e.immobilie_id as string, [jahr], { kontakt: true });
  if (!d.vertraege.some((v) => v.id === vertragId)) {
    throw new Fachfehler('Dieser Mietvertrag gehört zu keiner Einheit des Objekts.');
  }
  const r = berechneNebenkostenabrechnung(eingabeFuerJahr(d, jahr, ctx.stichtag));
  const zeilen = r.abrechnungen.filter((a) => a.mietvertragId === vertragId);
  if (zeilen.length === 0) throw new Fachfehler(`Der Vertrag war ${jahr} nicht in diesem Objekt vermietet — es gibt keine Abrechnung.`);
  if (zeilen.length > 1) throw new Fachfehler('Der Vertrag hat mehrere Abrechnungszeiträume im Jahr; bitte in der App abrechnen.');
  const abrechnung = zeilen[0];
  if (abrechnung.ohneAbrechnung) {
    throw new Fachfehler(
      abrechnung.ohneAbrechnung === 'pauschale'
        ? 'Der Vertrag hat eine Betriebskostenpauschale — abgerechnet wird nicht, die Kosten trägt der Vermieter.'
        : 'Die Betriebskosten sind in der Miete enthalten (Inklusivmiete) — abgerechnet wird nicht.',
    );
  }
  const versand = d.versand.find((v) => v.mietvertrag_id === vertragId && v.abrechnungsjahr === jahr) ?? null;
  const forderbar = forderbareNachzahlung(jahr, abrechnung.saldo, mitteilungsstand(jahr, versand), ctx.stichtag);
  const objektAdresse = objektAdresseEinzeilig(d.objekt);
  // Wie buildPdfData in Schritt 3; das Briefdatum ist der Kalendertag in Berlin
  const daten = abrechnungPdfDaten(r, abrechnung, {
    objektAdresse,
    forderbar,
    briefdatum: briefDatum(ctx.heute),
    objektName: d.objekt.name ?? undefined,
    zusatztext: typeof e.zusatztext === 'string' ? e.zusatztext : undefined,
  });
  const { fassung, vorlage } = await vorlageFuerSchreiben(ctx, BKA_SCHLUESSEL, vorlageVersion);
  const unterzeichner = await ladeUnterzeichner(ctx, e.unterzeichner_email);
  const weitereAnlagen = ((e.weitere_anlagen as string[] | undefined) ?? []).map((x) => x.trim()).filter(Boolean);
  // Ein Fehler der Vorlage (Platzhalter ohne Wert o. ä.) sperrt wie die übrigen Gründe, ohne sie zu verdecken
  let vorlageFehler: string | null = null;
  try {
    fachlich(() => abrechnungsSchreiben(daten, vorlage));
  } catch (fehler) {
    if (!(fehler instanceof Fachfehler)) throw fehler;
    vorlageFehler = `Die Vorlage (Version ${fassung.version}) passt nicht zu dieser Abrechnung: ${fehler.message} Bitte die Vorlage mit schreibvorlage_* korrigieren.`;
  }
  const sperren = [
    ...r.sperrgruende,
    ...(vorlageFehler ? [vorlageFehler] : []),
    // Befund 2.3 (30.11.2026): Ungeklärte Vorauszahlung sperrt PDF, Mail und Forderung dieses Vertrags
    ...(abrechnung.vorauszahlungUngeklaert.length > 0
      ? [
          `Die Vorauszahlung ist für ${abrechnung.vorauszahlungUngeklaert.length} Monat(e) ungeklärt (Mietkonto passt nicht zum Vertrag). ` +
            'Bitte zuerst mit vorauszahlung_feststellen klären.',
        ]
      : []),
  ];
  return {
    d,
    r,
    abrechnung,
    versand,
    forderbar,
    objektAdresse,
    daten,
    vorlage,
    vorlageFassung: { version: fassung.version, status: fassung.status, stand: fassung.updated_at },
    unterzeichner,
    weitereAnlagen,
    vorlageFehler,
    sperren,
  };
}

/** Was im Schreiben steht — ohne Mailadressen (die zeigt nur die Versand-Vorschau, wie im Mahnwesen) */
function anzeige(x: Entwurf) {
  const { abrechnung: a, daten, forderbar } = x;
  const saldo = cent(a.saldo);
  return {
    mietvertrag_id: a.mietvertragId,
    objekt: x.d.objekt.name,
    empfaenger: daten.empfaengerName,
    anschrift: daten.empfaengerAdresse,
    // Woher die Anschrift kommt (17.12.2026): Korrespondenzanschrift, Mietsache — nach Auszug ohne neue Anschrift „fehlt“
    anschrift_herkunft: a.empfaenger ? quelleText(a.empfaenger) : 'Anschrift der Mietsache',
    anschrift_hinweise: a.empfaenger?.hinweise ?? [],
    neue_anschrift_fehlt: a.empfaenger?.fehlt ?? false,
    einheit: daten.einheitBezeichnung,
    briefdatum: daten.abrechnungsDatum,
    abrechnungszeitraum: `${daten.abrechnungszeitraumVon} – ${daten.abrechnungszeitraumBis}`,
    nutzung: `${daten.nutzungVon} – ${daten.nutzungBis}`,
    kosten: daten.kostenDetails.map((k) => ({
      kostenart: k.kategorieName,
      kosten_gesamt: cent(k.gesamtKosten),
      schluessel: k.verteilerschluessel,
      anteil_prozent: Math.round(k.anteilProzent * 10_000) / 10_000,
      betrag: cent(k.anteilBetrag),
    })),
    kostenanteil: cent(a.kostenAnteilGesamt),
    vorauszahlungen: cent(a.vorauszahlungenGesamt),
    saldo,
    ergebnis: saldo > 0.005 ? 'Nachzahlung' : saldo < -0.005 ? 'Guthaben' : 'ausgeglichen',
    gefordert: saldo > 0.005 ? cent(forderbar.betrag) : null,
    vorlage: { schluessel: BKA_SCHLUESSEL, ...x.vorlageFassung },
    unterzeichner: x.unterzeichner.unterschrift,
    // Das Anschreiben, wie es gedruckt wird (die Anlagen Gesamtaufstellung und Einzelabrechnung folgen der Kostenliste)
    brief: x.vorlageFehler ? null : briefText(x),
    // Was außerhalb des Anschreibens mitgeht (Fußnoten der Anlagen, welche Anlagen) — gehört zur Freigabe (Review 16.12.2026)
    anlagen: x.vorlageFehler ? null : anlagenAngaben(x),
    versand_bisher: x.versand
      ? {
          pdf_erstellt_am: x.versand.pdf_erstellt_am ?? null,
          per_mail_am: x.versand.versandt_am ?? null,
          post_zugestellt_am: x.versand.post_zugestellt_am ?? null,
        }
      : null,
  };
}

/** Das Anschreiben als Text, die Kostenübersicht als Zeilen */
function briefText(x: Entwurf): string {
  const s = abrechnungsSchreiben(x.daten, x.vorlage);
  const text = alsLesetext({ ...s, anlagen: [...s.anlagen, ...x.weitereAnlagen], texte: {} }, (name) =>
    name === 'kostenuebersicht' ? kostenuebersichtZeilen(x.daten).map((z) => `  ${z.zellen.join(' | ')}`) : [`[${BKA_KATALOG.bloecke[name]?.beschreibung ?? name}]`],
  );
  return text;
}

function anlagenAngaben(x: Entwurf) {
  const s = abrechnungsSchreiben(x.daten, x.vorlage);
  return {
    gesamtaufstellung: s.einstellungen.gesamtaufstellung,
    alle_kostenarten: s.einstellungen.alle_kostenarten,
    einzelabrechnung: s.einstellungen.einzelabrechnung,
    texte: Object.fromEntries(Object.entries(s.texte).filter(([, t]) => t)),
  };
}

/** Setzt das PDF mit den Mitteln des Servers auf dem Briefbogen; ohne Briefbilder wird nichts abgelegt oder versendet */
async function setzePdf(ctx: Kontext, x: Entwurf): Promise<{ bytes: Uint8Array; seiten: number }> {
  if (!ctx.briefMittel) throw new Fachfehler('Abrechnungen lassen sich in dieser Umgebung nicht erzeugen.');
  const mittel = await ctx.briefMittel();
  const { logo, ihk, creditreform } = mittel.bilder;
  if (!logo || !ihk || !creditreform) throw new Fachfehler(BILDER_FEHLEN);
  const aufnahme = mitTextaufnahme(mittel.neuesPdf);
  let pdf: Blob;
  try {
    pdf = nebenkostenAbrechnungSetzen(x.daten, { neuesPdf: aufnahme.neuesPdf, bilder: mittel.bilder }, {
      vorlage: x.vorlage,
      unterzeichner: x.unterzeichner,
      weitereAnlagen: x.weitereAnlagen,
    });
  } catch (e) {
    console.error('[mcp] Abrechnung nicht gesetzt:', e instanceof Error ? e.message : String(e));
    throw new Fachfehler('Die Abrechnung konnte nicht erzeugt werden.');
  }
  return { bytes: new Uint8Array(await pdf.arrayBuffer()), seiten: aufnahme.seiten().length };
}

function base64(bytes: Uint8Array): string {
  let binaer = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binaer += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binaer);
}

/**
 * Nachweis wie saveAbrechnungRecord in Schritt 3: Saldo, Summen, und je Weg pdf_erstellt_am bzw. versandt_am mit den
 * Empfängern. Danach die Anteile je Kostenposition (saveKostenpositionAnteile). Fehler hier ändern nichts daran, dass
 * das PDF entstand bzw. die Mail raus ist — sie kommen als Hinweis zurück, nie als Fehler (sonst würde wiederholt).
 */
async function protokolliere(ctx: Kontext, x: Entwurf, kanal: 'pdf' | 'email', empfaenger?: string[]): Promise<string[]> {
  const hinweise: string[] = [];
  const a = x.abrechnung;
  const jetzt = new Date().toISOString();
  const { error } = await ctx.db.from('nebenkosten_abrechnungen').upsert({
    mietvertrag_id: a.mietvertragId,
    abrechnungsjahr: x.r.jahr,
    saldo: cent(a.saldo),
    vorauszahlungen: cent(a.vorauszahlungenGesamt),
    kosten_gesamt: cent(a.kostenAnteilGesamt),
    erstellt_von: ctx.benutzerId,
    ...(kanal === 'email' ? { versandt_am: jetzt, versandt_an: (empfaenger ?? []).join(', ') } : { pdf_erstellt_am: jetzt }),
  }, { onConflict: 'mietvertrag_id,abrechnungsjahr' });
  if (error) {
    console.error('[mcp] Nachweis der Abrechnung nicht gespeichert:', error.message);
    hinweise.push(
      `${kanal === 'email' ? 'Die Mail ist versendet' : 'Das PDF ist abgelegt'}, der Nachweis (Datum der Mitteilung) wurde aber nicht gespeichert. ` +
        'Bitte Datum und Empfänger notieren und in der App nachtragen — davon hängt die Abrechnungsfrist ab.',
    );
  }
  const plan = kostenpositionAnteile(x.r, x.d.positionen);
  if (plan) {
    const { error: anteilFehler } = await ctx.db.rpc('replace_kostenposition_anteile', {
      p_kostenposition_ids: plan.kostenpositionIds,
      p_anteile: plan.anteile,
    });
    if (anteilFehler) {
      console.error('[mcp] Anteile nicht fortgeschrieben:', anteilFehler.message);
      hinweise.push('Die Anteile je Kostenposition konnten nicht fortgeschrieben werden (die Abrechnung selbst ist davon nicht betroffen).');
    }
  }
  return hinweise;
}

const vorschau: Werkzeug = {
  name: 'bka_abrechnung_vorschau',
  titel: 'Betriebskostenabrechnung eines Mieters ansehen (Vorschau)',
  beschreibung:
    'Entwirft das Schreiben der Betriebskostenabrechnung für einen Vertrag genau wie Schritt 3 der App und speichert ' +
    'nichts: Empfänger und Anschrift (nach Auszug die Nachsendeanschrift), Zeitraum, Kosten je Kostenart mit Schlüssel ' +
    'und Anteil, Vorauszahlungen, Saldo, was nach § 556 Abs. 3 BGB noch gefordert werden darf, der Zahlungsabsatz und ' +
    'die Sperren, dazu das Anschreiben im Wortlaut der aktiven Vorlage (schreibvorlage_* ändert sie). zusatztext, ' +
    'weitere_anlagen und unterzeichner_email gelten nur für dieses Schreiben und müssen beim Ablegen bzw. Versenden ' +
    'gleich übergeben werden. Dem Nutzer zeigen; dann bka_abrechnung_ablegen (PDF für den Postversand) oder ' +
    'bka_abrechnung_versand_vorschau (per E-Mail).',
  eingabe: objekt({
    ...(EINGABE.properties as Record<string, Schema>),
    vorlage_version: { type: 'integer', minimum: 1, maximum: 100_000, description: 'Bestimmte Version der Vorlage, etwa der Entwurf (schreibvorlagen_auflisten); ohne Angabe die aktive' },
  }, PFLICHT),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const x = await entwerfen(e, ctx, e.vorlage_version);
    return {
      ...anzeige(x),
      gesperrt: x.sperren.length > 0,
      sperren: x.sperren,
      ...(x.vorlageFassung.status !== 'aktiv' ? { hinweis_vorlage: `Version ${x.vorlageFassung.version} der Vorlage ist nicht aktiv; abgelegt und versendet wird nur nach der aktiven Fassung.` } : {}),
    };
  },
};

const ablegen: Werkzeug = {
  name: 'bka_abrechnung_ablegen',
  titel: 'Betriebskostenabrechnung erstellen und ablegen',
  beschreibung:
    'Erstellt die Betriebskostenabrechnung eines Vertrags als PDF und legt sie unter Dokumente ab (Kategorie ' +
    'Betriebskostenabrechnung); vermerkt „PDF erstellt“ wie der Download in Schritt 3 und schreibt die Anteile je ' +
    'Kostenposition fort. Versendet nichts und gilt noch nicht als Mitteilung an den Mieter: per Post schicken und den ' +
    'Zugang mit bka_zugang_bestaetigen erfassen, oder per E-Mail mit bka_abrechnung_versand_vorschau. Vorher ' +
    'bka_abrechnung_vorschau zeigen; dieselben Angaben übergeben, dazu die gezeigte Version der Schreibvorlage.',
  eingabe: objekt(
    { ...(EINGABE.properties as Record<string, Schema>), freigegebene_vorlage_version: FREIGEGEBENE_VERSION },
    [...PFLICHT, 'freigegebene_vorlage_version'],
  ),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const x = await entwerfen(e, ctx);
    if (x.sperren.length > 0) throw new Fachfehler(x.sperren.join(' '));
    pruefeFreigegebeneVersion(e.freigegebene_vorlage_version, x.vorlageFassung.version);
    const { bytes, seiten } = await setzePdf(ctx, x);
    const ablage = await legeSchreibenAb(ctx, {
      ordner: 'betriebskostenabrechnungen',
      vertragId: x.abrechnung.mietvertragId as string,
      name: `Betriebskostenabrechnung_${x.r.jahr}`,
      titel: `Betriebskostenabrechnung ${x.r.jahr} (${briefDatum(ctx.heute)})`,
      kategorie: 'Betriebskostenabrechnung',
      pdf: new Blob([bytes], { type: 'application/pdf' }),
    });
    const hinweise = await protokolliere(ctx, x, 'pdf');
    return {
      ok: true,
      dokument_id: ablage.dokumentId,
      dokument_pfad: ablage.pfad,
      dateiname: abrechnungDateiname(x.r.jahr, x.abrechnung.mieterNamen),
      link: await linkZu(ctx, ablage.pfad),
      saldo: cent(x.abrechnung.saldo),
      seiten,
      vorlage_version: x.vorlageFassung.version,
      hinweis:
        'Gespeichert, noch nicht mitgeteilt. Per Post: ausdrucken, versenden und den Zugang mit bka_zugang_bestaetigen ' +
        'erfassen. Per E-Mail: bka_abrechnung_versand_vorschau.',
      ...(hinweise.length > 0 ? { warnungen: hinweise } : {}),
    };
  },
};

const VERSAND_EINGABE = objekt({
  ...(EINGABE.properties as Record<string, Schema>),
  empfaenger: {
    type: 'array',
    items: { type: 'string', maxLength: 200 },
    maxItems: MAX_EMPFAENGER,
    description: 'Adressen aus den Mieterdaten des Vertrags; ohne Angabe alle hinterlegten (alle Vertragspartner, § 556 BGB)',
  },
}, PFLICHT);

async function versandEntwerfen(e: Record<string, unknown>, ctx: Kontext) {
  const x = await entwerfen(e, ctx);
  if (x.sperren.length > 0) throw new Fachfehler(`${x.sperren.join(' ')} Es wird nichts versendet.`);
  const hinterlegt = x.abrechnung.mieterEmails;
  const empfaenger = waehleEmpfaenger(e.empfaenger, hinterlegt, hinterlegt);
  const a = x.abrechnung;
  // Wie der Aufruf in handleSendEmail (Schritt 3)
  const mailDaten: AbrechnungsMailDaten = {
    recipientName: mieterNamenText(a.mieterNamen),
    immobilieAdresse: x.objektAdresse,
    einheitBezeichnung: a.einheitName,
    abrechnungsjahr: x.r.jahr,
    saldo: a.saldo,
    geforderteNachzahlung: a.saldo > 0.01 ? x.forderbar.betrag : 0,
    nachzahlungHinweis: ausschlussText(x.r.jahr, x.forderbar),
  };
  const mailvorlage = await ladeSchreibvorlage(ctx, ABRECHNUNG_MAIL_SCHLUESSEL);
  const { betreff, text } = fachlich(() => abrechnungsMail(mailDaten, mailvorlage.vorlage, ctx.stichtag));
  const anhang = abrechnungsAnhangName(x.r.jahr, mailDaten.recipientName);
  // Über alles, was rausgeht: Empfänger, Mail, Daten des Schreibens (darin Briefdatum, Beträge, Anschrift)
  const code = await freigabeCode({
    art: 'bka',
    tag: ctx.heute,
    vertrag: a.mietvertragId,
    empfaenger,
    betreff,
    text,
    anhang,
    daten: x.daten,
    // Seit 16.12.2026: Wortlaut, Unterzeichner und Anlagen des Schreibens (eine neue Vorlage ändert den Code)
    vorlage: x.vorlageFassung,
    mailvorlage: mailvorlage.kennung,
    unterzeichner: x.unterzeichner.email,
    anlagen: x.weitereAnlagen,
  });
  const bereitsPerMail = x.versand?.versandt_am ?? null;
  return {
    x,
    empfaenger,
    mailDaten,
    mailVorlageVersion: mailvorlage.kennung.version,
    code,
    bereitsPerMail,
    anzeige: {
      ...anzeige(x),
      mail: { an: empfaenger, hinterlegt, betreff, text, anhang, vorlage: mailvorlage.angaben.vorlage },
      hinweise: [
        ...(bereitsPerMail ? [`Diese Abrechnung ging schon am ${briefDatum(berlinerKalendertag(new Date(bereitsPerMail)))} per E-Mail raus.`] : []),
        ...(istLetzterFristtag(x.r.jahr, ctx.stichtag)
          ? ['Heute ist der letzte Tag der Abrechnungsfrist: Eine spät am Abend versandte Mail geht ggf. erst nach Fristende zu.']
          : []),
        'Das PDF entsteht beim Versand neu mit genau diesen Daten; ansehen lässt es sich vorher über bka_abrechnung_ablegen.',
      ],
    },
  };
}

const versandVorschau: Werkzeug = {
  name: 'bka_abrechnung_versand_vorschau',
  titel: 'Betriebskostenabrechnung: Versand ansehen (Vorschau)',
  beschreibung:
    'Zeigt vor dem Versand einer Betriebskostenabrechnung per E-Mail genau, was rausgeht — Empfänger, Betreff, ' +
    'vollständiger Mailtext, Name des Anhangs und die Eckdaten des Schreibens — und sendet nichts. Liefert einen ' +
    'Freigabe-Code. Dem Nutzer alles zeigen und ausdrücklich fragen; erst nach seinem Ja bka_abrechnung_versenden mit ' +
    'denselben Angaben und diesem Code.',
  eingabe: VERSAND_EINGABE,
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const v = await versandEntwerfen(e, ctx);
    return { ...v.anzeige, freigabe_code: v.code };
  },
};

const versenden: Werkzeug = {
  name: 'bka_abrechnung_versenden',
  titel: 'Betriebskostenabrechnung per E-Mail versenden',
  beschreibung:
    'Versendet die Betriebskostenabrechnung eines Vertrags per E-Mail an die Mieter — über send-nebenkostenabrechnung wie ' +
    'Schritt 3 der App — und vermerkt danach den Versand (Mitteilung nach § 556 Abs. 3 BGB) und die Anteile je ' +
    'Kostenposition. Nur mit dem Freigabe-Code aus bka_abrechnung_versand_vorschau und nachdem der Nutzer die gezeigte ' +
    'Mail ausdrücklich freigegeben hat. Ging die Abrechnung schon per Mail raus, nur mit erneut_senden=true.',
  eingabe: objekt({
    ...(VERSAND_EINGABE.properties as Record<string, Schema>),
    freigabe_code: TEXT('Code aus bka_abrechnung_versand_vorschau', 20),
    erneut_senden: { type: 'boolean', description: 'Die Abrechnung ein weiteres Mal senden (nur nach Rückfrage)' },
  }, [...PFLICHT, 'freigabe_code']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'schreiben_versenden');
    const v = await versandEntwerfen(e, ctx);
    pruefeFreigabe(e.freigabe_code, v.code);
    if (v.bereitsPerMail && e.erneut_senden !== true) {
      throw new Fachfehler(
        `Diese Abrechnung ging schon am ${briefDatum(berlinerKalendertag(new Date(v.bereitsPerMail)))} per E-Mail raus. Ein weiteres Mal nur nach Rückfrage mit erneut_senden=true.`,
      );
    }
    const { bytes } = await setzePdf(ctx, v.x);
    const antwort = await rufeFunction(ctx, 'send-nebenkostenabrechnung', {
      ...v.mailDaten,
      recipientEmails: v.empfaenger,
      pdfBase64: base64(bytes),
      mietvertragId: v.x.abrechnung.mietvertragId,
      mailVorlageVersion: v.mailVorlageVersion,
    }, 'send-nebenkostenabrechnung antwortete nicht; ob die Mail zugestellt wurde, ist unklar. Nicht erneut versenden — bitte unter System → Mails in der App nachsehen.');
    if ('fehler' in antwort) throw new Fachfehler(antwort.fehler);
    const d = antwort.daten;
    const angenommen = Array.isArray(d.recipients) ? d.recipients.map(String) : v.empfaenger;
    const abgelehnt = Array.isArray(d.rejected) ? d.rejected.map(String) : [];
    // Hat niemand angenommen, ist nichts mitgeteilt — dann auch kein Versandnachweis (QA 11.12.2026; die Function meldet
    // das heute selbst als Fehler)
    if (angenommen.length === 0) {
      throw new Fachfehler(`Der Mailserver hat alle Empfänger abgelehnt${abgelehnt.length ? `: ${abgelehnt.join(', ')}` : ''}. Die Abrechnung gilt nicht als mitgeteilt — Adresse prüfen oder per Post senden.`);
    }
    // Erst nach dem bestätigten Versand, mit denen, die die Mail angenommen haben (wie protokolliere in Schritt 3)
    const hinweise = await protokolliere(ctx, v.x, 'email', angenommen);
    return {
      ok: true,
      empfaenger: angenommen,
      ...(abgelehnt.length > 0
        ? { abgelehnt, hinweis_abgelehnt: `Der Mailserver hat ${abgelehnt.join(', ')} abgelehnt — diese Mieter erhalten die Abrechnung nicht per E-Mail. Adresse prüfen oder per Post senden.` }
        : {}),
      meldung: `Die Betriebskostenabrechnung ${v.x.r.jahr} ging an ${angenommen.join(', ')}.`,
      ...(hinweise.length > 0 ? { warnungen: hinweise } : {}),
    };
  },
};

export const BKA_SCHREIBEN_WERKZEUGE: Werkzeug[] = [vorschau, ablegen, versandVorschau, versenden];
