// Vorlagen der Kündigung durch den Vermieter und der Bestätigung einer Mieterkündigung (19.12.2026): Kataloge und
// Startfassungen wie bei der Mahnung (mahnungVorlage.ts). Fristen, Termine und Sperren prüft weiter die Software
// (vermieterKuendigung.ts, kuendigungsfristen.ts). Ohne Bibliotheksimporte.

import { mietartFuerFrist } from './kuendigungsfristen.ts';
import { anredeFuerSchreiben, anschriftDerMietsache, type BestaetigungsDaten, briefanrede, mietobjekt } from './kuendigungsbestaetigung.ts';
import type { KuendigungPdfData } from './kuendigungSchreiben.ts';
import type { Schreibvorlage, VorlagenKatalog, VorlagenKontext } from './schreibvorlage.ts';

export const KUENDIGUNG_SCHLUESSEL = 'kuendigung';
export const BESTAETIGUNG_SCHLUESSEL = 'kuendigungsbestaetigung';

const RUECKFRAGEN = 'Für Rückfragen stehen wir Ihnen gerne unter den oben genannten Kontaktdaten zur Verfügung.';

// ─── Kündigung durch den Vermieter ──────────────────────────────────────────────

export const KUENDIGUNG_KATALOG: VorlagenKatalog = {
  art: 'kuendigung',
  titel: 'Kündigung durch den Vermieter',
  eigeneFelder: false,
  gruppen: [['ordentlich', 'ausserordentlich_mit_frist', 'fristlos'], ['mit_frist', 'fristlos'], ['wohnraum', 'gewerbe']],
  platzhalter: {
    anrede: { beschreibung: 'Briefanrede mit Komma, aus Anrede und Namen der Mieter', beispiel: 'Sehr geehrte Frau Mustermann,' },
    briefdatum: { beschreibung: 'Datum des Schreibens', beispiel: '19.12.2026' },
    mieter_namen: { beschreibung: 'Namen aller Mieter', beispiel: 'Erika Mustermann' },
    objekt_adresse: { beschreibung: 'Anschrift des Objekts', beispiel: 'Musterweg 12, 30159 Hannover', nurWenn: 'objekt_adresse' },
    mietsache: { beschreibung: 'Anschrift und Bezeichnung der Einheit', beispiel: 'Musterweg 12, 30159 Hannover, WE 03', nurWenn: 'mietsache' },
    mietobjekt: { beschreibung: 'Mietsache mit Artikel nach der Art der Einheit („die Wohnung“, „die Garage“, „den Stellplatz“)', beispiel: 'die Wohnung' },
    vertrag_vom: { beschreibung: 'Datum des Mietvertrags', beispiel: '01.03.2020' },
    kuendigungsdatum: { beschreibung: 'Tag, zu dem gekündigt wird', beispiel: '30.09.2027' },
    auszugsdatum: { beschreibung: 'Tag, bis zu dem zu räumen bzw. zurückzugeben ist', beispiel: '30.09.2027' },
    kuendigungsgrund: { beschreibung: 'Stichwort des Grundes (z. B. Eigenbedarf); „Sonstiges“ steht nie im Brief', beispiel: 'Eigenbedarf', nurWenn: 'kuendigungsgrund' },
  },
  bedingungen: {
    ordentlich: { beschreibung: 'Ordentliche Kündigung', beispiel: true, impliziert: ['mit_frist'] },
    ausserordentlich_mit_frist: { beschreibung: 'Außerordentliche Kündigung mit gesetzlicher Frist', beispiel: false, impliziert: ['mit_frist'] },
    fristlos: { beschreibung: 'Außerordentliche fristlose Kündigung', beispiel: false },
    mit_frist: { beschreibung: 'Kündigung mit Frist (ordentlich oder außerordentlich)', beispiel: true },
    wohnraum: { beschreibung: 'Die Mietsache ist Wohnraum', beispiel: true },
    gewerbe: { beschreibung: 'Die Mietsache ist kein Wohnraum (Gewerbe, Garage, Stellplatz)', beispiel: false },
    kuendigungsgrund: { beschreibung: 'Ein Stichwort des Grundes ist gewählt (nicht „Sonstiges“)', beispiel: true },
    begruendung: { beschreibung: 'Die Gründe sind im Einzelnen ausgeführt (bei Wohnraum Pflicht)', beispiel: true },
    freitext: { beschreibung: 'Für dieses eine Schreiben wurde ein eigener Text eingegeben; er ersetzt die Abschnitte mit „!freitext“', beispiel: false },
    bemerkungen: { beschreibung: 'Für dieses Schreiben wurden ergänzende Hinweise eingegeben', beispiel: false },
    objekt_adresse: { beschreibung: 'Die Anschrift des Objekts ist eingetragen', beispiel: true },
    mietsache: { beschreibung: 'Anschrift oder Bezeichnung der Einheit ist eingetragen', beispiel: true },
  },
  bloecke: {
    freitext: { beschreibung: 'Der Text, der für dieses eine Schreiben eingegeben wurde', beispiel: ['(eigener Text)'] },
    begruendung: { beschreibung: 'Die ausgeführten Gründe der Kündigung, wie sie eingegeben wurden', beispiel: ['Unsere Tochter zieht zum 01.10.2027 nach Hannover und benötigt die Wohnung.'] },
    bemerkungen: { beschreibung: 'Die ergänzenden Hinweise. Ein Titel am Abschnitt steht davor in derselben Zeile.', beispiel: ['Bitte geben Sie auch den Kellerschlüssel ab.'] },
  },
  texte: {},
  einstellungen: {},
  pflicht: [
    { was: 'Der eigene Text dieses Schreibens', wenn: 'freitext', bloecke: ['freitext'] },
    // § 573 Abs. 3, § 569 Abs. 4 BGB: ohne die Gründe im Schreiben ist die Kündigung von Wohnraum unwirksam
    { was: 'Die Gründe der Kündigung, § 573 Abs. 3 und § 569 Abs. 4 BGB', wenn: 'begruendung', bloecke: ['begruendung'] },
    { was: 'Die ergänzenden Hinweise dieses Schreibens', wenn: 'bemerkungen', bloecke: ['bemerkungen'] },
    // „kündige“ deckt „kündigen wir“ und „kündige ich“; in einem Abschnitt, weil auch die Bitte, Versorgungsverträge zu
    // kündigen, das Wort trägt (19.12.2026)
    { was: 'Die Erklärung der Kündigung mit dem Tag, zu dem gekündigt wird', wenn: { alle: ['mit_frist', '!freitext'] }, platzhalter: ['kuendigungsdatum'], woerter: ['kündige'] },
    { was: 'Die Erklärung, dass außerordentlich gekündigt wird', wenn: { alle: ['ausserordentlich_mit_frist', '!freitext'] }, woerter: ['kündige', 'außerordentlich'] },
    { was: 'Die Erklärung der fristlosen Kündigung', wenn: { alle: ['fristlos', '!freitext'] }, woerter: ['kündige', 'fristlos'] },
    { was: 'Der Tag, bis zu dem zu räumen ist', wenn: { alle: ['fristlos', '!freitext'] }, platzhalter: ['auszugsdatum'] },
  ],
  probeKontexte: () => kuendigungProbeKontexte(),
};

