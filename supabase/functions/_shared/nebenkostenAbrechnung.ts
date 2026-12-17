/**
 * Betriebskostenabrechnung eines Objekts für ein Jahr: Nutzungsperioden, Kosten je Kostenart, Anteile je Mieter und
 * Leerstand, Vorauszahlungen, Saldo und die Gründe, aus denen nicht abgerechnet werden darf.
 *
 * Bis zum 04.12.2026 stand diese Rechnung in Schritt 3 der Oberfläche (NebenkostenStep3Abrechnung.tsx). Seitdem liegt
 * sie hier, damit der MCP-Server für Claude genau dieselbe Abrechnung zeigt wie die App: Schritt 3 lädt die Daten und
 * ruft diese Funktion, Claude ebenso. Die Regeln selbst stehen in den Bausteinen (nebenkostenBerechnung.ts,
 * nebenkostenVerbrauch.ts, nebenkostenVorauszahlungPruefung.ts …); hier werden sie nur zusammengesetzt.
 *
 * Ohne Bibliotheksimporte: Deno und Vitest laden dieselbe Datei.
 */
import {
  aufCentVerteilen,
  berechneAnteil,
  berechneBezugsgroessen,
  berechneVorauszahlungen,
  bezugsgroesseFuerSchluessel,
  ermittlePerioden,
  istAbrechnungsjahrAbgelaufen,
  istAlleinnutzung,
  kostenAnteilImZeitraum,
  objektAdresseZeilen,
  ohneBetriebskostenabrechnung,
  parseDatum,
  personenzahlErforderlich,
  positionenImZeitraum,
  tageInZeitraum,
  traegtBetriebskosten,
  type BetriebskostenAenderung,
  type Bezugsgroessen,
  type Nutzungsperiode,
  type ObjektAdresse,
  type VerteilerSchluessel,
  type VorauszahlungsAbschnitt,
} from './nebenkostenBerechnung.ts';
import {
  findeKategorieNachName,
  istBerechenbarerSchluessel,
  type NebenkostenKategorie,
} from './nebenkostenKategorien.ts';
import { verbrauchFuer, verbrauchSperrgrund, verbrauchsBezug, type VerbrauchsBezug, type VerbrauchsErfassung } from './nebenkostenVerbrauch.ts';
import { trenneKostenartenNachSumme } from './nebenkostenGutschrift.ts';
import {
  festgestellteJeVertrag,
  monatsmietenJeVertrag,
  pruefeVorauszahlungsMonate,
  spaetesteKaltmieteErhoehung,
  ungeklaerteMonate,
  vorauszahlungImMonat,
  type FestgestellteVorauszahlung,
  type MietkontoForderung,
  type VorauszahlungsMonat,
} from './nebenkostenVorauszahlungPruefung.ts';
import { nichtUmgelegteKategorien } from './betriebskostenPositionen.ts';
import { mailadressenDerMieter } from './namen.ts';
import { getVertragsende } from './mietkonto.ts';
import { ermittleEmpfaengeranschrift, type Empfaengeranschrift, type Korrespondenzanschrift } from './korrespondenzanschrift.ts';

/** Eine Kostenart im Anteil eines Mieters (auch Grundlage der Kostenzeilen im PDF) */
export interface KostenDetail {
  betrkvNummer?: string;
  kategorieName: string;
  gesamtKosten: number;
  /** Gespeicherter Schlüssel, im Druck „alleinnutzung“ statt „personen“ (istAlleinnutzung) */
  verteilerschluessel: string;
  anteilProzent: number;
  anteilBetrag: number;
  einheitenGesamt?: number;
  ihreEinheiten?: number;
  nutzungsdauerProzent?: number;
}

/** Kosten einer Kostenart, auf den Abrechnungszeitraum heruntergerechnet */
export interface KategorieKosten {
  kategorieId: string;
  name: string;
  betrkvNummer?: string;
  pdfName: string;
  schluessel: VerteilerSchluessel;
  /** Bereits auf den Abrechnungszeitraum heruntergerechnet. */
  total: number;
  /** Darin verrechnete Gutschriften der Versorger (Summe der negativen Positionen, <= 0). */
  gutschriften: number;
}

