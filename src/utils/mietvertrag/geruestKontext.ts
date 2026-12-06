/**
 * Werte, Bedingungen und Blöcke des Vertragsgerüsts für einen Vertrag (06.12.2026).
 *
 * Das Gerüst (supabase/functions/_shared/mietvertragGeruest.ts) enthält den Text; hier entsteht aus den Vertragsdaten,
 * was in seine Platzhalter kommt und welche Bedingungen gelten. Die Formulierungen der Werte (Kontoangabe, Befristungs-
 * grund, Form der Kaution) stammen aus den bisherigen Klauseln in wohnraumKlauseln.ts und sind unverändert.
 * Ein Wert, der für einen Vertrag nicht existiert, bleibt undefined — das Gerüst darf ihn dann nur unter seiner
 * Bedingung verwenden (pruefeGeruest), sonst bricht das Rendern mit einer Meldung ab.
 */
import {
  betragInWorten,
  formatDatum,
  formatEur,
  formatIban,
  formatMonat,
  kreditinstitut,
  type TabellenZeile,
} from '../pdf/briefLayout';
import type { GeruestKontext } from '../../../supabase/functions/_shared/mietvertragGeruest.ts';
import { ausgehaendigteSchluessel, positionsText, verteilungKurz, vertragsNummer, type MietvertragDaten } from './typen';
import { fett, type Kostentabelle } from './vertragsLayout';
import type { Absatz } from './wohnraumKlauseln';