/** Version 1 (Migration 20261219100000 spielt genau diesen Inhalt ein) */
export const KUENDIGUNG_STARTVORLAGE: Schreibvorlage = {
  format: 1,
  art: 'kuendigung',
  name: 'Kündigung durch den Vermieter',
  beschreibung: 'Kündigung des Mietvertrags durch uns: ordentlich, außerordentlich mit Frist oder fristlos. Fristlos wegen Zahlungsverzugs steht in der Vorlage Mahnung (Stufe 3).',
  betreff:
    '{{#ordentlich}}Kündigung des Mietvertrages{{/ordentlich}}{{#ausserordentlich_mit_frist}}Außerordentliche Kündigung des Mietvertrages{{/ausserordentlich_mit_frist}}' +
    '{{#fristlos}}Außerordentliche fristlose Kündigung des Mietvertrages{{/fristlos}}{{#objekt_adresse}} – {{objekt_adresse}}{{/objekt_adresse}}',
  anrede: '{{anrede}}',
  abschnitte: [
    { id: 'eigener_text', block: 'freitext', wenn: 'freitext' },
    {
      id: 'erklaerung',
      wenn: '!freitext',
      // „hilfsweise zum nächstzulässigen Termin“ (30.11.2026, Abnahmeprüfung Befund 1.8): Ist der genannte Termin doch
      // zu früh, wirkt die Kündigung ausdrücklich zum nächsten zulässigen — ohne den Zusatz ist die Umdeutung umstritten.
      text:
        'hiermit kündigen wir das bestehende Mietverhältnis über die Wohnung{{#mietsache}} {{mietsache}}{{/mietsache}}, begründet durch den Mietvertrag vom {{vertrag_vom}}, ' +
        '{{#fristlos}}außerordentlich fristlos{{/fristlos}}' +
        '{{#ausserordentlich_mit_frist}}außerordentlich zum {{kuendigungsdatum}}, hilfsweise zum nächstzulässigen Termin{{/ausserordentlich_mit_frist}}' +
        '{{#ordentlich}}ordentlich zum {{kuendigungsdatum}}, hilfsweise zum nächstzulässigen Termin{{/ordentlich}}.',
    },
    {
      id: 'gruende',
      wenn: 'begruendung',
      // Bei Wohnraum mit der Vorschrift, die die Angabe der Gründe verlangt; „Sonstiges“ ist kein Grund, den der Brief nennt
      text:
        'Die Kündigung stützen wir auf folgende Gründe{{#wohnraum}}{{#fristlos}} (§ 569 Abs. 4 BGB){{/fristlos}}{{#ausserordentlich_mit_frist}} (§ 573d Abs. 1, § 573 Abs. 3 BGB){{/ausserordentlich_mit_frist}}' +
        '{{#ordentlich}} (§ 573 Abs. 3 BGB){{/ordentlich}}{{/wohnraum}}{{#kuendigungsgrund}} — {{kuendigungsgrund}}{{/kuendigungsgrund}}:',
    },
    { id: 'gruende_im_einzelnen', block: 'begruendung', wenn: 'begruendung' },
    { id: 'grund_stichwort', wenn: { alle: ['kuendigungsgrund', '!begruendung', '!freitext'] }, text: 'Grund der Kündigung: {{kuendigungsgrund}}' },
    {
      id: 'raeumung',
      wenn: { alle: ['fristlos', '!freitext'] },
      text: 'Wir fordern Sie auf, die Wohnung unverzüglich, spätestens jedoch bis zum {{auszugsdatum}}, zu räumen und in ordnungsgemäßem Zustand zu übergeben.',
    },
    {
      id: 'rueckgabe',
      wenn: { alle: ['mit_frist', '!freitext'] },
      text: 'Wir bitten Sie, die Wohnung bis zum {{auszugsdatum}} geräumt und in ordnungsgemäßem Zustand zu übergeben. Bitte vereinbaren Sie rechtzeitig einen Übergabetermin mit uns.',
    },
    {
      id: 'widerspruch',
      // Hinweis auf den Widerspruch (§ 568 Abs. 2 BGB) gehört zur Kündigung mit Frist; bei einer berechtigten fristlosen
      // Kündigung gibt es ihn nicht (§ 574 Abs. 1 S. 2 BGB). Bis zum 29.10.2026 stand er umgekehrt nur dort (Prüfung).
      wenn: { alle: ['mit_frist', '!freitext'] },
      text: 'Der Kündigung können Sie gemäß §§ 574 bis 574b BGB schriftlich widersprechen und die Fortsetzung des Mietverhältnisses verlangen, wenn dessen Beendigung für Sie oder Ihre Familie eine nicht zu rechtfertigende Härte bedeuten würde. Der Widerspruch muss uns spätestens zwei Monate vor der Beendigung des Mietverhältnisses zugehen.',
    },
    { id: 'kaution', wenn: '!freitext', text: 'Die Abrechnung der Mietkaution erfolgt nach Beendigung des Mietverhältnisses und Prüfung des Wohnungszustandes gemäß den gesetzlichen Bestimmungen.' },
    { id: 'zaehler', wenn: '!freitext', text: 'Wir bitten Sie, am Tag der Übergabe alle Zählerstände (Strom, Gas, Wasser) abzulesen und uns mitzuteilen. Bitte kündigen Sie eigenständig Ihre Versorgungsverträge (Strom, Gas, Internet, etc.) zum Auszugsdatum.' },
    { id: 'hinweise', block: 'bemerkungen', wenn: 'bemerkungen', titel: 'Ergänzende Hinweise:' },
  ],
  schlusssatz: RUECKFRAGEN,
};

