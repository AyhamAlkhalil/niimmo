// Kündigung durch den Vermieter über Claude (11.12.2026; Nutzer: „komplett implementieren und zulassen“). Bildet den
// Reiter „Kündigung erstellen“ des TerminationDialog nach (handleManualTermination): Schreiben im Briefbogen, Ablage
// unter Dokumente (Kategorie Kündigung), danach der Vertrag auf „gekündigt“. Prüfung und Vertragsfelder aus
// _shared/vermieterKuendigung.ts — dieselben Funktionen, die der Dialog nutzt.
//
// Zwei Werkzeuge: kuendigung_vorschau (liest nur, Freigabe-Code) und kuendigung_aussprechen (nur mit diesem Code). Die
// Kündigung von Wohnraum braucht die Schriftform (§ 568 Abs. 1 BGB): Versendet wird nichts — das Schreiben geht
// unterschrieben per Bote oder Einschreiben raus. Fristlos wegen Zahlungsverzug bleibt bei der Mahnung (Stufe 3).

import { KUENDIGUNG_SCHLUESSEL } from '../../_shared/kuendigungVorlage.ts';
import { type GewaehlteVorlage, ladeSchreibvorlage, VORLAGE_VERSION } from '../vorlagen.ts';
import { anschriftAngaben } from '../anschriften.ts';
import { anredeAusDatenbank } from '../../_shared/kuendigungsbestaetigung.ts';
import { kuendigungSetzen, type KuendigungPdfData, type KuendigungsTyp } from '../../_shared/kuendigungSchreiben.ts';
import { istIsoTag, mietartFuerFrist, ueberlassungsbeginn, type Mietart } from '../../_shared/kuendigungsfristen.ts';
import { zugangBeiPost } from '../../_shared/mahnungVersand.ts';
import { getVertragsende } from '../../_shared/mietkonto.ts';
import {
  KUENDIGUNGSGRUENDE,
  MIN_BEGRUENDUNG,
  VERMIETER_KUENDIGUNGSTYPEN,
  vermieterKuendigungPruefen,
  vertragsendeDerKuendigung,
  vertragsfelderDerKuendigung,
  type FristVertrag,
  type VermieterKuendigungsTyp,
} from '../../_shared/vermieterKuendigung.ts';
import { anschrift, einheitText } from '../daten.ts';
import { DATUM_FELD, ID, objekt, TEXT, type Schema } from '../eingabe.ts';
import { Fachfehler, genauEine, type Kontext, NUR_ADMIN, schreibfehler, type Werkzeug } from '../werkzeug.ts';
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
} from './schreiben.ts';
import { freigabeCode, pruefeFreigabe } from './versand.ts';

const TYP_TEXT: Record<VermieterKuendigungsTyp, string> = {
  ordentlich: 'ordentliche Kündigung',
  ausserordentlich_mit_frist: 'außerordentliche Kündigung mit gesetzlicher Frist',
  ausserordentlich_fristlos: 'außerordentliche fristlose Kündigung',
};

const SCHRIFTFORM =
  'Die Kündigung wird erst mit dem Zugang beim Mieter wirksam und braucht die Schriftform (§ 568 Abs. 1 BGB): das ' +
  'Schreiben ausdrucken, eigenhändig unterschreiben und per Bote oder Einwurf-Einschreiben zustellen — eine E-Mail ' +
  'genügt nicht. Den Zugang belegen (Botenprotokoll bzw. Sendungsnummer).';