export function geruestKontext(d: MietvertragDaten): GeruestKontext<Absatz> {
  const inklusiv = d.betriebskostenModus === 'inklusiv';
  const betriebskosten = inklusiv ? 0 : d.betriebskostenVorauszahlung;
  const heizkosten = d.heizkostenVorauszahlung ?? 0;
  const staffelmiete = d.mietanpassungArt === 'staffel' && !!d.staffelplan?.length;
  const indexmiete = !staffelmiete && d.mietanpassungArt === 'index';
  const befristet = !!(d.vertragsende && d.befristungsgrund);
  const kautionskonto = d.kautionArt === 'barkaution' && !!d.vermieter.kautionIban;
  const zusatz = d.zusatzvereinbarungen?.trim()
    ? d.zusatzvereinbarungen.split('\n').map(z => z.trim()).filter(Boolean)
    : [];
  const schluessel = ausgehaendigteSchluessel(d.schluessel);

  const bedingungen: Record<string, boolean> = {
    nebenraeume: !!d.einheit.nebenraeume?.trim(),
    einbaukueche: !!d.einheit.einbaukueche,
    nebenobjekte: d.nebenobjekte.length > 0,
    gemeinschaftseinrichtungen: !!d.mitbenutzungEinrichtungen?.trim(),
    schliessanlage_zentral: d.schliessanlageArt === 'zentral',
    schliessanlage_einzel: d.schliessanlageArt === 'einzel',
    befristet,
    kuendigungsverzicht: !!d.kuendigungsverzichtBis,
    betriebskosten_inklusiv: inklusiv,
    betriebskosten_pauschale: d.betriebskostenModus === 'pauschale',
    verbrauch_umgelegt: d.betriebskostenPositionen.some(pos => pos.umgelegt && pos.schluessel === 'verbrauch'),
    heizkosten_vorauszahlung: heizkosten > 0,
    etagenheizung: d.objekt.heizungsart === 'etage',
    warmwasser_dezentral: d.objekt.warmwasser === 'dezentral',
    lastschrift: !!d.lastschrift,
    staffelmiete,
    indexmiete,
    vergleichsmiete: !staffelmiete && !indexmiete,
    index_basis_bekannt: !!(d.indexBasisMonat && d.indexBasisWert),
    angespannter_markt: !!d.objekt.istAngespannt,
    kaution_keine: d.kautionArt === 'keine',
    kautionskonto,
    mehrere_mieter: d.mieter.length > 1,
    schoenheitsreparaturen: !!d.schoenheitsreparaturen,
    uebergabe_renoviert: d.uebergabezustand === 'renoviert',
    zusatzvereinbarungen: zusatz.length > 0,
    vertragsdatum: !!d.vertragsdatum,
    unterschrift_ort: !!d.unterschriftOrt?.trim(),
  };

  const werte: Record<string, string | undefined> = {
    vermieter_firma: d.vermieter.firmenname,
    vermieter_anschrift: `${d.vermieter.strasse} ${d.vermieter.hausnummer}, ${d.vermieter.plz} ${d.vermieter.ort}`,
    mieter_namen: d.mieter.map(m => [m.vorname, m.nachname].filter(Boolean).join(' ')).join(' und '),
    objekt_adresse: [
      `${d.objekt.strasse} ${d.objekt.hausnummer}`,
      `${d.objekt.plz} ${d.objekt.ort}${d.objekt.ortsteil ? ` OT ${d.objekt.ortsteil}` : ''}`,
    ].join(', '),
    objekt_ort: d.objekt.ort,
    einheit_bezeichnung: d.einheit.bezeichnung,
    einheit_lage: d.einheit.lage,
    raumaufstellung: d.einheit.raumaufstellung,
    nebenraeume: bedingungen.nebenraeume ? d.einheit.nebenraeume ?? undefined : undefined,
    nebenobjekte: d.nebenobjekte.length > 0 ? d.nebenobjekte.map(n => `${n.bezeichnung} (${n.lage})`).join(', ') : undefined,
    gemeinschaftseinrichtungen: bedingungen.gemeinschaftseinrichtungen ? d.mitbenutzungEinrichtungen ?? undefined : undefined,
    schluessel: schluessel.length > 0
      ? schluessel.map(s => `${s.anzahl} ${s.art}`).join(', ')
      : 'die im Übergabeprotokoll aufgeführten Schlüssel',
    personenzahl: `${d.anzahlPersonen} ${d.anzahlPersonen === 1 ? 'Person' : 'Personen'}`,
    mietbeginn: formatDatum(d.mietbeginn),
    vertragsende: befristet ? formatDatum(d.vertragsende) : undefined,
    befristungsgrund: befristet ? befristungsgrundText(d) : undefined,
    kuendigungsverzicht_bis: d.kuendigungsverzichtBis ? formatDatum(d.kuendigungsverzichtBis) : undefined,
    kaltmiete: formatEur(d.kaltmiete),
    kaltmiete_in_worten: betragInWorten(d.kaltmiete),
    betriebskosten_art: d.betriebskostenModus === 'pauschale' ? 'Betriebskostenpauschale' : 'Vorauszahlung auf die Betriebskosten',
    betriebskosten: formatEur(betriebskosten),
    abrechnungszeitraum: d.abrechnungszeitraum.replace(/\.$/, ''),
    waerme_und_wasser: d.objekt.warmwasser === 'dezentral' ? 'Wärme' : 'Wärme und Warmwasser',
    heizkosten_vorauszahlung: heizkosten > 0 ? formatEur(heizkosten) : undefined,
    heizkosten_verbrauchsanteil: d.objekt.heizkostenSchluessel?.split('/')[0],
    gesamtmiete: formatEur(d.kaltmiete + betriebskosten + heizkosten),
    mietkonto: kontoText(d.vermieter.firmenname, d.vermieter.mietIban, d.vermieter.mietBic),
    faelligkeit_werktag: String(d.faelligkeitWerktag),
    // Daten des Mieters — nur im Browser beim Erzeugen, nie über den MCP-Server
    lastschrift_angaben: d.lastschrift
      ? `Kontoinhaber: ${d.lastschriftKontoinhaber ?? '—'}, IBAN ${formatIban(d.lastschriftIban)}${d.lastschriftBic ? `, BIC ${d.lastschriftBic}` : ''}${d.sepaMandatsreferenz ? `, Mandatsreferenz ${d.sepaMandatsreferenz}` : ''}`
      : undefined,
    index_basis_monat: bedingungen.index_basis_bekannt ? formatMonat(d.indexBasisMonat as string) : undefined,
    index_basis_wert: bedingungen.index_basis_bekannt ? (d.indexBasisWert as number).toLocaleString('de-DE') : undefined,
    kaution_betrag: formatEur(d.kautionBetrag),
    kaution_art: kautionArtText(d),
    kautionskonto: kautionskonto ? kontoText(d.vermieter.firmenname, d.vermieter.kautionIban, d.vermieter.kautionBic) : undefined,
    kleinreparatur_einzelgrenze: formatEur(d.kleinreparaturEinzelgrenze),
    kleinreparatur_jahresgrenze_prozent: d.kleinreparaturJahresgrenzeProzent.toLocaleString('de-DE'),
    uebergabezustand: uebergabezustandText(d),
    vertragsdatum: d.vertragsdatum ? formatDatum(d.vertragsdatum) : undefined,
    unterschrift_ort: d.unterschriftOrt?.trim() || undefined,
  };

  const bloecke: Record<string, Absatz[]> = {
    betriebskostentabelle: inklusiv ? [] : [{ text: '', kosten: betriebskostenTabelle(d, betriebskosten) }],
    zahlungstabelle: [{ text: '', tabelle: zahlungsZeilen(d, betriebskosten, heizkosten) }],
    staffelplan: staffelmiete
      ? [...(d.staffelplan ?? [])]
          .sort((x, y) => x.gueltigAb.localeCompare(y.gueltigAb))
          .map(s => ({ text: `ab ${formatDatum(s.gueltigAb)}:  ${formatEur(s.kaltmiete)}`, linksbuendig: true }))
      : [],
    zusatzvereinbarungen: zusatz.map(text => ({ text })),
  };

  return { werte, bedingungen, bloecke };
}

// ─── Bausteine (bis 06.12.2026 in wohnraumKlauseln.ts) ────────────────────────────