export type KuendigungKontextDaten = Omit<KuendigungPdfData, 'unterzeichner' | 'mieterAdresse' | 'mieterPlzOrt' | 'anschriftZeilen'>;

export function kuendigungKontext(d: KuendigungKontextDaten): VorlagenKontext {
  const typ = d.kuendigungstyp || 'ordentlich';
  const stichwort = d.kuendigungsgrund?.trim() === 'Sonstiges' ? '' : d.kuendigungsgrund?.trim() ?? '';
  const adresse = (d.immobilieAdresse ?? '').trim();
  const mietsache = anschriftDerMietsache(d.immobilieAdresse, d.einheitBezeichnung);
  const wohnraum = (d.mietart ?? 'wohnraum') === 'wohnraum';
  return {
    werte: {
      anrede: anredeFuerSchreiben(d.anrede, d.mieter ?? [{ vorname: '', nachname: d.mieterNachname }]).gruss,
      briefdatum: d.datum,
      mieter_namen: d.mieterName,
      objekt_adresse: adresse || undefined,
      mietsache: mietsache || undefined,
      mietobjekt: mietobjekt(d.vertragsart, d.einheitentyp).akkusativ,
      vertrag_vom: d.vertragStart,
      kuendigungsdatum: d.kuendigungsdatum,
      auszugsdatum: d.auszugsdatum,
      kuendigungsgrund: stichwort || undefined,
    },
    bedingungen: {
      ordentlich: typ === 'ordentlich',
      ausserordentlich_mit_frist: typ === 'ausserordentlich_mit_frist',
      fristlos: typ === 'ausserordentlich_fristlos',
      mit_frist: typ !== 'ausserordentlich_fristlos',
      wohnraum,
      gewerbe: !wohnraum,
      kuendigungsgrund: !!stichwort,
      begruendung: !!d.begruendung?.trim(),
      freitext: !!d.freitext?.trim(),
      bemerkungen: !!d.bemerkungen?.trim(),
      objekt_adresse: !!adresse,
      mietsache: !!mietsache,
    },
  };
}