const EINGABE = objekt({
  mietvertrag_id: ID('ID des Mietvertrags'),
  kuendigungstyp: {
    type: 'string',
    enum: VERMIETER_KUENDIGUNGSTYPEN,
    description: 'ordentlich, ausserordentlich_mit_frist (gesetzliche Frist, z. B. nach Tod des Mieters) oder ausserordentlich_fristlos',
  },
  kuendigungsgrund: {
    type: 'string',
    enum: [...KUENDIGUNGSGRUENDE],
    description: 'Stichwort; „Sonstiges“ = sonstiges berechtigtes Interesse. Fristlos wegen Zahlungsverzug nur über die Mahnung (Stufe 3).',
  },
  begruendung: TEXT(
    `Die Gründe im Einzelnen, wie sie im Schreiben stehen: welche Tatsachen, wer, seit wann. Bei Wohnraum Pflicht ` +
      `(§ 573 Abs. 3, § 569 Abs. 4 BGB, mindestens ${MIN_BEGRUENDUNG} Zeichen); nie erfinden, nur was der Nutzer angibt.`,
    8000,
  ),
  zugang_am: DATUM_FELD('Voraussichtlicher Zugang beim Mieter (ab ihm läuft die Frist); ohne Angabe Briefdatum + 3 Tage wie bei der Post'),
  kuendigungsdatum: DATUM_FELD('Zu welchem Tag gekündigt wird; ohne Angabe das früheste zulässige Ende (fristlos: heute)'),
  auszugsdatum: DATUM_FELD('Räumung bis (fristlos) bzw. Rückgabe; ohne Angabe das Kündigungsdatum'),
  abweichende_frist: {
    type: 'boolean',
    description: 'Nur Gewerbe, Garage, Stellplatz: Der Vertrag sieht eine andere Frist vor als § 580a BGB (nur nach ausdrücklicher Rückfrage)',
  },
  mietsache: TEXT('Bezeichnung der Mietsache im Schreiben; ohne Angabe aus der Einheit (Art, Lage, Zimmer, Fläche)', 200),
  freitext: TEXT('Ersetzt den Standardtext vollständig (Absätze durch Leerzeilen getrennt); die Gründe stehen trotzdem im Schreiben', 8000),
  bemerkungen: TEXT('Ergänzende Hinweise am Ende des Schreibens', 2000),
  ...EMPFAENGER_FELDER,
}, ['mietvertrag_id', 'kuendigungstyp', 'kuendigungsgrund']);

interface FristFelder {
  vertrag_datum: string | null;
  start_datum: string | null;
  uebergabe_datum: string | null;
  vertragsart: string | null;
  kuendigungsverzicht_bis: string | null;
}

interface Entwurf {
  vertragId: string;
  /** Status beim Entwurf — das Update greift nur, solange er unverändert ist */
  status: string | null;
  typ: VermieterKuendigungsTyp;
  kuendigungsdatum: string;
  vertragsende: string;
  daten: KuendigungPdfData;
  sperre: string | null;
  code: string;
  vorlage: GewaehlteVorlage;
  eckdaten: Record<string, unknown>;
}

const text = (wert: unknown): string => (typeof wert === 'string' ? wert.trim() : '');