export interface MieterAbrechnung {
  /** Stabile Zeilen-ID, auch für Leerstandszeilen. */
  id: string;
  mietvertragId: string | null;
  einheitId: string;
  mieterNamen: string[];
  mieterEmails: string[];
  /** Anschrift unter den Namen im Schreiben (= empfaenger.zeilen; Leerstand: Objekt) */
  empfaengerAdresse: string[];
  /**
   * Woher die Anschrift kommt und was zu beachten ist (17.12.2026): Korrespondenzanschrift am Briefdatum, sonst die
   * Mietsache; nach Auszug ohne neue Anschrift `fehlt`. null beim Leerstand.
   */
  empfaenger: Empfaengeranschrift | null;
  einheitName: string;
  /** Einheitentyp (Wohnraum oder Gewerbe entscheidet über § 556 BGB im Schreiben, 16.12.2026) */
  einheitentyp: string | null;
  periode: Nutzungsperiode;
  anzahlMonate: number;
  monatlicheVorauszahlung: number;
  /** Monate mit gleicher Vorauszahlung (Verlauf seit 30.10.2026) */
  vorauszahlungsAbschnitte: VorauszahlungsAbschnitt[];
  vorauszahlungenGesamt: number;
  kostenDetails: KostenDetail[];
  kostenAnteilGesamt: number;
  saldo: number;
  isLeerstand: boolean;
  /** Pauschal- oder Inklusivmiete: keine Abrechnung, der Anteil bleibt beim Vermieter (30.10.2026) */
  ohneAbrechnung: 'pauschale' | 'inklusiv' | null;
  /** Anteil der Arten, die der Vertrag nicht umlegt — trägt der Vermieter */
  nichtUmgelegt: number;
  /** Jeder Monat der Periode: Mietkonto gegen Kaltmiete + angerechnete Vorauszahlung (30.11.2026, Befund 2.3) */
  vorauszahlungsMonate: VorauszahlungsMonat[];
  /** Volle Monate, die nicht zum Mietkonto passen und weder Verlauf noch Feststellung decken — sperren den Vertrag */
  vorauszahlungUngeklaert: VorauszahlungsMonat[];
}

export interface EinheitFuerAbrechnung {
  id: string;
  /** numeric in der Datenbank; nur für die Bezeichnung */
  zaehler?: string | number | null;
  qm: number | null;
  einheitentyp?: string | null;
}

export interface MieterFuerAbrechnung {
  /** Für die Korrespondenzanschrift (seit 17.12.2026); ohne ID gilt die Mietsache */
  id?: string | null;
  vorname: string | null;
  nachname: string | null;
  hauptmail?: string | null;
  weitere_mails?: string | null;
}

export interface VertragFuerAbrechnung {
  id: string;
  einheit_id: string;
  kaltmiete: number | string | null;
  letzte_mieterhoehung_am?: string | null;
  betriebskosten: number | string | null;
  start_datum: string | null;
  ende_datum: string | null;
  kuendigungsdatum?: string | null;
  anzahl_personen?: number | null;
  /** Freitext bis 17.12.2026, nur noch Rückfall (korrespondenzanschrift.ts) */
  neue_anschrift?: string | null;
  betriebskosten_modus?: string | null;
  betriebskosten_positionen?: unknown;
  mietvertrag_mieter?: { mieter: MieterFuerAbrechnung | null }[] | null;
}

export interface KostenpositionFuerAbrechnung {
  id?: string;
  zeitraum_von: string;
  zeitraum_bis: string;
  gesamtbetrag: number;
  ist_umlagefaehig: boolean | null;
  nebenkostenart: { id: string; name: string; verteilerschluessel_art: string | null } | null;
}