export function kuendigungProbeKontexte(): VorlagenKontext[] {
  const basis: KuendigungKontextDaten = {
    anrede: 'Frau', mieterName: 'Erika Mustermann', mieterNachname: 'Mustermann', einheitBezeichnung: 'WE 03',
    immobilieAdresse: 'Musterweg 12, 30159 Hannover', vertragStart: '01.03.2020', kuendigungsdatum: '30.09.2027', kuendigungsgrund: 'Eigenbedarf',
    kuendigungstyp: 'ordentlich', datum: '19.12.2026', auszugsdatum: '30.09.2027',
  };
  const aus: VorlagenKontext[] = [];
  for (const kuendigungstyp of ['ordentlich', 'ausserordentlich_mit_frist', 'ausserordentlich_fristlos'] as const)
    for (const mietart of ['wohnraum', 'geschaeftsraum'] as const)
      for (const kuendigungsgrund of ['Eigenbedarf', 'Sonstiges'])
        for (const begruendung of [undefined, 'Grund'])
          for (const freitext of [undefined, 'Text'])
            for (const bemerkungen of [undefined, 'Hinweis'])
              for (const leer of [false, true])
                aus.push(kuendigungKontext({
                  ...basis, kuendigungstyp, mietart, kuendigungsgrund, begruendung, freitext, bemerkungen,
                  ...(leer ? { immobilieAdresse: '', einheitBezeichnung: '' } : {}),
                }));
  return aus;
}

// ─── Bestätigung der Kündigung eines Mieters ────────────────────────────────────

