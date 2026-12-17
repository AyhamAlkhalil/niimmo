// Betriebskosten für Claude (04.12.2026, Kundenwunsch „Nebenkosten alle extrem detailliert auswerten“).
//
// Lesen: Kostenarten, Kostenpositionen, offene Ausgaben, die Abrechnung je Mieter und Leerstand sowie eine Auswertung
// über Jahre und Objekte. Gerechnet wird ausschließlich mit _shared/nebenkostenAbrechnung.ts — derselben Funktion, die
// Schritt 3 der App aufruft. Die Daten werden geladen wie dort (NebenkostenStep3Abrechnung.tsx, useNebenkostenDaten.ts).
// Mailadressen und Nachsendeanschriften der Mieter gibt der Server hier nicht heraus.

import { ladeKorrespondenzanschriften } from '../anschriften.ts';
import type { Korrespondenzanschrift } from '../../_shared/korrespondenzanschrift.ts';
import { ID, objekt, type Schema } from '../eingabe.ts';
import { alleZeilen, cent, ergebnis, Fachfehler, genauEine, type Kontext, NUR_ADMIN, ohneIban, type Werkzeug } from '../werkzeug.ts';
import {
  berechneNebenkostenabrechnung,
  kategorieDerKostenart,
  type AbrechnungsEingabe,
  type KostenpositionFuerAbrechnung,
  type NebenkostenAbrechnung,
  type VertragFuerAbrechnung,
} from '../../_shared/nebenkostenAbrechnung.ts';
import {
  abrechnungsfristEnde,
  istAbrechnungsjahrAbgelaufen,
  kostenAnteilImZeitraum,
  parseDatum,
  tagText,
  type BetriebskostenAenderung,
} from '../../_shared/nebenkostenBerechnung.ts';
import { findeKategorieNachName, kategorieAusKiVorschlag } from '../../_shared/nebenkostenKategorien.ts';
import { istNochOffen, istZuordenbareZahlung, kostenbetragAusZahlung } from '../../_shared/nebenkostenGutschrift.ts';
import { mitteilungsstand, forderbareNachzahlung, type AbrechnungsMitteilung } from '../../_shared/nebenkostenFrist.ts';
import type { VerbrauchsErfassung } from '../../_shared/nebenkostenVerbrauch.ts';
import type { FestgestellteVorauszahlung, MietkontoForderung } from '../../_shared/nebenkostenVorauszahlungPruefung.ts';

export const JAHR = (description: string): Schema => ({ type: 'integer', minimum: 2000, maximum: 2100, description });

/** Nebenkostenart mit dem Schlüssel, nach dem die Abrechnung sie tatsächlich verteilt */
export interface ArtZeile {
  id: string;
  name: string;
  verteilerschluessel_art: string | null;
  ist_umlagefaehig: boolean | null;
}

export interface PositionZeile extends KostenpositionFuerAbrechnung {
  id: string;
  zahlung_id: string | null;
  nebenkostenart_id: string | null;
  bezeichnung: string | null;
  quelle: string | null;
  erstellt_von?: string | null;
  nebenkostenart: (ArtZeile & { id: string }) | null;
}

export type VersandZeile = AbrechnungsMitteilung & { mietvertrag_id: string; abrechnungsjahr: number; kosten_gesamt?: number | string | null; vorauszahlungen?: number | string | null };

/** Alles, was die Abrechnung eines Objekts braucht, für mehrere Jahre auf einmal geladen */
export interface ObjektDaten {
  objekt: { id: string; name: string | null; adresse: string | null; strasse: string | null; hausnummer: string | null; plz: string | null; ort: string | null };
  einheiten: { id: string; zaehler: string | number | null; qm: number | null; einheitentyp: string | null }[];
  vertraege: VertragFuerAbrechnung[];
  positionen: PositionZeile[];
  verbrauch: (VerbrauchsErfassung & { abrechnungsjahr: number })[];
  verlauf: (BetriebskostenAenderung & { mietvertrag_id: string })[];
  mietkonto: MietkontoForderung[];
  festgestellt: FestgestellteVorauszahlung[];
  erhoehungen: { mietvertrag_id: string; wirksam_ab: string; alte_kaltmiete: number | string }[];
  versand: VersandZeile[];
  /** Nur mit `kontakt`: Korrespondenzanschriften der Mieter (17.12.2026) — wohin das Schreiben geht */
  korrespondenzanschriften?: Korrespondenzanschrift[];
}

const MIETER_SPALTEN = 'mieter:mieter_id(vorname, nachname)';
/** Nur für das Schreiben und den Versand der Abrechnung (bkaSchreiben.ts, 11.12.2026): Adressen wie Schritt 3 */
const MIETER_SPALTEN_KONTAKT = 'mieter:mieter_id(id, vorname, nachname, hauptmail, weitere_mails)';

/**
 * Lädt die Daten eines Objekts für die Jahre `jahre` — dieselben Tabellen und Filter wie Schritt 3. Wachsende Tabellen
 * seitenweise (alleZeilen). Mailadressen und Nachsendeanschrift nur mit `kontakt` (Schreiben und Versand der
 * Abrechnung, bkaSchreiben.ts); die Auswertungen hier geben sie nie heraus.
 */