async function entwerfen(e: Record<string, unknown>, ctx: Kontext, vorlageVersion?: unknown): Promise<Entwurf> {
  const akte = await ladeVertragsakte(ctx, e.mietvertrag_id as string);
  const v = akte.vertrag;
  // Strenger als der Dialog: Ein gekündigter oder beendeter Vertrag wird hier nicht noch einmal gekündigt
  if (v.status === 'beendet') throw new Fachfehler('Der Vertrag ist schon beendet.');
  const bisherigesEnde = getVertragsende(v);
  if (v.status === 'gekuendigt' || bisherigesEnde || v.raeumungsfrist_bis) {
    throw new Fachfehler(
      `Der Vertrag ist schon gekündigt${bisherigesEnde ? ` (Ende ${briefDatum(bisherigesEnde)})` : ''}` +
        `${v.raeumungsfrist_bis ? `, Räumungsfrist bis ${briefDatum(v.raeumungsfrist_bis)}` : ''}. Eine weitere Kündigung bitte in der App aussprechen.`,
    );
  }
  const f = genauEine<FristFelder>(
    await ctx.db.from('mietvertrag').select('vertrag_datum, start_datum, uebergabe_datum, vertragsart, kuendigungsverzicht_bis').eq('id', v.id).maybeSingle(),
    'Mietvertrag',
  );
  // „begründet durch den Mietvertrag vom …“ meint den Abschluss, nicht den Mietbeginn (wie der Dialog)
  const vertragVom = f.vertrag_datum || f.start_datum;
  if (!vertragVom) throw new Fachfehler('Am Vertrag fehlen Vertragsdatum und Mietbeginn — das Schreiben nennt den Mietvertrag vom … Bitte zuerst eintragen.');
  const mietart: Mietart = mietartFuerFrist(f.vertragsart, akte.einheit?.einheitentyp);
  const fristVertrag: FristVertrag = { mietart, ueberlassenAm: ueberlassungsbeginn(f), verzichtBis: f.kuendigungsverzicht_bis };

  const typ = e.kuendigungstyp as VermieterKuendigungsTyp;
  const grund = e.kuendigungsgrund as string;
  const begruendung = text(e.begruendung);
  const zugang = typeof e.zugang_am === 'string' ? e.zugang_am : zugangBeiPost(ctx.heute);
  const eingabe = {
    typ,
    grund,
    begruendung,
    kuendigungsdatum: '',
    auszugsdatum: '',
    zugang,
    abweichendeFrist: e.abweichende_frist === true,
  };
  // Ohne Angabe das früheste zulässige Ende, wie die Vorbelegung im Dialog (folgtVorgabe); fristlos der heutige Tag
  const vorgabe = typ === 'ausserordentlich_fristlos' ? ctx.heute : vermieterKuendigungPruefen(eingabe, fristVertrag, ctx.heute).frist?.fruehestesEnde ?? '';
  const kuendigungsdatum = typeof e.kuendigungsdatum === 'string' ? e.kuendigungsdatum : vorgabe;
  const auszugsdatum = typeof e.auszugsdatum === 'string' ? e.auszugsdatum : '';
  const pruefung = vermieterKuendigungPruefen({ ...eingabe, kuendigungsdatum, auszugsdatum }, fristVertrag, ctx.heute);
  let sperre = pruefung.sperre;
  if (!sperre && v.start_datum && kuendigungsdatum < v.start_datum) sperre = 'Das Kündigungsdatum liegt vor dem Mietbeginn.';
  if (!sperre && typ === 'ausserordentlich_fristlos' && kuendigungsdatum < ctx.heute) {
    sperre = 'Eine fristlose Kündigung wirkt mit dem Zugang — das Kündigungsdatum darf nicht in der Vergangenheit liegen.';
  }

  const empfaenger = briefempfaenger(akte, e);
  const unterzeichner = await ladeUnterzeichner(ctx, e.unterzeichner_email);
  const mietsache = text(e.mietsache) || einheitText(akte.einheit);
  const ausz = auszugsdatum || kuendigungsdatum;
  const daten: KuendigungPdfData = {
    anrede: empfaenger.anrede,
    mieterName: empfaenger.name,
    mieterNachname: empfaenger.mieter[0]?.nachname ?? '',
    mieter: empfaenger.mieter,
    mieterAdresse: empfaenger.strasse,
    mieterPlzOrt: empfaenger.plzOrt,
    anschriftZeilen: empfaenger.zeilen,
    einheitBezeichnung: mietsache,
    immobilieAdresse: akte.immobilie ? anschrift(akte.immobilie) : '',
    vertragStart: briefDatum(vertragVom),
    vertragsart: f.vertragsart,
    einheitentyp: akte.einheit?.einheitentyp ?? null,
    kuendigungsdatum: istIsoTag(kuendigungsdatum) ? briefDatum(kuendigungsdatum) : 'TT.MM.JJJJ',
    kuendigungsgrund: grund,
    begruendung: begruendung || undefined,
    mietart,
    kuendigungstyp: typ as KuendigungsTyp,
    datum: briefDatum(ctx.heute),
    auszugsdatum: istIsoTag(ausz) ? briefDatum(ausz) : 'TT.MM.JJJJ',
    freitext: text(e.freitext) ? (e.freitext as string) : undefined,
    bemerkungen: text(e.bemerkungen) || undefined,
    unterzeichner,
  };
  const vertragsende = istIsoTag(kuendigungsdatum) ? vertragsendeDerKuendigung(typ, kuendigungsdatum, auszugsdatum) : '';
  const felderOhneZeit = istIsoTag(vertragsende)
    ? (({ aktualisiert_am: _zeit, ...rest }) => rest)(vertragsfelderDerKuendigung(typ, vertragsende))
    : null;
  // Mit Fassung der Vorlage: Ändert sich der Wortlaut nach der Vorschau, gilt der Code nicht mehr (19.12.2026)
  const vorlage = await ladeSchreibvorlage(ctx, KUENDIGUNG_SCHLUESSEL, vorlageVersion);
  const code = await freigabeCode({ art: 'vermieterkuendigung', tag: ctx.heute, vertrag: v.id, daten, felder: felderOhneZeit, vorlage: vorlage.kennung });
  const frist = pruefung.frist;
  return {
    vertragId: v.id,
    status: v.status,
    typ,
    kuendigungsdatum,
    vertragsende,
    daten,
    sperre,
    code,
    vorlage,
    eckdaten: {
      mietvertrag_id: v.id,
      art: TYP_TEXT[typ],
      mietart,
      kuendigungsgrund: grund,
      zugang_voraussichtlich: typ === 'ausserordentlich_fristlos' ? null : istIsoTag(zugang) ? briefDatum(zugang) : zugang,
      kuendigungsdatum: daten.kuendigungsdatum,
      ...(typ === 'ausserordentlich_fristlos' ? { raeumung_bis: daten.auszugsdatum } : { rueckgabe_bis: daten.auszugsdatum }),
      fristpruefung: frist
        ? {
            fruehestes_ende: briefDatum(frist.fruehestesEnde),
            rechtsgrundlage: frist.rechtsgrundlage,
            erlaeuterung: frist.erlaeuterung,
            ...(pruefung.pruefung?.meldung ? { meldung: pruefung.pruefung.meldung } : {}),
          }
        : null,
      folgen_am_vertrag: felderOhneZeit
        ? typ === 'ausserordentlich_fristlos'
          ? `Status „gekündigt“, Räumungsfrist bis ${briefDatum(vertragsende)}. Das Vertragsende wird erst mit der Rückgabe eingetragen; bis dahin läuft die Miete als Nutzungsentschädigung weiter (§ 546a BGB).`
          : `Status „gekündigt“, Vertragsende ${briefDatum(vertragsende)} (letzter Monat anteilig).`
        : null,
      unterzeichner: unterzeichner.unterschrift,
      ...anschriftAngaben(empfaenger.wahl),
      anrede: empfaenger.anrede || (empfaenger.mieter.length > 1 ? 'alle Mieter beim Namen' : 'neutral beim Namen'),
      ...(akte.mieter.length === 1 && !e.anrede && anredeAusDatenbank(akte.mieter[0]?.anrede) === 'ohne'
        ? { hinweis_anrede: 'Am Mieter ist keine Anrede hinterlegt — mit anrede Herr/Frau setzen, falls gewünscht.' }
        : {}),
    },
  };
}