function befristungsgrundText(d: MietvertragDaten): string {
  const basis =
    d.befristungsgrund === 'eigenbedarf'
      ? 'Der Vermieter will die Räume nach Ablauf der Mietzeit als Wohnung für sich, seine Familienangehörigen oder Angehörige seines Haushalts nutzen (§ 575 Abs. 1 Nr. 1 BGB)'
      : d.befristungsgrund === 'bauliche_massnahme'
        ? 'Der Vermieter will die Räume nach Ablauf der Mietzeit beseitigen, wesentlich verändern oder instand setzen; die Maßnahmen würden durch eine Fortsetzung erheblich erschwert (§ 575 Abs. 1 Nr. 2 BGB)'
        : 'Der Vermieter will die Räume nach Ablauf der Mietzeit an einen zur Dienstleistung Verpflichteten vermieten (§ 575 Abs. 1 Nr. 3 BGB)';
  return d.befristungsgrundText?.trim() ? `${basis} — ${d.befristungsgrundText.trim()}` : basis;
}

function kautionArtText(d: MietvertragDaten): string {
  return d.kautionArt === 'buergschaft'
    ? 'durch Stellung einer selbstschuldnerischen Bürgschaft eines in Deutschland zugelassenen Kreditinstituts'
    : d.kautionArt === 'verpfaendung'
      ? 'durch Verpfändung eines Sparguthabens'
      : d.kautionArt === 'sparbuch'
        ? 'durch Übergabe eines auf den Namen des Mieters lautenden Sparbuchs'
        : 'als Barkaution';
}

/** Betrag ohne Währungszeichen — die Tabellenüberschrift nennt die Einheit. */
function betragSpalte(v: number | null): string {
  if (v === null) return '';
  return v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Kostenaufstellung des § 4 wie in der Hausvorlage: alle benannten Positionen mit ihrem monatlichen Anteil, darunter
 * die Summe. Nicht umgelegte Positionen bleiben mit „– – –“ stehen, statt aus der Liste zu verschwinden — nur so ist im
 * Vertrag belegt, dass über sie gesprochen wurde und der Mieter sie nicht schuldet.
 */
function betriebskostenTabelle(d: MietvertragDaten, vorauszahlung: number): Kostentabelle {
  return {
    kopf: { bezeichnung: 'Vorauszahlung', verteilung: 'Verteilung', betrag: 'EUR monatlich' },
    zeilen: d.betriebskostenPositionen.map(pos => ({
      // Alle sonstigen Betriebskosten stehen unter 2.19 (12.11.2026)
      nummer: vertragsNummer(pos.nummer),
      bezeichnung: positionsText(pos),
      // Der Schlüssel steht nur bei umgelegten Positionen — die übrigen werden nicht verteilt
      verteilung: pos.umgelegt ? verteilungKurz(pos.schluessel) : '',
      // Umgelegt ohne Einzelbetrag: ausdrücklich „umgelegt“ statt eines leeren Feldes
      betrag: pos.umgelegt ? (pos.betrag === null ? 'umgelegt' : betragSpalte(pos.betrag)) : '– – –',
    })),
    summe: {
      text: d.betriebskostenModus === 'pauschale' ? 'Betriebskostenpauschale' : 'Summe der monatlichen Vorauszahlung',
      betrag: betragSpalte(vorauszahlung),
    },
  };
}

/** Was der Mieter jeden Monat überweist, in einer Spalte */
function zahlungsZeilen(d: MietvertragDaten, betriebskosten: number, heizkosten: number): TabellenZeile[] {
  const zeilen: TabellenZeile[] = [{ links: 'Nettokaltmiete', rechts: formatEur(d.kaltmiete) }];
  if (d.betriebskostenModus !== 'inklusiv') {
    zeilen.push({
      links: d.betriebskostenModus === 'pauschale' ? 'Betriebskostenpauschale' : 'Vorauszahlung auf die Betriebskosten',
      rechts: formatEur(betriebskosten),
    });
  }
  if (heizkosten > 0) {
    zeilen.push({
      links: d.objekt.warmwasser === 'dezentral' ? 'Vorauszahlung auf Heizkosten' : 'Vorauszahlung auf Heiz- und Warmwasserkosten',
      rechts: formatEur(heizkosten),
    });
  }
  zeilen.push({
    links: 'Summe der monatlichen Zahlungen',
    rechts: formatEur(d.kaltmiete + betriebskosten + heizkosten),
    bold: true,
    linieOben: true,
    doppelstrichUnten: true,
  });
  return zeilen;
}

/**
 * Kontoangabe wie vom Kunden vorgegeben: Inhaber, IBAN, BIC, Kreditinstitut. Die IBAN steht fett (Besprechung
 * 12.11.2026: „IBAN im PDF fett darstellen“ bei Mietzahlung und Kaution).
 */
function kontoText(inhaber: string, iban: string | null, bic: string | null): string {
  const bank = kreditinstitut(iban);
  return [inhaber, iban ? fett(`IBAN ${formatIban(iban)}`) : '', bic ? `BIC ${bic}` : '', bank ?? ''].filter(Boolean).join(', ');
}

function uebergabezustandText(d: MietvertragDaten): string {
  if (d.uebergabezustand === 'renoviert') return 'renoviert';
  if (d.uebergabezustand === 'teilrenoviert') return 'teilrenoviert';
  return 'unrenoviert';
}