export async function ladeObjektDaten(
  ctx: Kontext,
  immobilieId: string,
  jahre: readonly number[],
  optionen: { kontakt?: boolean } = {},
): Promise<ObjektDaten> {
  const objektZeile = genauEine<ObjektDaten['objekt']>(
    await ctx.db.from('immobilien').select('id, name, adresse, strasse, hausnummer, plz, ort').eq('id', immobilieId).maybeSingle(),
    'Objekt',
  );
  const einheiten = await alleZeilen<ObjektDaten['einheiten'][number]>(
    (von, bis) => ctx.db.from('einheiten').select('id, zaehler, qm, einheitentyp').eq('immobilie_id', immobilieId).order('id').range(von, bis),
    'Einheiten',
  );
  const einheitIds = einheiten.map((e) => e.id);
  const vertraege = einheitIds.length === 0 ? [] : await alleZeilen<VertragFuerAbrechnung>(
    (von, bis) =>
      ctx.db
        .from('mietvertrag')
        .select(
          optionen.kontakt
            ? `id, einheit_id, kaltmiete, letzte_mieterhoehung_am, betriebskosten, start_datum, ende_datum, kuendigungsdatum,
           anzahl_personen, neue_anschrift, betriebskosten_modus, betriebskosten_positionen, mietvertrag_mieter(${MIETER_SPALTEN_KONTAKT})`
            : `id, einheit_id, kaltmiete, letzte_mieterhoehung_am, betriebskosten, start_datum, ende_datum, kuendigungsdatum,
           anzahl_personen, betriebskosten_modus, betriebskosten_positionen, mietvertrag_mieter(${MIETER_SPALTEN})`,
        )
        .in('einheit_id', einheitIds)
        .order('id')
        .range(von, bis),
    'Mietverträge',
  );
  const vertragIds = vertraege.map((v) => v.id);
  const erstes = `${Math.min(...jahre)}-01-01`;
  const letztes = `${Math.max(...jahre)}-12-01`;
  const nurMitVertraegen = <T>(abfrage: () => Promise<T[]>) => (vertragIds.length === 0 ? Promise.resolve([] as T[]) : abfrage());

  const [positionen, verbrauch, verlauf, mietkonto, festgestellt, erhoehungen, versand] = await Promise.all([
    alleZeilen<PositionZeile>(
      (von, bis) =>
        ctx.db
          .from('kostenpositionen')
          .select(
            'id, zahlung_id, nebenkostenart_id, bezeichnung, quelle, erstellt_von, gesamtbetrag, zeitraum_von, zeitraum_bis, ist_umlagefaehig, ' +
              'nebenkostenart:nebenkostenart_id(id, name, verteilerschluessel_art, ist_umlagefaehig)',
          )
          .eq('immobilie_id', immobilieId)
          .order('zeitraum_von', { ascending: false })
          .order('id')
          .range(von, bis),
      'Kostenpositionen',
    ),
    alleZeilen<ObjektDaten['verbrauch'][number]>(
      (von, bis) =>
        ctx.db
          .from('nebenkosten_verbrauch')
          .select('kategorie, einheit_id, mietvertrag_id, zeitraum_von, zeitraum_bis, verbrauch, abrechnungsjahr')
          .eq('immobilie_id', immobilieId)
          .in('abrechnungsjahr', [...jahre])
          .order('id')
          .range(von, bis),
      'Erfasster Verbrauch',
    ),
    nurMitVertraegen(() =>
      alleZeilen<ObjektDaten['verlauf'][number]>(
        (von, bis) =>
          ctx.db
            .from('betriebskosten_verlauf')
            .select('mietvertrag_id, gueltig_ab, betriebskosten_alt, betriebskosten_neu, created_at')
            .in('mietvertrag_id', vertragIds)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(von, bis),
        'Verlauf der Vorauszahlungen',
      ),
    ),
    nurMitVertraegen(() =>
      alleZeilen<MietkontoForderung>(
        (von, bis) =>
          ctx.db
            .from('mietforderungen')
            .select('id, mietvertrag_id, sollmonat, sollbetrag, typ, ruecklastschrift_am')
            .in('mietvertrag_id', vertragIds)
            .gte('sollmonat', erstes)
            .lte('sollmonat', letztes)
            .order('id', { ascending: true })
            .range(von, bis),
        'Monatsmieten',
      ),
    ),
    nurMitVertraegen(() =>
      alleZeilen<FestgestellteVorauszahlung>(
        (von, bis) =>
          ctx.db
            .from('betriebskosten_vorauszahlung_monate')
            .select('id, mietvertrag_id, monat, betrag')
            .in('mietvertrag_id', vertragIds)
            .gte('monat', erstes)
            .lte('monat', letztes)
            .order('id', { ascending: true })
            .range(von, bis),
        'Festgestellte Vorauszahlungen',
      ),
    ),
    nurMitVertraegen(() =>
      alleZeilen<ObjektDaten['erhoehungen'][number]>(
        (von, bis) =>
          ctx.db
            .from('mieterhoehungen')
            .select('id, mietvertrag_id, wirksam_ab, alte_kaltmiete')
            .in('mietvertrag_id', vertragIds)
            .eq('status', 'wirksam')
            .order('id', { ascending: true })
            .range(von, bis),
        'Mieterhöhungen',
      ),
    ),
    nurMitVertraegen(() =>
      alleZeilen<VersandZeile>(
        (von, bis) =>
          ctx.db
            .from('nebenkosten_abrechnungen')
            .select(
              'mietvertrag_id, abrechnungsjahr, saldo, kosten_gesamt, vorauszahlungen, versandt_am, pdf_erstellt_am, post_zugestellt_am, erstmals_mitgeteilt_am, fristgerechter_saldo',
            )
            .in('mietvertrag_id', vertragIds)
            .in('abrechnungsjahr', [...jahre])
            .order('id')
            .range(von, bis),
        'Abrechnungen',
      ),
    ),
  ]);

  // Wohin das Schreiben geht (17.12.2026): nur für Schreiben und Versand, wie die Mailadressen
  const korrespondenzanschriften = optionen.kontakt
    ? await ladeKorrespondenzanschriften(
        ctx,
        vertraege.flatMap((v) => (v.mietvertrag_mieter ?? []).map((mm) => mm.mieter?.id ?? '')).filter(Boolean),
      )
    : undefined;

  return {
    objekt: objektZeile,
    // Fläche als Zahl: Ein Text würde in den Bezugsgrößen verkettet statt addiert
    einheiten: einheiten.map((e) => ({ ...e, qm: e.qm === null || e.qm === undefined ? null : Number(e.qm) })),
    vertraege,
    positionen: positionen.map((p) => ({ ...p, gesamtbetrag: Number(p.gesamtbetrag) || 0 })),
    verbrauch,
    verlauf,
    mietkonto,
    festgestellt,
    erhoehungen,
    versand,
    korrespondenzanschriften,
  };
}