export const BESTAETIGUNG_KATALOG: VorlagenKatalog = {
  art: 'kuendigungsbestaetigung',
  titel: 'Kündigungsbestätigung',
  eigeneFelder: false,
  gruppen: [['wohnraum', 'gewerbe']],
  platzhalter: {
    anrede: { beschreibung: 'Briefanrede mit Komma, je Mieter', beispiel: 'Sehr geehrte Frau Mustermann,' },
    briefdatum: { beschreibung: 'Datum des Schreibens', beispiel: '19.12.2026' },
    objekt_adresse: { beschreibung: 'Anschrift des Objekts', beispiel: 'Musterweg 12, 30159 Hannover', nurWenn: 'objekt_adresse' },
    lage: { beschreibung: 'Bezeichnung der Einheit und Anschrift', beispiel: 'WE 03, Musterweg 12, 30159 Hannover', nurWenn: 'lage' },
    mietobjekt: { beschreibung: 'Mietsache mit Artikel („die Wohnung“, „den Stellplatz“)', beispiel: 'die Wohnung' },
    mietobjekt_genitiv: { beschreibung: 'Mietsache im Genitiv („der Wohnung“, „des Stellplatzes“)', beispiel: 'der Wohnung' },
    schreiben_vom: { beschreibung: 'Datum auf dem Kündigungsschreiben des Mieters', beispiel: '12.12.2026', nurWenn: 'schreiben_vom' },
    eingang_am: { beschreibung: 'Tag, an dem die Kündigung einging', beispiel: '15.12.2026', nurWenn: 'eingang_am' },
    vertrag_vom: { beschreibung: 'Beginn des Mietvertrags', beispiel: '01.03.2020', nurWenn: 'vertrag_vom' },
    vertragsende: { beschreibung: 'Ende des Mietverhältnisses', beispiel: '31.03.2027' },
    fruehestes_ende: { beschreibung: 'Frühestes Ende nach der gesetzlichen Frist', beispiel: '31.03.2027', nurWenn: 'vorzeitig' },
  },
  bedingungen: {
    vorzeitig: { beschreibung: 'Wir sind ausdrücklich mit einem Ende vor Ablauf der Kündigungsfrist einverstanden', beispiel: false },
    schreiben_vom: { beschreibung: 'Das Datum des Kündigungsschreibens ist bekannt', beispiel: true },
    eingang_am: { beschreibung: 'Der Eingang der Kündigung ist bekannt', beispiel: true },
    vertrag_vom: { beschreibung: 'Der Vertragsbeginn ist eingetragen', beispiel: true },
    lage: { beschreibung: 'Bezeichnung oder Anschrift der Einheit ist eingetragen', beispiel: true },
    objekt_adresse: { beschreibung: 'Die Anschrift des Objekts ist eingetragen', beispiel: true },
    mit_versorgung: { beschreibung: 'Die Mietsache hat Zähler und Versorgungsverträge (nicht Garage, Stellplatz, Lager)', beispiel: true },
    kaution: { beschreibung: 'Am Vertrag ist eine Kaution eingetragen', beispiel: true },
    neue_anschrift_fehlt: { beschreibung: 'Die neue Anschrift des Mieters ist noch nicht bekannt', beispiel: true },
    freitext: { beschreibung: 'Für dieses eine Schreiben wurde ein eigener Text eingegeben; er ersetzt die Abschnitte mit „!freitext“', beispiel: false },
    bemerkungen: { beschreibung: 'Für dieses Schreiben wurden ergänzende Hinweise eingegeben', beispiel: false },
    wohnraum: { beschreibung: 'Die Mietsache ist Wohnraum', beispiel: true },
    gewerbe: { beschreibung: 'Die Mietsache ist kein Wohnraum (Gewerbe, Garage, Stellplatz)', beispiel: false },
  },
  bloecke: {
    freitext: { beschreibung: 'Der Text, der für dieses eine Schreiben eingegeben wurde', beispiel: ['(eigener Text)'] },
    bemerkungen: { beschreibung: 'Die ergänzenden Hinweise. Ein Titel am Abschnitt steht davor in derselben Zeile.', beispiel: ['Die Schlüssel bitte im Büro abgeben.'] },
  },
  texte: {},
  einstellungen: {},
  pflicht: [
    { was: 'Der eigene Text dieses Schreibens', wenn: 'freitext', bloecke: ['freitext'] },
    { was: 'Das Ende des Mietverhältnisses', wenn: '!freitext', platzhalter: ['vertragsende'] },
    { was: 'Das reguläre Ende nach der Kündigungsfrist, von dem das vorzeitige Ende abweicht', wenn: { alle: ['vorzeitig', '!freitext'] }, platzhalter: ['fruehestes_ende'] },
    { was: 'Die ergänzenden Hinweise dieses Schreibens', wenn: 'bemerkungen', bloecke: ['bemerkungen'] },
  ],
  probeKontexte: () => bestaetigungProbeKontexte(),
};