export interface AbrechnungsEingabe {
  jahr: number;
  /** Briefanschrift des Objekts (für Mieter ohne Korrespondenzanschrift); null, solange sie nicht geladen ist */
  objekt: ObjektAdresse | null;
  /** Korrespondenzanschriften der Mieter dieser Verträge (17.12.2026); fehlt die Liste, gilt die Mietsache */
  korrespondenzanschriften?: readonly Korrespondenzanschrift[];
  /** Briefdatum JJJJ-MM-TT — welche Korrespondenzanschrift gilt; vorgegeben ist der Tag von `heute` */
  briefdatum?: string;
  /** Alle Einheiten des Objekts; Garagen und Stellplätze fallen hier heraus (traegtBetriebskosten) */
  einheiten: readonly EinheitFuerAbrechnung[];
  /** Alle Verträge dieser Einheiten — welche den Zeitraum berühren, entscheidet ermittlePerioden */
  vertraege: readonly VertragFuerAbrechnung[];
  /** Alle Kostenpositionen des Objekts; eingerechnet werden die umlagefähigen, die den Zeitraum berühren */
  kostenpositionen: readonly KostenpositionFuerAbrechnung[];
  verbrauch: readonly VerbrauchsErfassung[];
  verlauf: readonly (BetriebskostenAenderung & { mietvertrag_id: string })[];
  mietkonto: readonly MietkontoForderung[];
  festgestellt: readonly FestgestellteVorauszahlung[];
  /** Wirksame Mieterhöhungen der Verträge */
  erhoehungen: readonly { mietvertrag_id: string; wirksam_ab: string; alte_kaltmiete: number | string }[];
  /** Was nicht geladen werden konnte — sperrt die Abrechnung, statt mit Lücken zu rechnen */
  ladefehler?: { verlauf?: boolean; verbrauch?: boolean; mietkonto?: boolean; festgestellt?: boolean; korrespondenz?: boolean };
  /** Stichtag für „Jahr abgelaufen“; vorgegeben ist jetzt */
  heute?: Date;
}

export interface NebenkostenAbrechnung {
  jahr: number;
  von: Date;
  bis: Date;
  gesamtTage: number;
  /** Einheiten, die Betriebskosten tragen */
  einheiten: EinheitFuerAbrechnung[];
  perioden: { periode: Nutzungsperiode; mietvertragId: string | null; einheitId: string }[];
  ueberschneidungen: { vertragA: string; vertragB: string }[];
  bezugsgroessen: Bezugsgroessen;
  /** Umzulegende Kostenarten (positive Summe) */
  kostenProKategorie: Map<string, KategorieKosten>;
  /** Kostenarten, deren Gutschriften die Kosten übersteigen — nicht umgelegt */
  negativeKostenarten: KategorieKosten[];
  verbrauchJeKategorie: Map<string, VerbrauchsBezug>;
  /** Umlagefähige Positionen im Zeitraum ohne Kostenart — nicht umgelegt, nur benannt */
  ohneKostenart: KostenpositionFuerAbrechnung[];
  ohneKostenartKosten: number;
  ohneKostenartGutschriften: number;
  gesamtkostenUmlagefaehig: number;
  /** Je Nutzungsperiode, in der Reihenfolge von `perioden` */
  abrechnungen: MieterAbrechnung[];
  /** Kostenarten mit Altschlüssel ohne Datengrundlage (wie Wohnfläche gerechnet) */
  unklareSchluessel: KategorieKosten[];
  ohnePersonenzahl: MieterAbrechnung[];
  /** Wird eine Kostenart nach Personen verteilt? Nur dann nennt das Schriftstück Personentage */
  personenSchluesselAktiv: boolean;
  einheitenOhneFlaeche: EinheitFuerAbrechnung[];
  personenzahlNoetig: boolean;
  /** Jeder Grund sperrt PDF, Mail und Forderungen für das ganze Objekt */
  sperrgruende: string[];
}

/** Kostenart einer Position, wie Schritt 3 sie gruppiert — auch für die Anteile. */
export function kategorieDerKostenart(art: { id: string; name: string; verteilerschluessel_art: string | null }): {
  kategorie: NebenkostenKategorie | undefined;
  kategorieId: string;
  name: string;
  schluessel: VerteilerSchluessel;
} {
  const kategorie = findeKategorieNachName(art.name);
  return {
    kategorie,
    kategorieId: kategorie?.id ?? `custom_${art.id}`,
    name: kategorie?.name ?? art.name ?? 'Sonstige Betriebskosten',
    schluessel: (art.verteilerschluessel_art || kategorie?.schluessel || 'qm') as VerteilerSchluessel,
  };
}