/** Eingabe der Abrechnung für ein Jahr: Mietkonto und Feststellungen auf das Jahr begrenzt wie in Schritt 3 */
export function eingabeFuerJahr(d: ObjektDaten, jahr: number, heute: Date): AbrechnungsEingabe {
  const von = `${jahr}-01-01`;
  const bis = `${jahr}-12-01`;
  return {
    jahr,
    objekt: d.objekt,
    einheiten: d.einheiten,
    vertraege: d.vertraege,
    kostenpositionen: d.positionen,
    verbrauch: d.verbrauch.filter((v) => v.abrechnungsjahr === jahr),
    verlauf: d.verlauf,
    mietkonto: d.mietkonto.filter((f) => f.sollmonat >= von && f.sollmonat <= bis),
    festgestellt: d.festgestellt.filter((f) => f.monat >= von && f.monat <= bis),
    erhoehungen: d.erhoehungen,
    korrespondenzanschriften: d.korrespondenzanschriften,
    heute,
  };
}

/** Kostenart einer Nebenkostenart für die Ausgabe: BetrKV-Nummer, Kategorie und der Schlüssel der Abrechnung */
export function kostenartAusgabe(art: ArtZeile | null) {
  if (!art) return null;
  const k = kategorieDerKostenart(art);
  return {
    nebenkostenart_id: art.id,
    name: art.name,
    kategorie: k.kategorieId,
    betrkv_nummer: k.kategorie?.betrkvNummer ?? null,
    schluessel: k.schluessel,
    umlagefaehig: art.ist_umlagefaehig !== false,
  };
}

const SCHLUESSEL_TEXT: Record<string, string> = {
  qm: 'nach Wohnfläche',
  personen: 'nach Personentagen',
  gleich: 'je Einheit gleich',
  verbrauch: 'nach erfasstem Verbrauch',
  alleinnutzung: 'Alleinnutzung (einziger Vertrag ohne Personenzahl)',
};