/** Version 1 (Migration 20261219100000 spielt genau diesen Inhalt ein) */
export const BESTAETIGUNG_STARTVORLAGE: Schreibvorlage = {
  format: 1,
  art: 'kuendigungsbestaetigung',
  name: 'Kündigungsbestätigung',
  beschreibung: 'Bestätigung an den Mieter, dass seine Kündigung eingegangen ist und wann das Mietverhältnis endet.',
  betreff: 'Bestätigung Ihrer Kündigung{{#objekt_adresse}} – {{objekt_adresse}}{{/objekt_adresse}}',
  anrede: '{{anrede}}',
  abschnitte: [
    { id: 'eigener_text', block: 'freitext', wenn: 'freitext' },
    {
      id: 'eingang',
      wenn: '!freitext',
      text: 'wir bestätigen den Eingang Ihrer Kündigung{{#schreiben_vom}} vom {{schreiben_vom}}{{/schreiben_vom}}{{#eingang_am}}, die uns am {{eingang_am}} zugegangen ist{{/eingang_am}}.',
    },
    {
      id: 'ende',
      wenn: '!freitext',
      // Der Widerspruch nach § 545 BGB steht bewusst hier: Ohne ihn verlängert sich das Verhältnis, wenn der Mieter nach
      // dem Ende weiter nutzt. Das vorzeitige Ende ist bewusst als Einverständnis formuliert (Abnahmeprüfung 30.11.2026).
      text:
        '{{#vorzeitig}}Nach der gesetzlichen Kündigungsfrist endete das Mietverhältnis über {{mietobjekt}}{{#lage}} {{lage}}{{/lage}}{{#vertrag_vom}}, begründet durch den Mietvertrag vom {{vertrag_vom}},{{/vertrag_vom}} ' +
        'frühestens zum {{fruehestes_ende}}. Mit der von Ihnen gewünschten vorzeitigen Beendigung zum {{vertragsende}} sind wir einverstanden; das Mietverhältnis endet damit im gegenseitigen Einvernehmen zum {{vertragsende}}.{{/vorzeitig}}' +
        '{{^vorzeitig}}Das Mietverhältnis über {{mietobjekt}}{{#lage}} {{lage}}{{/lage}}{{#vertrag_vom}}, begründet durch den Mietvertrag vom {{vertrag_vom}},{{/vertrag_vom}} endet damit zum {{vertragsende}}.{{/vorzeitig}} ' +
        'Einer stillschweigenden Verlängerung nach § 545 BGB widersprechen wir bereits jetzt.',
    },
    {
      id: 'rueckgabe',
      wenn: '!freitext',
      text:
        'Bitte geben Sie {{mietobjekt}} spätestens zu diesem Termin geräumt, in ordnungsgemäßem Zustand und mit sämtlichen Schlüsseln zurück. Für die Übergabe vereinbaren wir rechtzeitig vorher einen Termin mit Ihnen' +
        '{{#mit_versorgung}}; dabei lesen wir gemeinsam die Zählerstände ab. Ihre eigenen Versorgungsverträge (etwa Strom, Gas, Internet) kündigen Sie bitte selbst zum Auszugstermin.{{/mit_versorgung}}{{^mit_versorgung}}.{{/mit_versorgung}}',
    },
    {
      id: 'kaution_anschrift',
      wenn: '!freitext',
      text:
        '{{#kaution}}Die Mietkaution rechnen wir nach Rückgabe {{mietobjekt_genitiv}} und Prüfung der Ansprüche aus dem Mietverhältnis ab.{{/kaution}} ' +
        '{{#neue_anschrift_fehlt}}Bitte teilen Sie uns rechtzeitig Ihre neue Anschrift mit, damit wir Ihnen die abschließenden Abrechnungen zusenden können.{{/neue_anschrift_fehlt}}',
    },
    { id: 'hinweise', block: 'bemerkungen', wenn: 'bemerkungen', titel: 'Ergänzende Hinweise:' },
  ],
  schlusssatz: RUECKFRAGEN,
};