/** „Anna Muster und Ben Beispiel“ */
export function mieterNamenText(namen: readonly string[]): string {
  if (namen.length === 0) return 'Unbekannter Mieter';
  if (namen.length === 1) return namen[0];
  return `${namen.slice(0, -1).join(', ')} und ${namen[namen.length - 1]}`;
}

/** Bezeichnung einer Einheit in der Abrechnung */
export function einheitBezeichnung(einheit: { id: string; zaehler?: string | number | null } | undefined, einheitId: string): string {
  return einheit?.zaehler ? `Einheit ${einheit.zaehler}` : `Einheit ${einheitId.slice(-4)}`;
}

function jeVertrag<T extends { mietvertrag_id: string }>(zeilen: readonly T[]): Map<string, T[]> {
  const je = new Map<string, T[]>();
  for (const z of zeilen) je.set(z.mietvertrag_id, [...(je.get(z.mietvertrag_id) ?? []), z]);
  return je;
}

export function berechneNebenkostenabrechnung(e: AbrechnungsEingabe): NebenkostenAbrechnung {
  const jahr = e.jahr;
  // Das Jahr kommt seit 04.12.2026 auch frei aus dem MCP-Server; ohne gültigen Kalendertag würde unten still gerechnet
  if (!Number.isInteger(jahr) || jahr < 1900 || jahr > 2999) throw new RangeError(`Ungültiges Abrechnungsjahr: ${jahr}`);
  const abrStart = parseDatum(`${jahr}-01-01`) as Date;
  const abrEnde = parseDatum(`${jahr}-12-31`) as Date;
  const gesamtTage = tageInZeitraum(abrStart, abrEnde);
  const objektAdressZeilen = e.objekt ? objektAdresseZeilen(e.objekt) : [];
  const jetzt = e.heute ?? new Date();
  const briefdatum = e.briefdatum ??
    `${jetzt.getFullYear()}-${String(jetzt.getMonth() + 1).padStart(2, '0')}-${String(jetzt.getDate()).padStart(2, '0')}`;

  // Garagen und Stellplätze tragen keine Betriebskosten des Hauses (traegtBetriebskosten)
  const einheiten = e.einheiten.filter((x) => traegtBetriebskosten(x.einheitentyp));
  const verlaufJeVertrag = jeVertrag(e.verlauf);
  const mietkontoJeVertrag = monatsmietenJeVertrag(e.mietkonto);
  const festgestelltJeVertrag = festgestellteJeVertrag(e.festgestellt);
  const erhoehungenJeVertrag = jeVertrag(e.erhoehungen);

  // Positionen, die den Abrechnungszeitraum ÜBERLAPPEN — jahresübergreifende Rechnungen wie Heizperioden zählen anteilig
  const kostenpositionen = positionenImZeitraum([...e.kostenpositionen], abrStart, abrEnde).filter((kp) => kp.ist_umlagefaehig);

  // ── Nutzungsperioden je Einheit (Verträge + Leerstand) ─────────────────────
  const perioden: NebenkostenAbrechnung['perioden'] = [];
  const ueberschneidungen: { vertragA: string; vertragB: string }[] = [];
  for (const einheit of einheiten) {
    const vertraege = e.vertraege.filter((mv) => mv.einheit_id === einheit.id);
    const ergebnis = ermittlePerioden(einheit, vertraege, abrStart, abrEnde);
    for (const p of ergebnis.vertragsPerioden) perioden.push({ periode: p, mietvertragId: p.mietvertragId, einheitId: einheit.id });
    for (const p of ergebnis.leerstandsPerioden) perioden.push({ periode: p, mietvertragId: null, einheitId: einheit.id });
    ueberschneidungen.push(...ergebnis.ueberschneidungen);
  }

  const bezugsgroessen = berechneBezugsgroessen(einheiten, perioden.map((p) => p.periode), gesamtTage);

  // ── Kosten je BetrKV-Kategorie, anteilig auf den Abrechnungszeitraum ───────
  const map = new Map<string, KategorieKosten>();
  for (const kp of kostenpositionen) {
    const art = kp.nebenkostenart;
    // Ohne Kostenart zeigen Schritt 1 und 2 die Position nicht; bis zum 27.10.2026 legte Schritt 3
    // sie trotzdem still als „Sonstige Betriebskosten“ nach Fläche um. Jetzt nicht umgelegt, aber unten benannt.
    if (!art) continue;
    const { kategorie, kategorieId, name, schluessel } = kategorieDerKostenart(art);
    // Gutschriften der Versorger (negative Positionen) mindern seit 28.10.2026 die Kosten ihrer Art
    const betrag = kostenAnteilImZeitraum(kp, abrStart, abrEnde);
    if (betrag === 0) continue;
    const gutschrift = betrag < 0 ? betrag : 0;
    const vorhanden = map.get(kategorieId);
    if (vorhanden) {
      vorhanden.total += betrag;
      vorhanden.gutschriften += gutschrift;
    } else {
      map.set(kategorieId, {
        kategorieId,
        name,
        betrkvNummer: kategorie?.betrkvNummer,
        pdfName: kategorie?.pdfName ?? name,
        schluessel,
        total: betrag,
        gutschriften: gutschrift,
      });
    }
  }
  // Nur eine positive Summe je Kostenart wird umgelegt; übersteigen die Gutschriften die Kosten, bleibt die Art draußen
  const { umzulegen, negativ } = trenneKostenartenNachSumme(map.values());
  const kostenProKategorie = new Map(umzulegen.map((k) => [k.kategorieId, k] as const));

  // Je Kostenart mit Schlüssel „verbrauch“ der Wert jeder Nutzungsperiode — Index i gehört zu perioden[i]
  const verbrauchJeKategorie = new Map<string, VerbrauchsBezug>();
  const zuordnung = perioden.map(({ periode, mietvertragId }) => ({ ...periode, mietvertragId }));
  kostenProKategorie.forEach((kategorie) => {
    if (kategorie.schluessel !== 'verbrauch') return;
    verbrauchJeKategorie.set(kategorie.kategorieId, verbrauchsBezug(e.verbrauch, kategorie.kategorieId, zuordnung));
  });

  // Kosten und Gutschriften ohne Kostenart getrennt nennen: Sie sperren nichts, sie werden nur nicht umgelegt
  const ohneKostenart = kostenpositionen.filter((kp) => !kp.nebenkostenart && kostenAnteilImZeitraum(kp, abrStart, abrEnde) !== 0);
  const ohneKostenartAnteile = ohneKostenart.map((kp) => kostenAnteilImZeitraum(kp, abrStart, abrEnde));
  const ohneKostenartKosten = ohneKostenartAnteile.filter((b) => b > 0).reduce((s, b) => s + b, 0);
  const ohneKostenartGutschriften = ohneKostenartAnteile.filter((b) => b < 0).reduce((s, b) => s + b, 0);

  const gesamtkostenUmlagefaehig = Array.from(kostenProKategorie.values()).reduce((s, k) => s + k.total, 0);

  // Cent-genaue Anteile je Kostenart und Nutzungsperiode: zusammen genau die Gesamtkosten (aufCentVerteilen)
  const anteilCent = new Map<string, number[]>();
  kostenProKategorie.forEach((kategorie) => {
    anteilCent.set(
      kategorie.kategorieId,
      aufCentVerteilen(
        perioden.map(
          ({ periode }, i) =>
            kategorie.total *
            berechneAnteil(periode, kategorie.schluessel, bezugsgroessen, verbrauchFuer(verbrauchJeKategorie.get(kategorie.kategorieId), i)) *
            100
        )
      )
    );
  });

  // ── Abrechnung je Nutzungsperiode ──────────────────────────────────────────
  const abrechnungen: MieterAbrechnung[] = perioden.map(({ periode, mietvertragId, einheitId }, periodenIndex) => {
    const einheit = einheiten.find((x) => x.id === einheitId);
    const vertrag = mietvertragId ? e.vertraege.find((mv) => mv.id === mietvertragId) : undefined;

    const kostenDetails: KostenDetail[] = [];
    let kostenAnteilGesamt = 0;
    let nichtUmgelegt = 0;
    const ohneAbrechnung = vertrag ? ohneBetriebskostenabrechnung(vertrag.betriebskosten_modus) : null;
    const nichtVereinbart = nichtUmgelegteKategorien(vertrag?.betriebskosten_positionen);

    kostenProKategorie.forEach((kategorie) => {
      const verbrauch = verbrauchFuer(verbrauchJeKategorie.get(kategorie.kategorieId), periodenIndex);
      const anteil = berechneAnteil(periode, kategorie.schluessel, bezugsgroessen, verbrauch);
      const anteilBetrag = (anteilCent.get(kategorie.kategorieId)?.[periodenIndex] ?? 0) / 100;
      if (anteilBetrag <= 0) return;
      // Im Vertrag ausdrücklich nicht umgelegt (30.10.2026): Der Anteil bleibt beim Vermieter. Zugeordnet über die
      // Kostenart, nicht die Nummer — Vertrag und BetrKV zählen ab 2.17 verschieden (06.11.2026)
      if (nichtVereinbart.has(kategorie.kategorieId)) {
        nichtUmgelegt += anteilBetrag;
        return;
      }
      kostenAnteilGesamt += anteilBetrag;
      const bezug = bezugsgroesseFuerSchluessel(kategorie.schluessel, periode, bezugsgroessen, verbrauch);
      kostenDetails.push({
        betrkvNummer: kategorie.betrkvNummer,
        kategorieName: kategorie.name,
        gesamtKosten: kategorie.total,
        // Nur die Beschriftung wechselt; gespeichert wird weiter 'personen'.
        verteilerschluessel: istAlleinnutzung(kategorie.schluessel, periode, bezugsgroessen) ? 'alleinnutzung' : kategorie.schluessel,
        anteilProzent: anteil * 100,
        anteilBetrag,
        einheitenGesamt: bezug.gesamt,
        ihreEinheiten: bezug.anteilig,
        nutzungsdauerProzent: bezugsgroessen.gesamtTage > 0 ? (periode.tage / bezugsgroessen.gesamtTage) * 100 : 0,
      });
    });

    // Je Monat der Betrag, den das Mietkonto verlangt hat: von Hand festgestellt (seit 30.11.2026), sonst aus dem
    // Verlauf (betriebskosten_verlauf), sonst der heutige; ohne Abrechnung keine
    const verlauf = mietvertragId ? verlaufJeVertrag.get(mietvertragId) : undefined;
    const festgestellt = mietvertragId ? festgestelltJeVertrag.get(mietvertragId) : undefined;
    const erhoehungen = vertrag ? erhoehungenJeVertrag.get(vertrag.id) ?? [] : [];
    const monatlicheVorauszahlung = ohneAbrechnung ? 0 : Number(vertrag?.betriebskosten) || 0;
    const vorauszahlung = ohneAbrechnung
      ? { betrag: 0, monate: 0, abschnitte: [] as VorauszahlungsAbschnitt[] }
      : berechneVorauszahlungen(
          (monat) => vorauszahlungImMonat(vertrag?.betriebskosten, verlauf, festgestellt, monat),
          periode.von,
          periode.bis
        );
    // Passt die angerechnete Vorauszahlung je vollem Monat zum Mietkonto? (Befund 2.3) Nur für abgerechnete Verträge
    const vorauszahlungsMonate =
      vertrag && !ohneAbrechnung
        ? pruefeVorauszahlungsMonate({
            von: periode.von,
            bis: periode.bis,
            kaltmiete: vertrag.kaltmiete,
            betriebskosten: vertrag.betriebskosten,
            verlauf,
            festgestellt,
            mietkonto: mietkontoJeVertrag.get(vertrag.id),
            kaltmieteErhoehtAm: spaetesteKaltmieteErhoehung(vertrag.letzte_mieterhoehung_am, erhoehungen.map((x) => x.wirksam_ab)),
            fruehereKaltmieten: erhoehungen.map((x) => Number(x.alte_kaltmiete)),
          })
        : [];

    const mieterListe = (vertrag?.mietvertrag_mieter ?? [])
      .map((mm) => mm.mieter)
      .filter((m): m is MieterFuerAbrechnung => !!m);
    const mieterNamen = mieterListe.map((m) => `${m.vorname || ''} ${m.nachname || ''}`.trim()).filter(Boolean);
    const mieterEmails = mailadressenDerMieter(mieterListe);

    // Seit 17.12.2026: die Korrespondenzanschrift am Briefdatum, sonst die Mietsache — nach Auszug ohne neue Anschrift
    // mit deutlichem Hinweis (bis dahin nur der Freitext „Neue Anschrift“ am Vertrag)
    const isLeerstand = !mietvertragId;
    const empfaenger = isLeerstand || !vertrag
      ? null
      : ermittleEmpfaengeranschrift({
          vertragId: mietvertragId,
          vertragStart: vertrag.start_datum,
          mieter: mieterListe.map((m, i) => ({ id: m.id ?? `ohne-id-${i}`, name: `${m.vorname || ''} ${m.nachname || ''}`.trim() || 'Mieter' })),
          anschriften: e.korrespondenzanschriften ?? [],
          mietsache: objektAdressZeilen,
          vertragsende: getVertragsende(vertrag),
          altAnschrift: vertrag.neue_anschrift,
          stichtag: briefdatum,
        });
    const empfaengerAdresse = empfaenger ? empfaenger.zeilen : objektAdressZeilen;

    return {
      id: mietvertragId ?? `leerstand_${einheitId}_${periode.von.getTime()}`,
      mietvertragId,
      einheitId,
      mieterNamen: isLeerstand ? ['Leerstand'] : mieterNamen,
      mieterEmails: isLeerstand ? [] : mieterEmails,
      empfaengerAdresse,
      empfaenger,
      einheitName: einheitBezeichnung(einheit, einheitId),
      einheitentyp: einheit?.einheitentyp ?? null,
      periode,
      anzahlMonate: vorauszahlung.monate,
      monatlicheVorauszahlung,
      vorauszahlungsAbschnitte: vorauszahlung.abschnitte,
      vorauszahlungenGesamt: vorauszahlung.betrag,
      kostenDetails,
      kostenAnteilGesamt,
      saldo: kostenAnteilGesamt - vorauszahlung.betrag,
      isLeerstand,
      ohneAbrechnung,
      nichtUmgelegt,
      vorauszahlungsMonate,
      vorauszahlungUngeklaert: ungeklaerteMonate(vorauszahlungsMonate),
    };
  });

  // Altdaten kennen 'individuell'. Dafür gibt es keine Datengrundlage — es wird wie Wohnfläche gerechnet und muss
  // sichtbar sein. 'verbrauch' rechnet seit 10.11.2026 mit dem erfassten Verbrauch und sperrt, wenn er fehlt.
  const kategorien = Array.from(kostenProKategorie.values());
  const unklareSchluessel = kategorien.filter((k) => !istBerechenbarerSchluessel(k.schluessel));

  // Fehlt eine Bezugsgröße, stimmt der Nenner für das ganze Objekt nicht — dann sind ALLE Abrechnungen betroffen.
  const personenSchluesselAktiv = kategorien.some((k) => k.schluessel === 'personen');
  // Nicht berechenbare Altschlüssel werden ersatzweise nach Wohnfläche verteilt und brauchen die Flächen genauso.
  const qmSchluesselAktiv = kategorien.some((k) => k.schluessel === 'qm' || !istBerechenbarerSchluessel(k.schluessel));
  const ohnePersonenzahl = abrechnungen.filter((a) => !a.isLeerstand && !a.periode.personenGepflegt);
  const einheitenOhneFlaeche = einheiten.filter((x) => !x.qm || x.qm <= 0);
  // Ab zwei belegten Nutzungsperioden bestimmt die Personenzahl das Verhältnis untereinander (Kundenmeldung 10.09.2026)
  const personenzahlNoetig = personenSchluesselAktiv && personenzahlErforderlich(bezugsgroessen);

  const sperrgruende: string[] = [];
  if (e.ladefehler?.verlauf) {
    sperrgruende.push('Der Verlauf der Betriebskosten-Vorauszahlungen konnte nicht geladen werden. Bitte die Seite neu laden.');
  }
  if (e.ladefehler?.verbrauch) {
    sperrgruende.push('Der erfasste Verbrauch konnte nicht geladen werden. Bitte die Seite neu laden.');
  }
  // Ohne Mietkonto und Feststellungen lässt sich die Vorauszahlung nicht prüfen (30.11.2026, Befund 2.3)
  if (e.ladefehler?.mietkonto) {
    sperrgruende.push('Die Monatsmieten im Mietkonto konnten nicht geladen werden. Bitte die Seite neu laden.');
  }
  if (e.ladefehler?.festgestellt) {
    sperrgruende.push('Die festgestellten Vorauszahlungen konnten nicht geladen werden. Bitte die Seite neu laden.');
  }
  // Ohne die Korrespondenzanschriften ginge ein Schreiben still an die Mietsache, auch an ausgezogene Mieter (17.12.2026)
  if (e.ladefehler?.korrespondenz) {
    sperrgruende.push('Die Korrespondenzanschriften der Mieter konnten nicht geladen werden. Bitte die Seite neu laden.');
  }
  // Nach Verbrauch nur mit vollständigen Werten — sonst stimmt die Summe und damit kein Anteil im Haus (10.11.2026)
  verbrauchJeKategorie.forEach((bezug, kategorieId) => {
    const kategorie = kostenProKategorie.get(kategorieId);
    const name = kategorie ? `${kategorie.betrkvNummer ? `${kategorie.betrkvNummer} ` : ''}${kategorie.name}` : kategorieId;
    const grund = verbrauchSperrgrund(name, bezug);
    if (grund) sperrgruende.push(grund);
  });
  if (!istAbrechnungsjahrAbgelaufen(jahr, e.heute)) {
    sperrgruende.push(
      `Das Jahr ${jahr} läuft noch. Abgerechnet wird nach dem 31.12.; bis dahin sind Kosten und Vorauszahlungen nicht vollständig.`
    );
  }
  if (personenzahlNoetig && ohnePersonenzahl.length > 0) {
    sperrgruende.push(
      `Personenzahl fehlt bei ${ohnePersonenzahl.length} Vertrag/Verträgen: ` +
        ohnePersonenzahl.map((a) => mieterNamenText(a.mieterNamen)).join(', ')
    );
  }
  // Überschneidende Verträge auf einer Einheit verteilen Kosten zu mehr als 100 % und rechnen die Vorauszahlung doppelt an
  if (ueberschneidungen.length > 0) {
    sperrgruende.push(
      `${ueberschneidungen.length} Überschneidung(en) von Mietverträgen auf derselben Einheit — bitte Vertragsbeginn oder -ende korrigieren.`
    );
  }
  if (qmSchluesselAktiv && einheitenOhneFlaeche.length > 0) {
    sperrgruende.push(
      `Wohnfläche fehlt bei ${einheitenOhneFlaeche.length} Einheit(en): ` +
        einheitenOhneFlaeche.map((x) => einheitBezeichnung(x, x.id)).join(', ')
    );
  }

  return {
    jahr,
    von: abrStart,
    bis: abrEnde,
    gesamtTage,
    einheiten,
    perioden,
    ueberschneidungen,
    bezugsgroessen,
    kostenProKategorie,
    negativeKostenarten: negativ,
    verbrauchJeKategorie,
    ohneKostenart,
    ohneKostenartKosten,
    ohneKostenartGutschriften,
    gesamtkostenUmlagefaehig,
    abrechnungen,
    unklareSchluessel,
    ohnePersonenzahl,
    personenSchluesselAktiv,
    einheitenOhneFlaeche,
    personenzahlNoetig,
    sperrgruende,
  };
}