/** Die Abrechnung eines Jahres als Antwort für Claude — Zahlen auf Cent, ohne Kontaktdaten */
export function abrechnungAusgabe(r: NebenkostenAbrechnung, versand: readonly VersandZeile[], heute: Date) {
  const kostenarten = [...r.kostenProKategorie.values()].map((k) => ({
    kategorie: k.kategorieId,
    name: k.name,
    betrkv_nummer: k.betrkvNummer ?? null,
    schluessel: k.schluessel,
    schluessel_text: SCHLUESSEL_TEXT[k.schluessel] ?? 'unbekannter Altschlüssel (wie Wohnfläche gerechnet)',
    kosten: cent(k.total),
    darin_gutschriften: cent(k.gutschriften),
  }));
  const zeilen = r.abrechnungen.map((a) => {
    const v = a.mietvertragId ? versand.find((z) => z.mietvertrag_id === a.mietvertragId && z.abrechnungsjahr === r.jahr) ?? null : null;
    const stand = mitteilungsstand(r.jahr, v);
    const forderbar = a.isLeerstand || a.ohneAbrechnung ? null : forderbareNachzahlung(r.jahr, a.saldo, stand, heute);
    return {
      art: a.isLeerstand ? 'leerstand' : a.ohneAbrechnung ? `ohne_abrechnung_${a.ohneAbrechnung}` : 'mieter',
      mietvertrag_id: a.mietvertragId,
      einheit_id: a.einheitId,
      einheit: a.einheitName,
      mieter: a.isLeerstand ? null : a.mieterNamen,
      von: tagText(a.periode.von),
      bis: tagText(a.periode.bis),
      tage: a.periode.tage,
      flaeche_qm: a.periode.qm,
      personen: a.isLeerstand ? null : a.periode.personenGepflegt ? a.periode.personen : null,
      kosten: a.kostenDetails.map((d) => ({
        betrkv_nummer: d.betrkvNummer ?? null,
        kostenart: d.kategorieName,
        kosten_gesamt: cent(d.gesamtKosten),
        schluessel: d.verteilerschluessel,
        bezug_gesamt: d.einheitenGesamt ?? null,
        bezug_anteilig: d.ihreEinheiten ?? null,
        anteil_prozent: Math.round(d.anteilProzent * 10_000) / 10_000,
        betrag: cent(d.anteilBetrag),
      })),
      kostenanteil: cent(a.kostenAnteilGesamt),
      nicht_umgelegt_laut_vertrag: cent(a.nichtUmgelegt),
      vorauszahlung_monatlich: cent(a.monatlicheVorauszahlung),
      vorauszahlungen: cent(a.vorauszahlungenGesamt),
      vorauszahlung_monate: Math.round(a.anzahlMonate * 100) / 100,
      saldo: a.isLeerstand || a.ohneAbrechnung ? null : cent(a.saldo),
      saldo_text: a.isLeerstand || a.ohneAbrechnung ? null : a.saldo > 0.005 ? 'Nachzahlung' : a.saldo < -0.005 ? 'Guthaben' : 'ausgeglichen',
      vorauszahlung_ungeklaert: a.vorauszahlungUngeklaert.map((m) => ({ monat: m.monat, mietkonto: m.mietkonto, kaltmiete: m.kaltmiete, angesetzt: m.vorauszahlung, status: m.status })),
      versand: v
        ? { pdf_erstellt_am: v.pdf_erstellt_am ?? null, versandt_am: v.versandt_am ?? null, post_zugestellt_am: v.post_zugestellt_am ?? null, erstmals_mitgeteilt_am: v.erstmals_mitgeteilt_am ?? null }
        : null,
      forderbare_nachzahlung: forderbar ? { betrag: cent(forderbar.betrag), grund: forderbar.grund ?? null } : null,
    };
  });
  const mieter = r.abrechnungen.filter((a) => !a.isLeerstand && !a.ohneAbrechnung);
  return {
    jahr: r.jahr,
    zeitraum: { von: tagText(r.von), bis: tagText(r.bis), tage: r.gesamtTage },
    abrechenbar: r.sperrgruende.length === 0,
    sperrgruende: r.sperrgruende,
    // § 556 Abs. 3 BGB: Ablauf des 31.12. des Folgejahres (abrechnungsfristEnde)
    frist_ende: `${r.jahr + 1}-12-31`,
    frist_abgelaufen: heute > abrechnungsfristEnde(r.jahr),
    bezugsgroessen: {
      wohnflaeche_qm: r.bezugsgroessen.qm,
      einheiten: r.bezugsgroessen.einheiten,
      personentage: r.bezugsgroessen.personentage,
      darin_leerstand_personentage: r.bezugsgroessen.leerstandPersonentage,
    },
    kosten_umlagefaehig: cent(r.gesamtkostenUmlagefaehig),
    kostenarten,
    hinweise: [
      ...r.negativeKostenarten.map((k) => `${k.name}: Gutschriften (${cent(k.total)} €) übersteigen die Kosten — nicht umgelegt.`),
      ...(r.ohneKostenart.length > 0
        ? [`${r.ohneKostenart.length} umlagefähige Position(en) ohne Kostenart (Kosten ${cent(r.ohneKostenartKosten)} €, Gutschriften ${cent(r.ohneKostenartGutschriften)} €) werden nicht umgelegt.`]
        : []),
      ...r.unklareSchluessel.map((k) => `${k.name}: Altschlüssel „${k.schluessel}“ ohne Datengrundlage, wie Wohnfläche gerechnet.`),
      ...(r.gesamtkostenUmlagefaehig > 0 ? [] : ['Für dieses Jahr sind keine umlagefähigen Kosten erfasst — jeder Saldo wäre die volle Vorauszahlung als Guthaben.']),
    ],
    summen: {
      // Bei gesperrter Abrechnung wären Salden Scheinwerte; die Zeilen zeigen sie mit dem Sperrhinweis oben
      nachzahlungen: r.sperrgruende.length === 0 ? cent(mieter.filter((a) => a.saldo > 0.01).reduce((s, a) => s + a.saldo, 0)) : null,
      guthaben: r.sperrgruende.length === 0 ? cent(mieter.filter((a) => a.saldo < -0.01).reduce((s, a) => s - a.saldo, 0)) : null,
      leerstand_traegt_vermieter: cent(r.abrechnungen.filter((a) => a.isLeerstand).reduce((s, a) => s + a.kostenAnteilGesamt, 0)),
      pauschal_inklusiv_traegt_vermieter: cent(r.abrechnungen.filter((a) => a.ohneAbrechnung).reduce((s, a) => s + a.kostenAnteilGesamt, 0)),
      nicht_umgelegt_laut_vertrag: cent(r.abrechnungen.reduce((s, a) => s + a.nichtUmgelegt, 0)),
    },
    zeilen,
  };
}

// ---------- Auswertung über Jahre ----------

export interface KostenartJahr {
  kategorie: string;
  name: string;
  betrkv_nummer: string | null;
  umlagefaehig: boolean;
  kosten: number;
}

/**
 * Kosten je Kostenart in einem Jahr, zeitanteilig wie in der Abrechnung (kostenAnteilImZeitraum) — umlagefähige und
 * nicht umlagefähige (Reparaturen, Verwaltung). Bei den umlagefähigen zählt hier die Summe vor der Regel „nur positive
 * Summen werden umgelegt“, damit der Jahresvergleich die tatsächlichen Kosten zeigt.
 */
export function kostenJeArtImJahr(positionen: readonly PositionZeile[], jahr: number): KostenartJahr[] {
  const von = parseDatum(`${jahr}-01-01`) as Date;
  const bis = parseDatum(`${jahr}-12-31`) as Date;
  const je = new Map<string, KostenartJahr>();
  for (const p of positionen) {
    const betrag = kostenAnteilImZeitraum(p, von, bis);
    if (betrag === 0) continue;
    const art = p.nebenkostenart;
    const k = art ? kategorieDerKostenart(art) : null;
    const umlagefaehig = p.ist_umlagefaehig !== false;
    const schluessel = `${k?.kategorieId ?? 'ohne_kostenart'}|${umlagefaehig}`;
    const z = je.get(schluessel) ?? {
      kategorie: k?.kategorieId ?? 'ohne_kostenart',
      name: k?.name ?? 'Ohne Kostenart',
      betrkv_nummer: k?.kategorie?.betrkvNummer ?? null,
      umlagefaehig,
      kosten: 0,
    };
    z.kosten += betrag;
    je.set(schluessel, z);
  }
  return [...je.values()]
    .map((z) => ({ ...z, kosten: cent(z.kosten) }))
    .sort((a, b) => Number(b.umlagefaehig) - Number(a.umlagefaehig) || (a.betrkv_nummer ?? 'z').localeCompare(b.betrkv_nummer ?? 'z', 'de', { numeric: true }) || a.name.localeCompare(b.name));
}

