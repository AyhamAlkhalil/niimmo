// Startfassung des Vertragsgerüsts (06.12.2026): der Wohnraum-Mietvertrag, wie ihn der Generator bis dahin aus
// src/utils/mietvertrag/wohnraumKlauseln.ts (Vorlage „wohnraum-2026.3“) druckte — Wort für Wort, mit Platzhaltern an den
// Stellen, die aus den Vertragsdaten kommen. Ein Abgleich über alle Bedingungen ergab dieselben Absätze wie der alte Code
// (.tmp/validierung-geruest/). Die Migration 20261206100000 legt sie als Version 1 an; danach ist die Datenbank die
// Quelle, und diese Datei dient nur noch den Tests und als Muster.
//
// Herkunft einzelner Klauseln (BGH-Rechtsprechung, Kundenwünsche vom 04.11. und 12.11.2026) steht in der Geschichte von
// wohnraumKlauseln.ts und in docs/mietvertragsvorlage.md.

import type { Vertragsgeruest } from './mietvertragGeruest.ts';

export const STARTGERUEST: Vertragsgeruest = {
  format: 1,
  titel: 'Mietvertrag',
  einleitung: 'wird folgender Mietvertrag vereinbart:',
  paragraphen: [
    {
      id: 'mietgegenstand',
      titel: 'Mietgegenstand',
      absaetze: [
        { id: 'mietgegenstand_raeume', nummeriert: true, text: 'Der Vermieter vermietet dem Mieter im Hause {{objekt_adresse}}, {{einheit_bezeichnung}}, {{einheit_lage}}, folgende Wohn- und Nebenräume: {{raumaufstellung}}.' },
        { id: 'mietgegenstand_nebenraeume', wenn: 'nebenraeume', text: 'Mitvermietet sind ferner: {{nebenraeume}}.' },
        { id: 'mietgegenstand_einbaukueche', wenn: 'einbaukueche', text: 'Die in der Wohnung vorhandene Einbauküche ist mitvermietet.' },
        { id: 'mietgegenstand_nebenobjekte', wenn: 'nebenobjekte', text: 'Zusätzlich mitvermietet: {{nebenobjekte}}.' },
        { id: 'mitbenutzung', nummeriert: true, wenn: 'gemeinschaftseinrichtungen', text: 'Der Mieter darf folgende Gemeinschaftseinrichtungen und -flächen mitbenutzen: {{gemeinschaftseinrichtungen}}. Die Mitbenutzung erfolgt nach Maßgabe der Hausordnung.' },
        { id: 'mitbenutzung_keine', nummeriert: true, wenn: '!gemeinschaftseinrichtungen', text: 'Gemeinschaftseinrichtungen werden nicht zur Mitbenutzung überlassen.' },
        {
          id: 'schluessel_bei_einzug',
          nummeriert: true,
          text: 'Dem Mieter werden bei Einzug folgende Schlüssel ausgehändigt: {{schluessel}}. Die Anzahl wird im Übergabeprotokoll festgehalten, das Bestandteil dieses Vertrages ist.{{#schliessanlage_zentral}} Die Schlüssel für Haus- und Wohnungseingangstüren gehören zu einer Zentralschließanlage.{{/schliessanlage_zentral}}{{#schliessanlage_einzel}} Die Schlüssel für Haus- und Wohnungseingangstüren gehören zu einer Einzelschließanlage.{{/schliessanlage_einzel}}',
        },
        { id: 'personenzahl', nummeriert: true, text: 'Die Wohnung wird von {{personenzahl}} bewohnt. Änderungen der Personenzahl sind dem Vermieter anzuzeigen, soweit sie für die Betriebskostenabrechnung erheblich sind.' },
      ],
    },
    {
      id: 'mietzeit',
      titel: 'Mietzeit',
      absaetze: [
        { id: 'mietzeit_beginn', nummeriert: true, text: 'Das Mietverhältnis beginnt am {{mietbeginn}}.' },
        { id: 'mietzeit_befristung', nummeriert: true, wenn: 'befristet', text: 'Das Mietverhältnis ist bis zum {{vertragsende}} befristet. Grund der Befristung: {{befristungsgrund}}. Der Mieter kann frühestens vier Monate vor Ablauf vom Vermieter verlangen, ihm binnen eines Monats mitzuteilen, ob der Befristungsgrund noch besteht (§ 575 Abs. 2 BGB).' },
        { id: 'mietzeit_unbefristet', nummeriert: true, wenn: '!befristet', text: 'Das Mietverhältnis läuft auf unbestimmte Zeit.' },
        { id: 'kuendigungsverzicht', nummeriert: true, wenn: 'kuendigungsverzicht', text: 'Beide Parteien verzichten wechselseitig bis zum {{kuendigungsverzicht_bis}} auf ihr Recht zur ordentlichen Kündigung. Das Recht zur außerordentlichen Kündigung bleibt unberührt.' },
        { id: 'wohnungsgeberbestaetigung', text: 'Der Vermieter stellt dem Mieter die Wohnungsgeberbestätigung nach § 19 Abs. 3 des Bundesmeldegesetzes innerhalb von zwei Wochen nach dem Einzug aus. Der Mieter meldet sich innerhalb der gesetzlichen Frist bei der Meldebehörde an.' },
      ],
    },
    {
      id: 'kuendigung',
      titel: 'Kündigung',
      absaetze: [
        { id: 'kuendigung_gesetzlich', nummeriert: true, text: 'Ist das Mietverhältnis auf unbestimmte Zeit geschlossen, kann es von beiden Parteien nach den gesetzlichen Vorschriften gekündigt werden. Für den Mieter beträgt die Kündigungsfrist drei Monate.' },
        { id: 'kuendigung_form', nummeriert: true, text: 'Die Kündigung muss schriftlich erfolgen und spätestens am dritten Werktag eines Kalendermonats zugehen, um zum Ablauf des übernächsten Monats zu wirken. Maßgeblich ist der Zugang, nicht die Absendung.' },
        { id: 'kuendigung_vermieter', nummeriert: true, text: 'Der Vermieter kann nur kündigen, wenn er ein berechtigtes Interesse an der Beendigung hat (§ 573 BGB). Die Kündigung ist zu begründen. Der Mieter kann der Kündigung nach §§ 574 bis 574b BGB widersprechen und die Fortsetzung des Mietverhältnisses verlangen, wenn die Beendigung für ihn eine Härte bedeuten würde; der Widerspruch ist spätestens zwei Monate vor Beendigung schriftlich zu erklären.' },
        { id: 'kuendigung_fristlos', nummeriert: true, text: 'Jede Partei kann das Mietverhältnis aus wichtigem Grund fristlos kündigen (§§ 543, 569 BGB).' },
      ],
    },
    {
      id: 'miete',
      titel: 'Mietzins, Betriebskosten und weitere Nebenkosten',
      absaetze: [
        { id: 'nettokaltmiete', nummeriert: true, linksbuendig: true, text: 'Die monatliche Nettokaltmiete beträgt {{kaltmiete}} (in Worten: {{kaltmiete_in_worten}}).' },
        { id: 'betriebskosten_inklusiv', nummeriert: true, wenn: 'betriebskosten_inklusiv', text: 'Mit der Miete nach Ziffer 1 sind sämtliche Betriebskosten abgegolten. Eine gesonderte Umlage findet nicht statt.' },
        { id: 'betriebskosten_umlage', nummeriert: true, wenn: '!betriebskosten_inklusiv', text: 'Neben der Miete trägt der Mieter die nachstehend im Einzelnen benannten Betriebskosten im Sinne des § 556 Abs. 1 BGB in Verbindung mit § 2 der Betriebskostenverordnung. Hierauf leistet er eine monatliche {{betriebskosten_art}}. Kosten, die hier nicht benannt sind, werden nicht umgelegt.' },
        { id: 'betriebskosten_tabelle', wenn: '!betriebskosten_inklusiv', block: 'betriebskostentabelle' },
        { id: 'betriebskosten_verteilung', wenn: '!betriebskosten_inklusiv', text: 'Mit „– – –“ gekennzeichnete Positionen sind benannt, aber derzeit nicht Gegenstand der Umlage. Die Kosten werden nach dem in der Tabelle je Position genannten Schlüssel verteilt.{{#verbrauch_umgelegt}} Nach Verbrauch verteilte Kosten werden im Verhältnis des durch Messeinrichtungen erfassten Verbrauchs der Wohnung während der Mietzeit im Abrechnungszeitraum zum erfassten Gesamtverbrauch aller Einheiten des Hauses umgelegt.{{/verbrauch_umgelegt}}' },
        { id: 'betriebskosten_abrechnung', wenn: '!betriebskosten_inklusiv', text: 'Abrechnungszeitraum ist {{abrechnungszeitraum}}. Über die Vorauszahlungen wird jährlich abgerechnet; die Abrechnung ist dem Mieter spätestens zwölf Monate nach Ende des Abrechnungszeitraums mitzuteilen (§ 556 Abs. 3 BGB). Der Mieter kann die Abrechnungsunterlagen nach Terminvereinbarung einsehen. Die Anlage „Betriebskostenverordnung“ ist Bestandteil dieses Vertrages.' },
        { id: 'heizkosten', nummeriert: true, wenn: 'heizkosten_vorauszahlung', text: 'Auf die Kosten der Versorgung mit {{waerme_und_wasser}} leistet der Mieter eine gesonderte monatliche Vorauszahlung von {{heizkosten_vorauszahlung}}. Diese Kosten werden ausschließlich nach den Bestimmungen der Heizkostenverordnung abgerechnet; der verbrauchsabhängige Anteil beträgt {{heizkosten_verbrauchsanteil}} %, der übrige Anteil wird nach der Wohnfläche verteilt. Auf die Kosten der Versorgung mit {{waerme_und_wasser}} wird der auf den Vermieter entfallende Anteil der Kohlendioxidkosten nach dem Kohlendioxidkostenaufteilungsgesetz angerechnet.' },
        { id: 'etagenheizung', nummeriert: true, wenn: { alle: ['!heizkosten_vorauszahlung', 'etagenheizung'] }, text: 'Die Wohnung wird über eine vom Mieter selbst betriebene Etagenheizung mit eigenem Versorgungsvertrag beheizt. Eine Umlage von Heiz- und Warmwasserkosten findet nicht statt; der Mieter trägt die Kosten der jährlichen Wartung als Betriebskosten.' },
        { id: 'zahlung_monatlich', nummeriert: true, linksbuendig: true, text: 'Der Mieter zahlt monatlich:' },
        { id: 'zahlung_tabelle', block: 'zahlungstabelle' },
        { id: 'zahlung_konto', text: 'Die Zahlung erfolgt an: {{mietkonto}}. Als Verwendungszweck sind {{einheit_bezeichnung}} und der Name des Mieters anzugeben.' },
      ],
    },
    {
      id: 'mietaenderung',
      titel: 'Änderung der Miete',
      absaetze: [
        { id: 'staffelmiete', nummeriert: true, wenn: 'staffelmiete', text: 'Die Miete ist eine Staffelmiete im Sinne des § 557a BGB. Sie ändert sich zu den nachstehenden Zeitpunkten auf die jeweils angegebene Nettokaltmiete. Während der Laufzeit der Staffelmiete sind Mieterhöhungen nach § 558 BGB und nach §§ 559 bis 559c BGB ausgeschlossen.' },
        { id: 'staffelplan', wenn: 'staffelmiete', block: 'staffelplan' },
        { id: 'wertsicherung', nummeriert: true, wenn: 'indexmiete', text: 'Wertsicherungsklausel gemäß § 557 b BGB: Verändert sich der vom Statistischen Bundesamt monatlich festgestellte Index für die Lebenshaltung aller privaten Haushalte in Deutschland, Basis 2020=100, gegenüber dem Stand des Vertragsabschlusses oder einer Neuregelung nach oben oder nach unten, so sind die Vertragspartner berechtigt, eine entsprechende prozentuale Erhöhung oder Ermäßigung des Mietzinses durch schriftliche Erklärung gegenüber dem jeweils anderen Vertragspartner geltend zu machen. Der Mietzins muss, von Erhöhungen nach §§ 559 bis 560 BGB abgesehen, jeweils mindestens 1 Jahr unverändert bleiben. Der Mieter schuldet den geänderten Mietzins von dem Beginn des übernächsten Monats an, der auf den Zugang der Erklärung folgt.' },
        { id: 'index_stand', wenn: { alle: ['indexmiete', 'index_basis_bekannt'] }, text: 'Stand bei Vertragsabschluss: {{index_basis_monat}}, {{index_basis_wert}} Punkte.' },
        { id: 'index_daneben', wenn: 'indexmiete', text: 'Während der Geltungsdauer einer Indexierung sind daneben nur Erhöhungen wegen baulicher Änderungen zulässig, die der Vermieter aufgrund von ihm nicht zu vertretender Umstände durchgeführt hat.' },
        { id: 'vergleichsmiete', nummeriert: true, wenn: 'vergleichsmiete', text: 'Der Vermieter kann die Zustimmung zu einer Erhöhung der Miete bis zur ortsüblichen Vergleichsmiete nach §§ 558 bis 558e BGB verlangen. Die Miete muss zum Zeitpunkt des Wirksamwerdens seit fünfzehn Monaten unverändert sein, und das Erhöhungsverlangen darf frühestens ein Jahr nach der letzten Erhöhung gestellt werden.' },
        { id: 'kappung_angespannt', nummeriert: true, wenn: { alle: ['vergleichsmiete', 'angespannter_markt'] }, text: 'Die Wohnung liegt in {{objekt_ort}}, einem Gebiet mit angespanntem Wohnungsmarkt nach der Niedersächsischen Mieterschutzverordnung. Die Miete darf sich innerhalb von drei Jahren um höchstens 15 % erhöhen (§ 558 Abs. 3 S. 2 BGB).' },
        { id: 'kappung', nummeriert: true, wenn: { alle: ['vergleichsmiete', '!angespannter_markt'] }, text: 'Die Miete darf sich innerhalb von drei Jahren um höchstens 20 % erhöhen (§ 558 Abs. 3 BGB).' },
      ],
    },
    {
      id: 'zahlung',
      titel: 'Zahlung der Miete',
      absaetze: [
        { id: 'faelligkeit', nummeriert: true, text: 'Miete und Betriebskosten sind monatlich im Voraus, spätestens am {{faelligkeit_werktag}}. Werktag eines jeden Monats, zu zahlen. Für die Rechtzeitigkeit genügt es, dass der Mieter den Zahlungsauftrag spätestens an diesem Tag bei seinem Zahlungsdienstleister erteilt und sein Konto die erforderliche Deckung aufweist. Verzögerungen im Zahlungsverkehr, die der Mieter nicht zu vertreten hat, gehen nicht zu seinen Lasten.' },
        { id: 'lastschrift', nummeriert: true, wenn: 'lastschrift', text: 'Der Mieter erteilt dem Vermieter ein SEPA-Lastschriftmandat zum Einzug der monatlichen Gesamtzahlung. {{lastschrift_angaben}}. Der Einzug wird dem Mieter mindestens einen Bankarbeitstag vorher angekündigt; die Ankündigung kann auch einmalig für wiederkehrende Einzüge erfolgen. Das Mandat kann jederzeit widerrufen werden.' },
        { id: 'ueberweisung', nummeriert: true, wenn: '!lastschrift', text: 'Ein Lastschriftmandat wird nicht erteilt. Der Mieter überweist die Gesamtzahlung fristgerecht selbst.' },
        { id: 'verzug', nummeriert: true, text: 'Gerät der Mieter mit einer Zahlung in Verzug, hat er dem Vermieter die zur Rechtsverfolgung erforderlichen Kosten zu ersetzen, insbesondere die tatsächlich angefallenen Porto- und Materialkosten einer Mahnung, sowie Verzugszinsen in Höhe von fünf Prozentpunkten über dem Basiszinssatz (§ 288 Abs. 1 BGB). Wird eine Lastschrift aus einem vom Mieter zu vertretenden Grund zurückgegeben, hat er das dem Vermieter hierfür von seinem Kreditinstitut tatsächlich berechnete Entgelt zu erstatten. Dem Mieter bleibt in beiden Fällen der Nachweis vorbehalten, dass ein Schaden nicht oder in wesentlich geringerer Höhe entstanden ist.' },
      ],
    },
    {
      id: 'kaution',
      titel: 'Mietkaution',
      absaetze: [
        { id: 'kaution_keine', wenn: 'kaution_keine', text: 'Eine Mietsicherheit wird nicht vereinbart.' },
        { id: 'kaution_hoehe', nummeriert: true, wenn: '!kaution_keine', text: 'Der Mieter leistet eine Mietsicherheit in Höhe von {{kaution_betrag}} {{kaution_art}}. Die Sicherheit übersteigt nicht das Dreifache der Nettokaltmiete (§ 551 Abs. 1 BGB).' },
        { id: 'kaution_konto', nummeriert: true, wenn: 'kautionskonto', text: 'Die Barkaution ist auf ein gesondertes Konto zu überweisen. Kautionskonto: {{kautionskonto}}. Als Verwendungszweck sind {{einheit_bezeichnung}} und der Name des Mieters anzugeben.' },
        { id: 'kaution_verwertung', nummeriert: true, wenn: '!kaution_keine', text: 'Der Vermieter darf die Sicherheit während des laufenden Mietverhältnisses nur wegen unbestrittener oder rechtskräftig festgestellter Forderungen verwerten. Nach Beendigung des Mietverhältnisses hat er über die Sicherheit abzurechnen; er darf einen angemessenen Teil zurückbehalten, solange eine Betriebskostenabrechnung noch aussteht.' },
        { id: 'aufrechnung', nummeriert: true, wenn: '!kaution_keine', text: 'Gegen Mietforderungen kann der Mieter nur mit unbestrittenen oder rechtskräftig festgestellten Forderungen aufrechnen. Unberührt bleibt sein Recht, mit Forderungen aus §§ 536a, 539 BGB oder aus ungerechtfertigter Bereicherung wegen zu viel gezahlter Miete aufzurechnen oder ein Zurückbehaltungsrecht auszuüben, wenn er die Absicht mindestens einen Monat vor Fälligkeit in Textform angezeigt hat (§ 556b Abs. 2 BGB).' },
      ],
    },
    {
      id: 'schluessel',
      titel: 'Haus- und Wohnungsschlüssel',
      absaetze: [
        { id: 'schluessel_zusaetzlich', nummeriert: true, text: 'Der Mieter darf zusätzliche Schlüssel auf eigene Kosten beschaffen. Gehören die Schlüssel zu einer Schließanlage, ist hierfür die Zustimmung des Vermieters erforderlich; sie darf nur aus sachlichem Grund verweigert werden.' },
        { id: 'schluessel_verlust', nummeriert: true, text: 'Geht ein Schlüssel verloren, ist der Vermieter unverzüglich zu unterrichten. Der Mieter hat die Kosten eines erforderlichen Austauschs von Schloss oder Schließanlage nur zu tragen, wenn er den Verlust zu vertreten hat und der Austausch zur Sicherung des Gebäudes tatsächlich notwendig ist.' },
        { id: 'schluessel_rueckgabe', nummeriert: true, text: 'Bei Beendigung des Mietverhältnisses sind sämtliche Schlüssel zurückzugeben, auch selbst beschaffte.' },
      ],
    },
    {
      id: 'nutzung',
      titel: 'Benutzung der Wohnung und Gebrauchsüberlassung an Dritte',
      absaetze: [
        { id: 'nutzung_wohnzwecke', nummeriert: true, text: 'Die Mieträume sind zu Wohnzwecken vermietet. Eine darüber hinausgehende, insbesondere gewerbliche Nutzung bedarf der vorherigen Zustimmung des Vermieters. Eine freiberufliche oder gewerbliche Tätigkeit ohne Publikumsverkehr und ohne Beschäftigte, die nach außen nicht in Erscheinung tritt, ist zustimmungsfrei.' },
        { id: 'untervermietung', nummeriert: true, text: 'Die Überlassung der Mieträume oder eines Teils davon an Dritte bedarf der vorherigen Erlaubnis des Vermieters. Keiner Erlaubnis bedarf die Aufnahme des Ehegatten oder eingetragenen Lebenspartners, der eigenen Kinder sowie von Personen, die zur Pflege des Mieters oder zur Führung seines Haushalts erforderlich sind. Entsteht für den Mieter nach Vertragsschluss ein berechtigtes Interesse, einen Teil des Wohnraums einem Dritten zu überlassen, kann er die Erlaubnis verlangen (§ 553 Abs. 1 BGB); dies gilt nicht, wenn in der Person des Dritten ein wichtiger Grund liegt, der Wohnraum übermäßig belegt würde oder die Überlassung dem Vermieter aus sonstigen Gründen nicht zuzumuten ist. Ist sie dem Vermieter nur bei angemessener Erhöhung der Miete zuzumuten, kann er die Erlaubnis hiervon abhängig machen (§ 553 Abs. 2 BGB).' },
        { id: 'nutzung_anzeige', nummeriert: true, text: 'Den Ein- und Auszug von Personen, denen der Mieter den Gebrauch überlassen hat, zeigt er dem Vermieter unverzüglich an.' },
      ],
    },
    {
      id: 'versorgungsleitungen',
      titel: 'Elektrizität und andere Versorgungsleitungen',
      absaetze: [
        { id: 'leitungen_kapazitaet', nummeriert: true, text: 'Die Leitungsnetze für Strom, Gas und Wasser dürfen nur in dem Umfang in Anspruch genommen werden, in dem keine Überlastung eintritt. Reicht die vorhandene Kapazität für einen üblichen Haushaltsbedarf nicht aus, hat der Vermieter sie auf eigene Kosten anzupassen.' },
        { id: 'leitungen_stoerung', nummeriert: true, text: 'Störungen und Schäden an Versorgungsleitungen sind dem Vermieter unverzüglich anzuzeigen. Bei Gefahr sorgt der Mieter für die sofortige Abschaltung.' },
        { id: 'leitungen_frost', nummeriert: true, text: 'Der Mieter schützt die in seinem Bereich liegenden Wasserleitungen vor Frost, soweit ihm dies möglich und zumutbar ist.' },
      ],
    },
    {
      id: 'tierhaltung',
      titel: 'Tierhaltung',
      absaetze: [
        { id: 'kleintiere', nummeriert: true, text: 'Die Haltung von Kleintieren, die in geschlossenen Behältnissen gehalten werden und von denen keine Beeinträchtigung der Mietsache und keine Störung der übrigen Hausbewohner ausgeht — insbesondere Zierfische, Ziervögel, Hamster, Meerschweinchen und Kaninchen —, ist ohne Erlaubnis gestattet.' },
        { id: 'tiere_erlaubnis', nummeriert: true, text: 'Die Haltung sonstiger Tiere, insbesondere von Hunden und Katzen, bedarf der vorherigen Erlaubnis des Vermieters. Der Mieter hat Anspruch auf Erteilung, wenn eine Abwägung der beiderseitigen Interessen und der Interessen der übrigen Hausbewohner ergibt, dass die Tierhaltung zum vertragsgemäßen Gebrauch gehört; dabei sind Art, Größe, Zahl und Verhalten des Tieres, Größe und Zustand der Wohnung sowie die Verhältnisse im Haus zu berücksichtigen. Die Erlaubnis darf nicht ohne sachlichen Grund verweigert werden.' },
        { id: 'tiere_widerruf', nummeriert: true, text: 'Die Erlaubnis gilt für das jeweils benannte Tier und kann aus wichtigem Grund widerrufen werden, insbesondere wenn von dem Tier trotz Abmahnung eine erhebliche Störung oder Gefährdung ausgeht.' },
      ],
    },
    {
      id: 'antennen',
      titel: 'Außenantennen und Empfangsanlagen',
      absaetze: [
        { id: 'antennen_erlaubnis', nummeriert: true, text: 'Die Anbringung von Antennen außerhalb der Mieträume, einschließlich Parabolantennen, bedarf der vorherigen Erlaubnis des Vermieters. Der Mieter hat Anspruch auf Erteilung, wenn er ein besonderes Informationsinteresse hat, das über die vorhandenen Empfangsmöglichkeiten hinausgeht und nicht anderweitig gedeckt werden kann. Der Vermieter kann den Anbringungsort bestimmen, eine fachgerechte Montage sowie eine Sicherheit für den Rückbau verlangen.' },
        { id: 'antennen_gemeinschaft', nummeriert: true, text: 'Ist eine Gemeinschaftsempfangsanlage vorhanden, darf der Mieter sie nutzen.' },
      ],
    },
    {
      id: 'feuerstaetten',
      titel: 'Feuerstätten',
      absaetze: [
        { id: 'feuerstaetten_betrieb', nummeriert: true, text: 'Mitvermietete Feuerstätten sind vom Mieter in betriebssicherem Zustand zu halten und der vorgeschriebenen Feuerstättenschau zu unterziehen.' },
        { id: 'feuerstaetten_eigene', nummeriert: true, text: 'Das Einbringen eigener Feuerstätten bedarf der Erlaubnis des Vermieters. Erforderliche behördliche Genehmigungen holt der Mieter auf eigene Kosten ein. Die Lagerung von Brennstoffen ist nur an den vom Vermieter bezeichneten Stellen und nach den gesetzlichen Vorschriften zulässig.' },
        { id: 'feuerstaetten_haftung', nummeriert: true, text: 'Für Schäden aus dem Aufstellen, dem Betrieb oder dem Abbau eigener Feuerstätten haftet der Mieter, soweit er sie zu vertreten hat.' },
      ],
    },
    {
      id: 'schoenheitsreparaturen',
      titel: 'Schönheitsreparaturen',
      absaetze: [
        { id: 'schoenheit_vermieter_renoviert', wenn: { alle: ['!schoenheitsreparaturen', 'uebergabe_renoviert'] }, text: 'Die Schönheitsreparaturen verbleiben beim Vermieter (§ 535 Abs. 1 S. 2 BGB).' },
        { id: 'schoenheit_vermieter_unrenoviert', wenn: { alle: ['!schoenheitsreparaturen', '!uebergabe_renoviert'] }, text: 'Die Wohnung wird nicht renoviert übergeben. Die Schönheitsreparaturen verbleiben deshalb beim Vermieter (§ 535 Abs. 1 S. 2 BGB).' },
        { id: 'schoenheit_umfang', nummeriert: true, wenn: 'schoenheitsreparaturen', text: 'Der Mieter führt auf eigene Kosten die Schönheitsreparaturen fachgerecht durch. Die Schönheitsreparaturen umfassen insbesondere Tapezieren, Anstreichen der Wände und Decken, das Streichen der Fußböden, Heizkörper sowie sämtlicher Versorgungsleitungen, Innenanstrich der Fenster, Türen sowie sämtlicher anderer Holzteile der Mieträume einschließlich der Einbaumöbel.' },
        { id: 'schoenheit_fristen', nummeriert: true, wenn: 'schoenheitsreparaturen', text: 'Während der Dauer des Mietverhältnisses hat der Mieter die Schönheitsreparaturen im Allgemeinen und nach Notwendigkeit in folgenden Zeitabständen durchzuführen:' },
        { id: 'schoenheit_frist_nassraeume', linksbuendig: true, wenn: 'schoenheitsreparaturen', text: 'alle 5 Jahre: Küchen, Bäder, Duschen und Toiletten' },
        { id: 'schoenheit_frist_wohnraeume', linksbuendig: true, wenn: 'schoenheitsreparaturen', text: 'alle 7 Jahre: Wohn- und Schlafräume, Flure, Dielen und alle Nebenräume.' },
        { id: 'schoenheit_auszug', nummeriert: true, wenn: 'schoenheitsreparaturen', text: 'Der Mieter ist auch bei Beendigung des Mietverhältnisses, gem. § 14 Nr. 2, verpflichtet, die allgemeinen Schönheitsreparaturen bei Notwendigkeit durchzuführen, wenn die Zeitabstände nach den vorstehenden Punkten 1) und 2) seit Übergabe der Mietsache bzw. seit den letzten durchgeführten Schönheitsreparaturen verstrichen sind und die Arbeiten eine Notwendigkeit darstellen.' },
      ],
    },
    {
      id: 'kleinreparaturen',
      titel: 'Kleinreparaturen',
      absaetze: [
        { id: 'kleinreparatur_einzel', nummeriert: true, text: 'Der Mieter trägt die Kosten einer Kleinreparatur, wenn diese im Einzelfall {{kleinreparatur_einzelgrenze}} einschließlich Umsatzsteuer nicht übersteigen. Übersteigen die Kosten im Einzelfall diesen Betrag, trägt der Vermieter sie in voller Höhe.' },
        { id: 'kleinreparatur_jahr', nummeriert: true, text: 'Innerhalb eines Kalenderjahres ist die Kostentragung auf {{kleinreparatur_jahresgrenze_prozent}} % der Jahresnettokaltmiete nach § 4 Ziff. 1 begrenzt.' },
        { id: 'kleinreparatur_umfang', nummeriert: true, text: 'Kleinreparaturen sind Maßnahmen zur Behebung von Schäden ausschließlich an solchen Gegenständen innerhalb der Mieträume, die dem direkten und häufigen Zugriff des Mieters unterliegen, nämlich an den Installationsgegenständen für Elektrizität, Wasser und Gas, den Heiz- und Kocheinrichtungen, den Fenster- und Türverschlüssen sowie den Verschlussvorrichtungen von Fensterläden und Rollläden. Nicht erfasst sind Bauteile im Inneren von Geräten und Anlagen, insbesondere von Thermen, Heizkesseln, Warmwasserbereitern und Rollladenkästen.' },
        { id: 'kleinreparatur_beauftragung', nummeriert: true, text: 'Die Beauftragung des Handwerkers obliegt dem Vermieter. Der Mieter schuldet nur die Kostentragung, nicht die Durchführung der Reparatur.' },
      ],
    },
    {
      id: 'obhut',
      titel: 'Obhutspflicht und Schäden',
      absaetze: [
        { id: 'obhut_behandlung', nummeriert: true, text: 'Der Mieter hat die Mieträume schonend zu behandeln, ausreichend zu lüften und zu beheizen.' },
        { id: 'obhut_schaeden', nummeriert: true, text: 'Schäden an den Mieträumen und am Gebäude hat der Mieter zu ersetzen, soweit er sie zu vertreten hat. Für das Verschulden von Haushaltsangehörigen, Untermietern und Besuchern hat er einzustehen, soweit er ihnen den Gebrauch überlassen hat. Veränderungen und Verschlechterungen durch den vertragsgemäßen Gebrauch hat der Mieter nicht zu vertreten (§ 538 BGB).' },
        { id: 'obhut_anzeige', nummeriert: true, text: 'Der Mieter zeigt dem Vermieter jeden Mangel und jeden Schaden unverzüglich an (§ 536c BGB). Für Folgeschäden, die durch eine unterlassene Anzeige entstehen, haftet er.' },
      ],
    },
    {
      id: 'ersatzvornahme',
      titel: 'Ersatzvornahme und Schadensersatz',
      absaetze: [
        { id: 'ersatzvornahme_text', text: 'Verletzt der Mieter eine Pflicht aus §§ 14 bis 16, kann der Vermieter nach erfolgloser Abmahnung und Fristsetzung die erforderlichen Maßnahmen auf Kosten des Mieters durchführen lassen oder Schadensersatz nach §§ 280, 281 BGB verlangen. Der Vermieter hat die Höhe des Schadens nachzuweisen; eine Bindung an einen bestimmten Handwerksbetrieb wird nicht vereinbart.' },
      ],
    },
    {
      id: 'veraenderungen',
      titel: 'Veränderungen der Mietsache durch den Mieter',
      absaetze: [
        { id: 'veraenderung_erlaubnis', nummeriert: true, text: 'Bauliche Veränderungen an und in den Mieträumen bedürfen der vorherigen Erlaubnis des Vermieters. Das gilt auch für Änderungen der Installationen sowie für das Anbringen von Markisen, Außenjalousien und festen Balkonhalterungen.' },
        { id: 'veraenderung_554', nummeriert: true, text: 'Unberührt bleibt der Anspruch des Mieters nach § 554 BGB auf Erlaubnis baulicher Veränderungen, die dem Gebrauch durch Menschen mit Behinderungen, dem Laden elektrisch betriebener Fahrzeuge, dem Einbruchsschutz oder der Stromerzeugung durch Steckersolargeräte dienen. Der Vermieter kann die Erlaubnis in diesen Fällen nur verweigern, wenn ihm die Maßnahme auch unter Würdigung der Mieterinteressen nicht zuzumuten ist. Er kann sie davon abhängig machen, dass eine Fachfirma ausführt, ein geeigneter Anbringungsort gewählt wird und der Mieter für den Rückbau eine Sicherheit leistet.' },
        { id: 'veraenderung_kosten', nummeriert: true, text: 'Die mit der Veränderung verbundenen Kosten trägt der Mieter.' },
        { id: 'veraenderung_wegnahme', nummeriert: true, text: 'Bei Beendigung des Mietverhältnisses darf der Mieter eigene Einrichtungen wegnehmen; er hat sie zuvor dem Vermieter zur Übernahme anzubieten. Übernimmt der Vermieter sie, hat er einen angemessenen Ausgleich zu leisten. Macht er davon keinen Gebrauch, kann er die Wiederherstellung des ursprünglichen Zustands verlangen, soweit dies zumutbar ist.' },
      ],
    },
    {
      id: 'erhaltung_modernisierung',
      titel: 'Erhaltungs- und Modernisierungsmaßnahmen des Vermieters',
      absaetze: [
        { id: 'erhaltung', nummeriert: true, text: 'Der Mieter hat Erhaltungsmaßnahmen zu dulden (§ 555a BGB). Aufwendungen, die ihm dadurch entstehen, hat der Vermieter zu ersetzen.' },
        { id: 'modernisierung_duldung', nummeriert: true, text: 'Modernisierungsmaßnahmen hat der Mieter nach Maßgabe der §§ 555b bis 555e BGB zu dulden. Der Vermieter kündigt sie spätestens drei Monate vor Beginn in Textform an und teilt Art, Umfang, Beginn, voraussichtliche Dauer und die zu erwartende Mieterhöhung mit. Der Mieter kann bis zum Ablauf des Monats, der auf den Zugang folgt, außerordentlich zum Ablauf des übernächsten Monats kündigen (§ 555e BGB).' },
        { id: 'modernisierung_erhoehung', nummeriert: true, text: 'Nach Durchführung von Modernisierungsmaßnahmen kann der Vermieter die Miete nach Maßgabe der §§ 559 bis 559c BGB in der jeweils geltenden Fassung erhöhen. Umlagefähig sind die aufgewendeten Kosten abzüglich ersparter Erhaltungsaufwendungen und abzüglich Drittmitteln; die Kappungsgrenzen des § 559 Abs. 3a BGB sind einzuhalten. Die Erhöhung ist in Textform zu erklären und darin zu berechnen.' },
      ],
    },
    {
      id: 'betreten',
      titel: 'Betreten der Mieträume',
      absaetze: [
        { id: 'betreten_anlass', nummeriert: true, text: 'Der Vermieter oder von ihm Beauftragte dürfen die Mieträume nur betreten, wenn hierfür ein konkreter sachlicher Grund besteht, insbesondere Ablesung, Wartung, Erhaltungs- oder Modernisierungsmaßnahmen, Prüfung eines angezeigten Mangels oder Vorbereitung einer Neuvermietung oder eines Verkaufs.' },
        { id: 'betreten_termin', nummeriert: true, text: 'Der Termin ist mindestens drei Werktage vorher in Textform anzukündigen und mit dem Mieter abzustimmen. Termine sind auf Montag bis Freitag zwischen 9.00 und 19.00 Uhr sowie Samstag zwischen 10.00 und 14.00 Uhr zu legen, soweit der Mieter nicht einem anderen Termin zustimmt; an Sonn- und Feiertagen findet keine Besichtigung statt. Auf Verhinderungen des Mieters ist Rücksicht zu nehmen. Ein anlassloses Betretungsrecht besteht nicht.' },
        { id: 'betreten_gefahr', nummeriert: true, text: 'Bei Gefahr im Verzug darf der Vermieter die Mieträume auch ohne Ankündigung betreten oder öffnen lassen. Die Kosten trägt der Mieter nur, wenn er die Gefahr zu vertreten hat.' },
      ],
    },
    {
      id: 'hausordnung',
      titel: 'Hausordnung',
      absaetze: [
        { id: 'hausordnung_bestandteil', nummeriert: true, text: 'Die als Anlage beigefügte Hausordnung ist Bestandteil dieses Vertrages; der Mieter bestätigt mit seiner Unterschrift unter diesen Vertrag, dass er sie erhalten hat.' },
        { id: 'hausordnung_vorrang', nummeriert: true, text: 'Die Hausordnung regelt ausschließlich die Art und Weise der Ausübung des Mietgebrauchs; sie schränkt den nach § 1 vereinbarten Umfang nicht ein. Bei Widersprüchen geht dieser Vertrag vor.' },
        { id: 'hausordnung_aenderung', nummeriert: true, text: 'Der Vermieter kann die Hausordnung ändern, soweit dies zur Wahrung von Sicherheit, Ordnung und Sauberkeit im Haus, zur Anpassung an geänderte gesetzliche oder behördliche Vorgaben oder an geänderte technische Einrichtungen erforderlich ist, die Änderung den Mietgebrauch nicht einschränkt und für den Mieter zumutbar ist. Die Änderung ist mit einer Frist von einem Monat in Textform mitzuteilen. Weitergehende Änderungen bedürfen der Zustimmung des Mieters.' },
      ],
    },
    {
      id: 'beendigung',
      titel: 'Beendigung des Mietverhältnisses',
      absaetze: [
        { id: 'rueckgabe_besenrein', nummeriert: true, text: 'Bei Beendigung des Mietverhältnisses hat der Mieter die Mieträume vollständig geräumt und besenrein zurückzugeben. Besenrein bedeutet, dass grobe Verschmutzungen zu beseitigen und alle eingebrachten Gegenstände zu entfernen sind. Eine darüber hinausgehende Reinigungs- oder Renovierungspflicht besteht nur, soweit der Mieter Verschmutzungen oder Schäden zu vertreten hat, die über die vertragsgemäße Abnutzung hinausgehen.' },
        { id: 'rueckgabe_schluessel', nummeriert: true, text: 'Sämtliche Schlüssel, auch selbst beschaffte, sind spätestens bei Beendigung des Mietverhältnisses zurückzugeben. Die Anzahl ergibt sich aus dem Übergabeprotokoll.' },
        { id: 'rueckgabe_protokoll', nummeriert: true, text: 'Der Zustand der Mieträume wird bei Rückgabe in einem gemeinsamen Übergabeprotokoll festgehalten. Beide Parteien können hierzu Zeugen hinzuziehen.' },
        { id: 'vorzeitiger_auszug', nummeriert: true, text: 'Zieht der Mieter vor Ende des Mietverhältnisses aus, bleiben seine Pflichten aus diesem Vertrag bis zum Ende bestehen.' },
      ],
    },
    {
      id: 'mehrere_mieter',
      titel: 'Mehrere Mieter, Eintritt in das Mietverhältnis',
      absaetze: [
        { id: 'gesamtschuldner', nummeriert: true, wenn: 'mehrere_mieter', text: 'Alle als Mieter benannten Personen haften für die Verpflichtungen aus diesem Vertrag als Gesamtschuldner.' },
        { id: 'empfangsvollmacht', nummeriert: true, wenn: 'mehrere_mieter', text: 'Jeder Mieter bevollmächtigt die übrigen Mieter, Erklärungen des Vermieters entgegenzunehmen. Die Vollmacht kann jederzeit durch schriftliche Erklärung gegenüber dem Vermieter widerrufen werden.' },
        { id: 'kuendigung_gemeinsam', nummeriert: true, wenn: 'mehrere_mieter', text: 'Eine Kündigung des Mietverhältnisses muss von allen Mietern gemeinsam erklärt und gegenüber allen Mietern ausgesprochen werden.' },
        { id: 'eintritt_tod', nummeriert: true, text: 'Stirbt ein Mieter, treten die in §§ 563, 563a BGB benannten Personen an seiner Stelle oder gemeinsam mit den übrigen Mietern in das Mietverhältnis ein. Das gesetzliche Sonderkündigungsrecht der eintretenden Personen und des Vermieters bleibt unberührt.' },
        { id: 'mieterwechsel', nummeriert: true, text: 'Ein Wechsel in der Person des Mieters im Übrigen bedarf einer schriftlichen Vereinbarung aller Beteiligten.' },
      ],
    },
    {
      id: 'uebergabe',
      titel: 'Zustand der Mieträume bei Übergabe',
      absaetze: [
        { id: 'uebergabe_protokoll', nummeriert: true, text: 'Der Zustand der Mieträume und der mitvermieteten Einrichtungen wird bei Übergabe in einem von beiden Parteien unterzeichneten Übergabeprotokoll festgehalten; dieses ist Bestandteil dieses Vertrages.' },
        { id: 'uebergabe_zustand', nummeriert: true, text: 'Die Wohnung wird {{uebergabezustand}} übergeben.' },
        { id: 'gewaehrleistung', nummeriert: true, text: 'Die gesetzlichen Rechte des Mieters bei Mängeln der Mietsache, insbesondere das Recht zur Mietminderung nach § 536 BGB, bleiben unberührt. Ein Ausschluss der Gewährleistung wird nicht vereinbart. Der Mieter hat Mängel unverzüglich anzuzeigen (§ 536c BGB).' },
      ],
    },
    {
      id: 'individuelle_vereinbarungen',
      titel: 'Individuelle Vereinbarungen',
      absaetze: [
        { id: 'zusatzvereinbarungen', wenn: 'zusatzvereinbarungen', block: 'zusatzvereinbarungen' },
        { id: 'keine_zusatzvereinbarungen', wenn: '!zusatzvereinbarungen', text: 'Individuelle Vereinbarungen wurden nicht getroffen.' },
      ],
    },
    {
      id: 'datenschutz',
      titel: 'Datenschutz',
      absaetze: [
        { id: 'datenschutz_verarbeitung', text: 'Der Vermieter verarbeitet die im Rahmen dieses Mietverhältnisses erhobenen personenbezogenen Daten des Mieters zur Begründung, Durchführung und Beendigung des Mietverhältnisses. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO. Einzelheiten zu Zwecken, Empfängern, Speicherdauer und den Rechten des Mieters ergeben sich aus der beigefügten Datenschutzinformation nach Art. 13 DSGVO. Verantwortlicher ist {{vermieter_firma}}, {{vermieter_anschrift}}.' },
        { id: 'datenschutz_mietspiegel', text: 'Eine Weitergabe von Vertragsdaten zu Zwecken der Mietspiegelerstellung erfolgt nur aufgrund einer gesonderten, freiwilligen und jederzeit widerruflichen Einwilligung des Mieters. Der Abschluss dieses Vertrages hängt nicht von ihr ab.' },
      ],
    },
    {
      id: 'schlussbestimmungen',
      titel: 'Schlussbestimmungen',
      absaetze: [
        { id: 'fruehere_vereinbarungen', nummeriert: true, text: 'Mit Beginn des Mietverhältnisses treten frühere Vereinbarungen der Parteien über diese Mietsache außer Kraft. Mündliche Nebenabreden bestehen nicht.' },
        { id: 'schriftform', nummeriert: true, text: 'Änderungen und Ergänzungen dieses Vertrages bedürfen der Schriftform. Das gilt auch für die Änderung dieser Schriftformklausel.' },
        { id: 'salvatorisch', nummeriert: true, text: 'Sollte eine Bestimmung dieses Vertrages unwirksam sein oder werden, bleibt die Wirksamkeit der übrigen Bestimmungen unberührt. An die Stelle der unwirksamen Bestimmung treten die gesetzlichen Vorschriften.' },
      ],
    },
  ],
};