/** TT.MM.JJJJ aus ISO (Kalendertage mittags, ohne Zeitzonenkippen) */
function formatDatum(datum: string | null | undefined): string {
  if (!datum) return '';
  const d = datum.length === 10 ? new Date(`${datum}T12:00:00`) : new Date(datum);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function bestaetigungKontext(d: BestaetigungsDaten): VorlagenKontext {
  const objekt = mietobjekt(d.vertragsart, d.einheitentyp);
  const lage = [d.einheitBezeichnung.trim(), d.immobilieAdresse.trim()].filter(Boolean).join(', ');
  const vorzeitig = Boolean(d.einvernehmlich && d.fruehestesEnde && d.fruehestesEnde > d.vertragsende);
  const wohnraum = mietartFuerFrist(d.vertragsart, d.einheitentyp) === 'wohnraum';
  return {
    werte: {
      anrede: briefanrede(d.mieter),
      briefdatum: formatDatum(d.datum),
      objekt_adresse: d.immobilieAdresse.trim() || undefined,
      lage: lage || undefined,
      mietobjekt: objekt.akkusativ,
      mietobjekt_genitiv: objekt.genitiv,
      schreiben_vom: d.schreibenVom ? formatDatum(d.schreibenVom) : undefined,
      eingang_am: d.eingangAm ? formatDatum(d.eingangAm) : undefined,
      vertrag_vom: d.vertragStart ? formatDatum(d.vertragStart) : undefined,
      vertragsende: formatDatum(d.vertragsende),
      fruehestes_ende: vorzeitig ? formatDatum(d.fruehestesEnde) : undefined,
    },
    bedingungen: {
      vorzeitig,
      schreiben_vom: !!d.schreibenVom,
      eingang_am: !!d.eingangAm,
      vertrag_vom: !!d.vertragStart,
      lage: !!lage,
      objekt_adresse: !!d.immobilieAdresse.trim(),
      mit_versorgung: objekt.mitVersorgung,
      kaution: d.hatKaution,
      neue_anschrift_fehlt: !d.neueAnschriftBekannt,
      freitext: !!d.freitext?.trim(),
      bemerkungen: !!d.bemerkungen?.trim(),
      wohnraum,
      gewerbe: !wohnraum,
    },
  };
}

export function bestaetigungProbeKontexte(): VorlagenKontext[] {
  const basis: BestaetigungsDaten = {
    mieter: [{ vorname: 'Erika', nachname: 'Mustermann', anrede: 'Frau' }], strasse: '', plzOrt: '', einheitBezeichnung: 'WE 03',
    immobilieAdresse: 'Musterweg 12, 30159 Hannover', vertragsart: 'wohnraum', einheitentyp: 'Wohnung', vertragStart: '2020-03-01',
    vertragsende: '2027-03-31', schreibenVom: '2026-12-12', eingangAm: '2026-12-15', datum: '2026-12-19', hatKaution: true, neueAnschriftBekannt: false,
  };
  const aus: VorlagenKontext[] = [];
  for (const vorzeitig of [false, true])
    for (const einheitentyp of ['Wohnung', 'Gewerbe', 'Garage'])
      for (const angaben of [true, false])
        for (const hatKaution of [true, false])
          for (const neueAnschriftBekannt of [true, false])
            for (const freitext of [undefined, 'Text'])
              for (const bemerkungen of [undefined, 'Hinweis'])
                aus.push(bestaetigungKontext({
                  ...basis, einheitentyp, hatKaution, neueAnschriftBekannt, freitext, bemerkungen,
                  ...(vorzeitig ? { einvernehmlich: true, fruehestesEnde: '2027-04-30' } : {}),
                  ...(angaben ? {} : { schreibenVom: null, eingangAm: null, vertragStart: null, immobilieAdresse: '', einheitBezeichnung: '' }),
                }));
  return aus;
}