/** Veränderung zum Vorjahr; null, wenn es im Vorjahr keine Kosten dieser Art gab */
export function veraenderung(aktuell: number, vorjahr: number | undefined): { euro: number; prozent: number | null } | null {
  if (vorjahr === undefined) return null;
  return { euro: cent(aktuell - vorjahr), prozent: vorjahr !== 0 ? Math.round(((aktuell - vorjahr) / Math.abs(vorjahr)) * 1000) / 10 : null };
}

/** Ab dieser Veränderung zum Vorjahr nennt die Auswertung eine Kostenart als auffällig */
export const AUFFAELLIG_PROZENT = 25;

export function jahresAuswertung(r: NebenkostenAbrechnung, positionen: readonly PositionZeile[], vorjahr: KostenartJahr[] | null, heute: Date) {
  const arten = kostenJeArtImJahr(positionen, r.jahr);
  const qm = r.bezugsgroessen.qm;
  const einheiten = r.bezugsgroessen.einheiten;
  const vorjahrJe = new Map((vorjahr ?? []).map((k) => [`${k.kategorie}|${k.umlagefaehig}`, k.kosten]));
  const auffaellig: string[] = [];
  const kostenarten = arten.map((k) => {
    const v = vorjahr ? veraenderung(k.kosten, vorjahrJe.get(`${k.kategorie}|${k.umlagefaehig}`)) : null;
    if (v?.prozent !== null && v?.prozent !== undefined && Math.abs(v.prozent) >= AUFFAELLIG_PROZENT) {
      auffaellig.push(`${k.betrkv_nummer ? `${k.betrkv_nummer} ` : ''}${k.name}: ${v.prozent > 0 ? '+' : ''}${v.prozent} % zum Vorjahr (${v.euro > 0 ? '+' : ''}${v.euro} €)`);
    }
    return {
      ...k,
      je_qm: k.umlagefaehig && qm > 0 ? Math.round((k.kosten / qm) * 100) / 100 : null,
      je_qm_und_monat: k.umlagefaehig && qm > 0 ? Math.round((k.kosten / qm / 12) * 1000) / 1000 : null,
      je_einheit: k.umlagefaehig && einheiten > 0 ? cent(k.kosten / einheiten) : null,
      vorjahr: vorjahr ? vorjahrJe.get(`${k.kategorie}|${k.umlagefaehig}`) ?? null : null,
      veraenderung: v,
    };
  });
  if (vorjahr) {
    for (const alt of vorjahr) {
      if (!arten.some((k) => k.kategorie === alt.kategorie && k.umlagefaehig === alt.umlagefaehig) && alt.kosten !== 0) {
        auffaellig.push(`${alt.betrkv_nummer ? `${alt.betrkv_nummer} ` : ''}${alt.name}: im Vorjahr ${alt.kosten} €, in diesem Jahr keine Kosten erfasst`);
      }
    }
  }
  const mieter = r.abrechnungen.filter((a) => !a.isLeerstand && !a.ohneAbrechnung);
  const vorauszahlungen = mieter.reduce((s, a) => s + a.vorauszahlungenGesamt, 0);
  const umgelegt = mieter.reduce((s, a) => s + a.kostenAnteilGesamt, 0);
  const summe = (umlagefaehig: boolean) => cent(arten.filter((k) => k.umlagefaehig === umlagefaehig).reduce((s, k) => s + k.kosten, 0));
  // Salden und Deckung nur, wenn abgerechnet werden darf: Bei gesperrter Abrechnung (Jahr läuft, Personenzahl fehlt …)
  // stünden dort Scheinwerte — ohne erfasste Kosten wäre jede Vorauszahlung „Guthaben“ (live 2024: 115.835,92 €)
  const belastbar = r.sperrgruende.length === 0 && r.gesamtkostenUmlagefaehig > 0;
  return {
    jahr: r.jahr,
    jahr_laeuft_noch: !istAbrechnungsjahrAbgelaufen(r.jahr, heute),
    wohnflaeche_qm: qm,
    einheiten,
    kosten_umlagefaehig: summe(true),
    kosten_nicht_umlagefaehig: summe(false),
    kosten_umlagefaehig_je_qm: qm > 0 ? Math.round((summe(true) / qm) * 100) / 100 : null,
    kosten_umlagefaehig_je_qm_und_monat: qm > 0 ? Math.round((summe(true) / qm / 12) * 1000) / 1000 : null,
    umgelegt_auf_mieter: belastbar ? cent(umgelegt) : null,
    traegt_vermieter: {
      leerstand: cent(r.abrechnungen.filter((a) => a.isLeerstand).reduce((s, a) => s + a.kostenAnteilGesamt, 0)),
      pauschal_inklusiv: cent(r.abrechnungen.filter((a) => a.ohneAbrechnung).reduce((s, a) => s + a.kostenAnteilGesamt, 0)),
      nicht_umgelegt_laut_vertrag: cent(r.abrechnungen.reduce((s, a) => s + a.nichtUmgelegt, 0)),
      nicht_umlagefaehig: summe(false),
    },
    vorauszahlungen_soll: cent(vorauszahlungen),
    deckung_prozent: belastbar && umgelegt > 0 ? Math.round((vorauszahlungen / umgelegt) * 1000) / 10 : null,
    nachzahlungen: belastbar ? cent(mieter.filter((a) => a.saldo > 0.01).reduce((s, a) => s + a.saldo, 0)) : null,
    guthaben: belastbar ? cent(mieter.filter((a) => a.saldo < -0.01).reduce((s, a) => s - a.saldo, 0)) : null,
    salden_hinweis: belastbar
      ? null
      : r.gesamtkostenUmlagefaehig > 0
        ? 'Umlage, Deckung, Nachzahlungen und Guthaben erst, wenn die Abrechnung nicht mehr gesperrt ist (sperrgruende).'
        : 'Keine umlagefähigen Kosten erfasst — ohne Kosten sagen Salden nichts aus.',
    abrechenbar: r.sperrgruende.length === 0,
    sperrgruende: r.sperrgruende,
    auffaellig,
    kostenarten,
  };
}