const vorschau: Werkzeug = {
  name: 'kuendigung_vorschau',
  titel: 'Kündigung durch den Vermieter ansehen (Vorschau)',
  beschreibung:
    'Entwirft eine Kündigung des Mietvertrags durch den Vermieter wie der Kündigungsdialog der App und ändert nichts: ' +
    'Fristprüfung ab dem voraussichtlichen Zugang (§ 573c BGB mit Verlängerung nach Überlassungsdauer, § 580a, ' +
    'Kündigungsverzicht), Pflicht zu ausgeführten Gründen bei Wohnraum, Folgen am Vertrag und den Text, wie er gedruckt ' +
    'wird. Liefert einen Freigabe-Code. Dem Nutzer alles zeigen — Gründe nie selbst ausdenken — und ausdrücklich fragen; ' +
    'erst nach seinem Ja kuendigung_aussprechen mit denselben Angaben und diesem Code. Fristlos wegen Zahlungsverzug ' +
    'nur über die Mahnung (Stufe 3). Für eine Kündigung des Mieters kuendigung_erfassen.',
  eingabe: objekt({ ...(EINGABE.properties as Record<string, Schema>), vorlage_version: VORLAGE_VERSION }, EINGABE.required ?? []),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const x = await entwerfen(e, ctx, e.vorlage_version);
    const satz = await setzeSchreiben(ctx, kuendigungSetzen, x.daten, x.vorlage.vorlage);
    return {
      ...x.eckdaten,
      gesperrt: !!x.sperre,
      ...x.vorlage.angaben,
      // Ausgesprochen wird nur nach der aktiven Fassung — für einen Entwurf der Vorlage gibt es keinen Code
      ...(x.sperre ? { sperre: x.sperre } : x.vorlage.aktiv ? { freigabe_code: x.code } : {}),
      brieftext: satz.seiten,
      seiten: satz.seiten.length,
      zustellung: SCHRIFTFORM,
      ...(satz.bilderVollstaendig ? {} : { hinweis_briefbogen: BILDER_FEHLEN }),
    };
  },
};