// ---------- Werkzeuge ----------

export const IMMOBILIE = ID('Objekt (immobilie_id aus objekte_auflisten oder suche)');

/** Das laufende und die zwei Jahre davor, oder die übergebenen Grenzen; höchstens zehn Jahre */
export function jahreAus(e: Record<string, unknown>, heute: string): number[] {
  const diesesJahr = Number(heute.slice(0, 4));
  const bis = (e.jahr_bis as number | undefined) ?? diesesJahr;
  const von = (e.jahr_von as number | undefined) ?? bis - 2;
  if (von > bis) throw new Fachfehler('jahr_von liegt nach jahr_bis.');
  if (bis - von > 9) throw new Fachfehler('Höchstens zehn Jahre auf einmal.');
  return Array.from({ length: bis - von + 1 }, (_, i) => von + i);
}

const kostenartenAuflisten: Werkzeug = {
  name: 'nebenkostenarten_auflisten',
  titel: 'Nebenkostenarten eines Objekts',
  beschreibung:
    'Die am Objekt angelegten Nebenkostenarten mit BetrKV-Kostenart, Verteilerschlüssel der Abrechnung, Umlagefähigkeit und ' +
    'Zahl der Kostenpositionen. Grundlage für kostenposition_anlegen und verteilerschluessel_setzen.',
  eingabe: objekt({ immobilie_id: IMMOBILIE }, ['immobilie_id']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const arten = await alleZeilen<ArtZeile & { beschreibung: string | null }>(
      (von, bis) =>
        ctx.db.from('nebenkostenarten').select('id, name, verteilerschluessel_art, ist_umlagefaehig, beschreibung').eq('immobilie_id', e.immobilie_id).order('name').order('id').range(von, bis),
      'Nebenkostenarten',
    );
    const positionen = await alleZeilen<{ nebenkostenart_id: string | null }>(
      (von, bis) => ctx.db.from('kostenpositionen').select('nebenkostenart_id').eq('immobilie_id', e.immobilie_id).order('id').range(von, bis),
      'Kostenpositionen',
    );
    return {
      nebenkostenarten: arten.map((a) => ({
        ...kostenartAusgabe(a),
        gespeicherter_schluessel: a.verteilerschluessel_art,
        beschreibung: a.beschreibung,
        kostenpositionen: positionen.filter((p) => p.nebenkostenart_id === a.id).length,
      })),
      hinweis: 'Ohne gespeicherten Schlüssel gilt die Kundenvorgabe der Kostenart (Feld schluessel).',
    };
  },
};

const kostenpositionenAuflisten: Werkzeug = {
  name: 'nebenkosten_kostenpositionen',
  titel: 'Kostenpositionen eines Objekts',
  beschreibung:
    'Kostenpositionen (Rechnungen, Bescheide, Abschläge) eines Objekts mit Zeitraum, Betrag, Kostenart, Umlagefähigkeit und ' +
    'der zugrunde liegenden Bankbuchung. Mit jahr: nur Positionen, die das Jahr berühren, dazu der Anteil, der zeitanteilig ' +
    'in dieses Jahr fällt (jahresübergreifende Rechnungen).',
  eingabe: objekt(
    {
      immobilie_id: IMMOBILIE,
      jahr: JAHR('Nur Positionen, die dieses Jahr berühren'),
      kostenart: { type: 'string', maxLength: 100, description: 'BetrKV-Kostenart (z. B. „wasserversorgung“ oder „Grundsteuer“)' },
      umlagefaehig: { type: 'boolean', description: 'Nur umlagefähige (true) oder nur nicht umlagefähige (false)' },
    },
    ['immobilie_id'],
  ),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const jahr = e.jahr as number | undefined;
    const d = await ladeObjektDaten(ctx, e.immobilie_id as string, [jahr ?? Number(ctx.heute.slice(0, 4))]);
    const gesucht = typeof e.kostenart === 'string' ? findeKategorieNachName(e.kostenart)?.id ?? e.kostenart : null;
    const von = jahr ? (parseDatum(`${jahr}-01-01`) as Date) : null;
    const bis = jahr ? (parseDatum(`${jahr}-12-31`) as Date) : null;
    const auswahl = d.positionen.filter((p) => {
      // Wie positionenImZeitraum: jede Position, die das Jahr berührt
      if (jahr && !(p.zeitraum_von <= `${jahr}-12-31` && p.zeitraum_bis >= `${jahr}-01-01`)) return false;
      if (typeof e.umlagefaehig === 'boolean' && (p.ist_umlagefaehig !== false) !== e.umlagefaehig) return false;
      if (gesucht && kostenartAusgabe(p.nebenkostenart)?.kategorie !== gesucht) return false;
      return true;
    });
    const zahlungIds = [...new Set(auswahl.map((p) => p.zahlung_id).filter((x): x is string => !!x))];
    const zahlungen = new Map<string, { id: string; buchungsdatum: string; betrag: number; empfaengername: string | null; verwendungszweck: string | null }>();
    for (let i = 0; i < zahlungIds.length; i += 200) {
      const teil = ergebnis(
        await ctx.db.from('zahlungen').select('id, buchungsdatum, betrag, empfaengername, verwendungszweck').in('id', zahlungIds.slice(i, i + 200)),
        'Lesen: Zahlungen',
      ) as { id: string; buchungsdatum: string; betrag: number; empfaengername: string | null; verwendungszweck: string | null }[];
      for (const z of teil ?? []) zahlungen.set(z.id, z);
    }
    const zeilen = auswahl.map((p) => {
      const z = p.zahlung_id ? zahlungen.get(p.zahlung_id) : undefined;
      return {
        id: p.id,
        bezeichnung: ohneIban(p.bezeichnung),
        quelle: p.quelle,
        zeitraum_von: p.zeitraum_von,
        zeitraum_bis: p.zeitraum_bis,
        betrag: cent(p.gesamtbetrag),
        anteil_im_jahr: von && bis ? cent(kostenAnteilImZeitraum(p, von, bis)) : null,
        umlagefaehig: p.ist_umlagefaehig !== false,
        kostenart: kostenartAusgabe(p.nebenkostenart),
        zahlung: z
          ? { id: z.id, buchungsdatum: z.buchungsdatum, betrag: Number(z.betrag), empfaenger: ohneIban(z.empfaengername), verwendungszweck: ohneIban(z.verwendungszweck) }
          : p.zahlung_id
            ? { id: p.zahlung_id }
            : null,
      };
    });
    return {
      objekt: d.objekt.name,
      anzahl: zeilen.length,
      summe: cent(zeilen.reduce((s, z) => s + z.betrag, 0)),
      summe_im_jahr: jahr ? cent(zeilen.reduce((s, z) => s + (z.anteil_im_jahr ?? 0), 0)) : null,
      kostenpositionen: zeilen,
    };
  },
};

interface ZahlungZeile {
  id: string;
  betrag: number;
  buchungsdatum: string;
  verwendungszweck: string | null;
  empfaengername: string | null;
  kategorie: string | null;
}

/** Noch nicht (vollständig) auf Kostenpositionen verteilte Ausgaben und Gutschriften — wie Schritt 1 der App */
export function offeneAusgaben(zahlungen: readonly ZahlungZeile[], verteiltJeZahlung: ReadonlyMap<string, number>) {
  return zahlungen
    .filter((z) => istZuordenbareZahlung({ betrag: Number(z.betrag), kategorie: z.kategorie }))
    .map((z) => {
      const verteilt = verteiltJeZahlung.get(z.id) ?? 0;
      return { z, verteilt, offen: cent(kostenbetragAusZahlung(Number(z.betrag)) - verteilt) };
    })
    .filter(({ z, verteilt }) => istNochOffen(Number(z.betrag), verteilt));
}

const ausgabenOffen: Werkzeug = {
  name: 'nebenkosten_ausgaben_offen',
  titel: 'Nicht zugeordnete Ausgaben eines Objekts',
  beschreibung:
    'Ausgaben (und Gutschriften der Versorger) am Objekt, die noch nicht oder nicht vollständig einer Kostenart zugeordnet ' +
    'sind — Schritt 1 der Betriebskostenabrechnung. Mit KI-Vorschlag der Kostenart, wo vorhanden. Zuordnen mit kostenposition_anlegen.',
  eingabe: objekt({ immobilie_id: IMMOBILIE, jahr: JAHR('Nur Buchungen dieses Jahres') }, ['immobilie_id']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const jahr = e.jahr as number | undefined;
    const zahlungen = await alleZeilen<ZahlungZeile>(
      (von, bis) => {
        let q = ctx.db
          .from('zahlungen')
          .select('id, betrag, buchungsdatum, verwendungszweck, empfaengername, kategorie')
          .eq('immobilie_id', e.immobilie_id)
          .or('betrag.lt.0,and(betrag.gt.0,kategorie.eq.Nebenkosten)');
        if (jahr) q = q.gte('buchungsdatum', `${jahr}-01-01`).lte('buchungsdatum', `${jahr}-12-31`);
        return q.order('buchungsdatum', { ascending: false }).order('id').range(von, bis);
      },
      'Zahlungen',
    );
    const positionen = await alleZeilen<{ zahlung_id: string | null; gesamtbetrag: number }>(
      (von, bis) => ctx.db.from('kostenpositionen').select('zahlung_id, gesamtbetrag').eq('immobilie_id', e.immobilie_id).not('zahlung_id', 'is', null).order('id').range(von, bis),
      'Kostenpositionen',
    );
    const verteilt = new Map<string, number>();
    for (const p of positionen) if (p.zahlung_id) verteilt.set(p.zahlung_id, (verteilt.get(p.zahlung_id) ?? 0) + Number(p.gesamtbetrag));
    const offen = offeneAusgaben(zahlungen, verteilt);
    const vorschlaege = new Map<string, { category: string | null; confidence: string | null; reasoning: string | null; is_betriebskosten: boolean | null }>();
    const ids = offen.map((o) => o.z.id);
    for (let i = 0; i < ids.length; i += 200) {
      const teil = ergebnis(
        await ctx.db.from('nebenkosten_klassifizierungen').select('zahlung_id, category, confidence, reasoning, is_betriebskosten').in('zahlung_id', ids.slice(i, i + 200)),
        'Lesen: KI-Vorschläge',
      ) as { zahlung_id: string; category: string | null; confidence: string | null; reasoning: string | null; is_betriebskosten: boolean | null }[];
      for (const v of teil ?? []) vorschlaege.set(v.zahlung_id, v);
    }
    return {
      anzahl: offen.length,
      summe_offen: cent(offen.reduce((s, o) => s + o.offen, 0)),
      ausgaben: offen.map(({ z, verteilt: schon, offen: rest }) => {
        const v = vorschlaege.get(z.id);
        const k = v ? kategorieAusKiVorschlag(v.category) : undefined;
        return {
          zahlung_id: z.id,
          buchungsdatum: z.buchungsdatum,
          betrag: Number(z.betrag),
          art: Number(z.betrag) > 0 ? 'gutschrift' : 'ausgabe',
          empfaenger: ohneIban(z.empfaengername),
          verwendungszweck: ohneIban(z.verwendungszweck),
          kategorie_zahlung: z.kategorie,
          bereits_verteilt: cent(schon),
          offen_als_kosten: rest,
          ki_vorschlag: v
            ? { kostenart: k?.id ?? null, kostenart_name: k?.name ?? v.category, betriebskosten: v.is_betriebskosten, sicherheit: v.confidence, begruendung: ohneIban(v.reasoning) }
            : null,
        };
      }),
    };
  },
};