const aussprechen: Werkzeug = {
  name: 'kuendigung_aussprechen',
  titel: 'Kündigung durch den Vermieter aussprechen',
  beschreibung:
    'Erstellt das Kündigungsschreiben, legt es unter Dokumente ab (Kategorie Kündigung) und setzt den Vertrag auf ' +
    '„gekündigt“ — mit Frist samt Vertragsende, fristlos mit Räumungsfrist (das Vertragsende folgt mit der Rückgabe). ' +
    'Wie „Kündigung aussprechen“ im Dialog der App. Nur mit dem Freigabe-Code aus kuendigung_vorschau und nachdem der ' +
    'Nutzer Schreiben und Folgen ausdrücklich freigegeben hat. Versendet nichts: Das Schreiben muss unterschrieben per ' +
    'Bote oder Einschreiben zugehen (§ 568 BGB).',
  eingabe: objekt({
    ...(EINGABE.properties as Record<string, Schema>),
    freigabe_code: TEXT('Code aus kuendigung_vorschau', 20),
  }, ['mietvertrag_id', 'kuendigungstyp', 'kuendigungsgrund', 'freigabe_code']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    const x = await entwerfen(e, ctx);
    if (x.sperre) throw new Fachfehler(`${x.sperre} Es wurde nichts gekündigt.`);
    pruefeFreigabe(e.freigabe_code, x.code);
    const satz = await setzeSchreiben(ctx, kuendigungSetzen, x.daten, x.vorlage.vorlage);
    if (!satz.bilderVollstaendig) throw new Fachfehler(BILDER_FEHLEN);
    // TerminationDialog.tsx (handleManualTermination): Schreiben ablegen, dann der Vertrag; scheitert der Vertrag,
    // verschwindet das Schreiben wieder (ohne Kündigung gehört es nirgends hin)
    const ablage = await legeSchreibenAb(ctx, {
      ordner: 'kuendigungen',
      vertragId: x.vertragId,
      name: 'Kuendigung',
      titel: `Kündigungsschreiben ${titelDatum(x.kuendigungsdatum)}`,
      kategorie: 'Kündigung',
      hochgeladenAm: x.kuendigungsdatum,
      pdf: satz.pdf,
    });
    const felder = vertragsfelderDerKuendigung(x.typ, x.vertragsende);
    // Nur, solange der Vertrag ungekündigt ist wie beim Entwurf (Review 11.12.2026): Setzt dazwischen etwa Mahnstufe 3
    // eine Räumungsfrist, überschriebe das Update sie sonst
    const { data, error } = await ctx.db.from('mietvertrag').update(felder)
      .eq('id', x.vertragId)
      .eq('status', x.status)
      .is('raeumungsfrist_bis', null)
      .is('ende_datum', null)
      .is('kuendigungsdatum', null)
      .select('id, status');
    if (error || !data || data.length === 0) {
      const rest = await ablage.entfernen();
      if (error) {
        const fehler = schreibfehler(error, 'Vertrag kündigen');
        throw new Fachfehler(`${fehler.message} Es wurde nichts gekündigt.${rest ? ` ${rest}` : ''}`);
      }
      throw new Fachfehler(`Der Vertrag wurde nicht geändert (inzwischen anderweitig geändert, keine Berechtigung oder nicht gefunden). Es wurde nichts gekündigt.${rest ? ` ${rest}` : ''}`);
    }
    const fristlos = x.typ === 'ausserordentlich_fristlos';
    return {
      ok: true,
      ...x.vorlage.angaben,
      mietvertrag_id: x.vertragId,
      status: data[0].status,
      ...(fristlos ? { raeumungsfrist_bis: x.vertragsende } : { vertragsende: x.vertragsende }),
      dokument_id: ablage.dokumentId,
      dokument_pfad: ablage.pfad,
      link: await linkZu(ctx, ablage.pfad),
      meldung: fristlos
        ? `Gekündigt, Räumungsfrist bis ${briefDatum(x.vertragsende)}. Das Vertragsende mit der Rückgabe eintragen; bis dahin läuft die Nutzungsentschädigung weiter.`
        : `Gekündigt zum ${briefDatum(x.vertragsende)}.`,
      zustellung: SCHRIFTFORM,
    };
  },
};

export const KUENDIGUNG_WERKZEUGE: Werkzeug[] = [vorschau, aussprechen];