const abrechnungBerechnen: Werkzeug = {
  name: 'nebenkostenabrechnung_berechnen',
  titel: 'Betriebskostenabrechnung berechnen',
  beschreibung:
    'Berechnet die Betriebskostenabrechnung eines Objekts für ein Jahr genau wie Schritt 3 der App: Kosten je BetrKV-Kostenart, ' +
    'Bezugsgrößen, je Mieter und Leerstandszeitraum die Kostenanteile mit Schlüssel und Prozent, Vorauszahlungen, Saldo, ' +
    'Versand- und Fristenstand sowie die Gründe, aus denen (noch) nicht abgerechnet werden darf. Ändert nichts. ' +
    'Das Schreiben je Mieter: bka_abrechnung_vorschau, Versand per E-Mail: bka_abrechnung_versand_vorschau.',
  eingabe: objekt({ immobilie_id: IMMOBILIE, jahr: JAHR('Abrechnungsjahr') }, ['immobilie_id', 'jahr']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const jahr = e.jahr as number;
    const d = await ladeObjektDaten(ctx, e.immobilie_id as string, [jahr]);
    const r = berechneNebenkostenabrechnung(eingabeFuerJahr(d, jahr, ctx.stichtag));
    return { objekt: d.objekt.name, ...abrechnungAusgabe(r, d.versand, ctx.stichtag) };
  },
};

const auswertung: Werkzeug = {
  name: 'nebenkosten_auswertung',
  titel: 'Betriebskosten auswerten',
  beschreibung:
    'Auswertung der Betriebskosten über mehrere Jahre, für ein Objekt oder alle: je Jahr und Kostenart Kosten, € je m² ' +
    '(Jahr und Monat), € je Einheit, Veränderung zum Vorjahr, nicht umlagefähige Kosten, was der Vermieter trägt (Leerstand, ' +
    'Pauschal-/Inklusivmiete, im Vertrag nicht umgelegt), Vorauszahlungen gegen umgelegte Kosten (Deckung), Nachzahlungen, ' +
    'Guthaben und Auffälligkeiten (±25 % zum Vorjahr, weggefallene Kostenarten). Rechnet mit derselben Abrechnung wie die App.',
  eingabe: objekt({
    immobilie_id: ID('Nur dieses Objekt; ohne Angabe alle Objekte'),
    jahr_von: JAHR('Erstes Jahr (Standard: zwei Jahre vor jahr_bis)'),
    jahr_bis: JAHR('Letztes Jahr (Standard: laufendes Jahr)'),
  }),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const jahre = jahreAus(e, ctx.heute);
    // Für den Vorjahresvergleich des ersten Jahres auch das Jahr davor laden
    const ladeJahre = [jahre[0] - 1, ...jahre];
    const objektIds = e.immobilie_id
      ? [e.immobilie_id as string]
      : (
          await alleZeilen<{ id: string }>((von, bis) => ctx.db.from('immobilien').select('id').order('name').order('id').range(von, bis), 'Objekte')
        ).map((o) => o.id);
    const werteAus = async (id: string) => {
      const d = await ladeObjektDaten(ctx, id, ladeJahre);
      const vorjahrVon = (jahr: number) => kostenJeArtImJahr(d.positionen, jahr - 1);
      return {
        immobilie_id: id,
        objekt: d.objekt.name,
        jahre: jahre.map((jahr) => jahresAuswertung(berechneNebenkostenabrechnung(eingabeFuerJahr(d, jahr, ctx.stichtag)), d.positionen, vorjahrVon(jahr), ctx.stichtag)),
      };
    };
    // Drei Objekte gleichzeitig (Review 04.12.2026): nacheinander rückt das Zeitlimit der Function bei allen Objekten nahe
    const objekte: Awaited<ReturnType<typeof werteAus>>[] = [];
    for (let i = 0; i < objektIds.length; i += 3) objekte.push(...(await Promise.all(objektIds.slice(i, i + 3).map(werteAus))));
    const gesamt = jahre.map((jahr) => {
      const je = objekte.map((o) => o.jahre.find((j) => j.jahr === jahr)!);
      const qm = je.reduce((s, j) => s + j.wohnflaeche_qm, 0);
      const umlagefaehig = cent(je.reduce((s, j) => s + j.kosten_umlagefaehig, 0));
      return {
        jahr,
        kosten_umlagefaehig: umlagefaehig,
        kosten_nicht_umlagefaehig: cent(je.reduce((s, j) => s + j.kosten_nicht_umlagefaehig, 0)),
        kosten_umlagefaehig_je_qm: qm > 0 ? Math.round((umlagefaehig / qm) * 100) / 100 : null,
        vermieter_traegt_leerstand: cent(je.reduce((s, j) => s + j.traegt_vermieter.leerstand, 0)),
        // Nur abrechenbare Objekte; die übrigen zählt objekte_gesperrt
        nachzahlungen: cent(je.reduce((s, j) => s + (j.nachzahlungen ?? 0), 0)),
        guthaben: cent(je.reduce((s, j) => s + (j.guthaben ?? 0), 0)),
        objekte_gesperrt: je.filter((j) => !j.abrechenbar).length,
      };
    });
    return { jahre, gesamt: objekte.length > 1 ? gesamt : undefined, objekte };
  },
};

export const NEBENKOSTEN_LESEN: readonly Werkzeug[] = [kostenartenAuflisten, kostenpositionenAuflisten, ausgabenOffen, abrechnungBerechnen, auswertung];

export const NEBENKOSTEN_WERKZEUGE: readonly Werkzeug[] = [...NEBENKOSTEN_LESEN];
