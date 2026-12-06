import { describe, expect, it } from 'vitest';

import {
  aendereGeruest,
  alsGeruest,
  alsLesetext,
  beispielKontext,
  BEDINGUNGEN,
  benutzteBausteine,
  FETT_AN,
  FETT_AUS,
  GeruestFehler,
  PLATZHALTER,
  pruefeGeruest,
  rendereGeruest,
  vergleicheGerueste,
  zerlegeText,
  type Vertragsgeruest,
} from '../../../supabase/functions/_shared/mietvertragGeruest.ts';
import { STARTGERUEST } from '../../../supabase/functions/_shared/mietvertragStartgeruest.ts';
import { beispielVertragsdaten, BEISPIEL_VARIANTEN } from './beispielvertrag';
import { hatBlocker, pruefeVertragsdaten } from './pflichtpruefung';
import { ohneAuszeichnung } from './vertragsLayout';
import { wohnraumParagraphen } from './wohnraumKlauseln';

// Vertragsgerüst (06.12.2026): Der Text des Mietvertrags steht als Gerüst in der Datenbank. Die Startfassung ergibt
// Wort für Wort den bisherigen Vertrag (Abgleich über 1006 Varianten in .tmp/validierung-geruest/abgleich.ts).

const klein = (): Vertragsgeruest => ({
  format: 1,
  titel: 'Mietvertrag',
  einleitung: 'wird vereinbart:',
  paragraphen: [
    {
      id: 'eins',
      titel: 'Miete',
      absaetze: [
        { id: 'miete', text: 'Die Miete beträgt **{{kaltmiete}}**.', nummeriert: true },
        { id: 'lastschrift', text: 'Sie wird abgebucht.', nummeriert: true, wenn: 'lastschrift' },
        { id: 'faellig', text: 'Fällig am {{faelligkeit_werktag}}. Werktag{{#lastschrift}} per Einzug{{/lastschrift}}{{^lastschrift}} per Überweisung{{/lastschrift}}.', nummeriert: true },
      ],
    },
    { id: 'zwei', titel: 'Befristung', wenn: 'befristet', absaetze: [{ id: 'ende', text: 'Endet am {{vertragsende}}.' }] },
    { id: 'drei', titel: 'Schluss', absaetze: [{ id: 'kosten', block: 'betriebskostentabelle' }, { id: 'zusatz', block: 'zusatzvereinbarungen' }] },
  ],
});

const kontext = (bedingungen: Record<string, boolean> = {}) => ({
  werte: { kaltmiete: '500,00 €', faelligkeit_werktag: 'dritten', vertragsende: '31.12.2028' },
  bedingungen: { lastschrift: false, befristet: false, ...bedingungen },
  bloecke: { betriebskostentabelle: [{ text: '[Tabelle]' }], zusatzvereinbarungen: [] },
});

describe('Startgerüst', () => {
  it('besteht die Prüfung ohne Fehler und Hinweise', () => {
    expect(pruefeGeruest(STARTGERUEST)).toEqual({ fehler: [], hinweise: [] });
  });

  it('benutzt nur Bausteine aus dem Katalog', () => {
    const b = benutzteBausteine(STARTGERUEST);
    for (const p of b.platzhalter) expect(PLATZHALTER, p).toHaveProperty(p);
    for (const x of b.bedingungen) expect(BEDINGUNGEN, x).toHaveProperty(x);
    expect(b.bloecke).toEqual(['betriebskostentabelle', 'staffelplan', 'zahlungstabelle', 'zusatzvereinbarungen']);
  });

  it('übersteht JSON wie in der Datenbank unverändert', () => {
    expect(JSON.parse(JSON.stringify(STARTGERUEST))).toEqual(STARTGERUEST);
  });

  it('rendert jeden Beispielvertrag ohne Fehler', () => {
    for (const v of BEISPIEL_VARIANTEN) {
      const d = beispielVertragsdaten(v.wert);
      expect(hatBlocker(pruefeVertragsdaten(d)), v.wert).toBe(false);
      expect(wohnraumParagraphen(d, STARTGERUEST).length).toBeGreaterThan(20);
    }
  });
});

describe('Text zerlegen', () => {
  it('erkennt Platzhalter und verschachtelte Abschnitte', () => {
    expect(zerlegeText('a {{kaltmiete}} {{#lastschrift}}b{{^befristet}}c{{/befristet}}{{/lastschrift}}')).toEqual([
      { art: 'text', text: 'a ' },
      { art: 'platzhalter', name: 'kaltmiete' },
      { art: 'text', text: ' ' },
      { art: 'abschnitt', name: 'lastschrift', nicht: false, inhalt: [{ art: 'text', text: 'b' }, { art: 'abschnitt', name: 'befristet', nicht: true, inhalt: [{ art: 'text', text: 'c' }] }] },
    ]);
  });

  it('weist offene, falsch geschlossene und vertippte Stellen ab', () => {
    expect(() => zerlegeText('{{#lastschrift}}x')).toThrow(GeruestFehler);
    expect(() => zerlegeText('{{#lastschrift}}x{{/befristet}}')).toThrow(/Namen müssen gleich/);
    expect(() => zerlegeText('x{{/lastschrift}}')).toThrow(/schließt nichts/);
    expect(() => zerlegeText('{{ Kaltmiete }}')).toThrow(/Ungültige Klammern/);
  });
});

describe('Rendern', () => {
  it('nummeriert Paragraphen und Absätze ohne Lücken, wenn etwas wegfällt', () => {
    const r = rendereGeruest(klein(), kontext());
    expect(r.map((p) => `${p.nummer} ${p.titel}`)).toEqual(['§ 1 Miete', '§ 2 Schluss']);
    expect(r[0].absaetze.map((a) => (a as { nummer?: string }).nummer)).toEqual(['1.', '2.']);
    expect(ohneAuszeichnung((r[0].absaetze[1] as { text: string }).text)).toBe('Fällig am dritten. Werktag per Überweisung.');

    const mit = rendereGeruest(klein(), kontext({ lastschrift: true, befristet: true }));
    expect(mit.map((p) => p.nummer)).toEqual(['§ 1', '§ 2', '§ 3']);
    expect(mit[0].absaetze.map((a) => (a as { nummer?: string }).nummer)).toEqual(['1.', '2.', '3.']);
    expect((mit[0].absaetze[2] as { text: string }).text).toContain('per Einzug');
  });

  it('setzt **fett** in die Zeichen des Layouts um', () => {
    const r = rendereGeruest(klein(), kontext());
    expect((r[0].absaetze[0] as { text: string }).text).toBe(`Die Miete beträgt ${FETT_AN}500,00 €${FETT_AUS}.`);
  });

  it('bricht bei einem Platzhalter ohne Wert ab, statt „undefined“ zu drucken', () => {
    const k = kontext({ befristet: true });
    delete (k.werte as Record<string, string | undefined>).vertragsende;
    expect(() => rendereGeruest(klein(), k)).toThrow(/vertragsende/);
  });

  it('fügt Blöcke als fertige Absätze ein; ein leerer Block druckt nichts', () => {
    const r = rendereGeruest(klein(), kontext());
    expect(r[1].absaetze).toEqual([{ text: '[Tabelle]' }]);
  });

  it('macht aus dem Startgerüst mit Beispielwerten lesbaren Text', () => {
    const text = alsLesetext(STARTGERUEST, rendereGeruest(STARTGERUEST, beispielKontext()));
    expect(text.startsWith('Mietvertrag\n\n[Vertragsparteien] wird folgender Mietvertrag vereinbart:')).toBe(true);
    expect(text).toMatch(/^§ 1 /m);
    expect(text).not.toContain(FETT_AN);
  });
});

describe('Prüfen', () => {
  const fehlerVon = (aendern: (g: Vertragsgeruest) => void) => {
    const g = klein();
    aendern(g);
    return pruefeGeruest(g).fehler.join(' | ');
  };

  it('findet doppelte ids, unbekannte Bausteine und Felder', () => {
    expect(fehlerVon((g) => (g.paragraphen[1].absaetze[0].id = 'miete'))).toMatch(/„miete“ kommt doppelt vor/);
    expect(fehlerVon((g) => (g.paragraphen[0].absaetze[0].text = '{{warmmiete}}'))).toMatch(/\{\{warmmiete\}\} gibt es nicht/);
    expect(fehlerVon((g) => (g.paragraphen[0].absaetze[0].wenn = 'haustiere'))).toMatch(/„haustiere“ gibt es nicht/);
    expect(fehlerVon((g) => (g.paragraphen[2].absaetze[0].block = 'grundriss'))).toMatch(/Block „grundriss“/);
    expect(fehlerVon((g) => ((g.paragraphen[0] as unknown as Record<string, unknown>).nummer = '§ 1'))).toMatch(/unbekanntes Feld „nummer“/);
    expect(fehlerVon((g) => (g.paragraphen[0].absaetze[0].text = 'nur **halb'))).toMatch(/paarweise/);
    expect(fehlerVon((g) => (g.paragraphen[0].absaetze[0].text = `x${FETT_AN}`))).toMatch(/Steuerzeichen/);
    expect(fehlerVon((g) => (g.paragraphen[0].id = 'Miete 1'))).toMatch(/id muss klein/);
  });

  it('verlangt die Bedingung für Platzhalter, die nur unter ihr einen Wert haben', () => {
    expect(fehlerVon((g) => (g.paragraphen[0].absaetze[0].text = 'Ende {{vertragsende}}'))).toMatch(/nur einen Wert, wenn „befristet“/);
    // im Abschnitt, am Absatz oder am Paragraphen ist es in Ordnung
    expect(fehlerVon((g) => (g.paragraphen[0].absaetze[0].text = '{{#befristet}}Ende {{vertragsende}}{{/befristet}}'))).toBe('');
    expect(fehlerVon((g) => Object.assign(g.paragraphen[0].absaetze[0], { text: 'Ende {{vertragsende}}', wenn: { alle: ['befristet', 'lastschrift'] } }))).toBe('');
    // „eine von“ reicht nicht: dann kann der Wert fehlen
    expect(fehlerVon((g) => Object.assign(g.paragraphen[0].absaetze[0], { text: 'Ende {{vertragsende}}', wenn: { eine: ['befristet', 'lastschrift'] } }))).toMatch(/nur einen Wert/);
  });

  it('weist kaputte Grundformen ab und warnt bei fehlender Kostentabelle', () => {
    expect(pruefeGeruest(null).fehler).toEqual(['Das Gerüst muss ein Objekt sein.']);
    expect(pruefeGeruest({ ...klein(), format: 2 }).fehler).toContain('format muss 1 sein.');
    expect(pruefeGeruest({ ...klein(), paragraphen: [] }).fehler).toContain('paragraphen: mindestens ein Paragraph.');
    const ohne = klein();
    ohne.paragraphen[2].absaetze = [{ id: 'x', text: 'Schluss.' }];
    expect(pruefeGeruest(ohne).hinweise.join(' ')).toMatch(/Betriebskostentabelle fehlt/);
    expect(() => alsGeruest({ format: 1 })).toThrow(GeruestFehler);
  });
});

describe('Ändern', () => {
  it('führt alle Aktionen aus und lässt das Original unberührt', () => {
    const alt = klein();
    const vorher = JSON.stringify(alt);
    const { geruest, betroffen, ersetzungen } = aendereGeruest(alt, [
      { aktion: 'kopf_setzen', titel: 'Wohnungsmietvertrag' },
      { aktion: 'paragraph_einfuegen', nach: 'eins', paragraph: { id: 'tiere', titel: 'Tierhaltung', absaetze: [{ id: 'tiere_1', text: 'Kleintiere sind erlaubt.' }] } },
      { aktion: 'absatz_einfuegen', paragraph: 'tiere', nach: 'tiere_1', absatz: { id: 'tiere_2', text: 'Hunde nach Zustimmung.' } },
      { aktion: 'absatz_aendern', id: 'lastschrift', text: 'Sie wird eingezogen.', wenn: null },
      { aktion: 'paragraph_verschieben', id: 'drei', nach: null },
      { aktion: 'absatz_entfernen', id: 'faellig' },
      { aktion: 'text_ersetzen', suchen: 'Miete', ersetzen: 'Nettokaltmiete' },
    ]);
    expect(JSON.stringify(alt)).toBe(vorher);
    expect(geruest.titel).toBe('Wohnungsmietvertrag');
    expect(geruest.paragraphen.map((p) => p.id)).toEqual(['drei', 'eins', 'tiere', 'zwei']);
    expect(geruest.paragraphen[1].absaetze.map((a) => a.id)).toEqual(['miete', 'lastschrift']);
    expect(geruest.paragraphen[1].absaetze[1]).toEqual({ id: 'lastschrift', text: 'Sie wird eingezogen.', nummeriert: true });
    expect(geruest.paragraphen[1].absaetze[0].text).toBe('Die Nettokaltmiete beträgt **{{kaltmiete}}**.');
    expect(ersetzungen).toBe(1);
    expect(betroffen).toEqual(expect.arrayContaining(['kopf', 'tiere', 'tiere_2', 'lastschrift', 'faellig', 'miete']));
    expect(pruefeGeruest(geruest).fehler).toEqual([]);
  });

  it('nennt die Nummer der fehlerhaften Änderung und ändert dann nichts', () => {
    expect(() =>
      aendereGeruest(klein(), [
        { aktion: 'kopf_setzen', titel: 'Neu' },
        { aktion: 'absatz_aendern', id: 'gibtsnicht', text: 'x' },
      ]),
    ).toThrow(/Änderung 2.*gibtsnicht/);
    expect(() => aendereGeruest(klein(), [{ aktion: 'text_ersetzen', suchen: 'Haustier', ersetzen: 'Tier' }])).toThrow(/kommt .*nicht vor/);
    expect(() => aendereGeruest(klein(), [{ aktion: 'zaubern' } as never])).toThrow(/Unbekannte Aktion/);
  });

  it('ändert den gedruckten Vertrag — der Text kommt aus dem Gerüst, nicht aus dem Code', () => {
    const d = beispielVertragsdaten();
    const { geruest } = aendereGeruest(STARTGERUEST, [{ aktion: 'text_ersetzen', suchen: 'Die monatliche Nettokaltmiete beträgt', ersetzen: 'Die Grundmiete beträgt monatlich' }]);
    const alt = JSON.stringify(wohnraumParagraphen(d, STARTGERUEST));
    const neu = JSON.stringify(wohnraumParagraphen(d, geruest));
    expect(alt).toContain('Die monatliche Nettokaltmiete beträgt');
    expect(neu).not.toContain('Die monatliche Nettokaltmiete beträgt');
    expect(neu).toContain('Die Grundmiete beträgt monatlich');
  });
});

describe('Vergleichen', () => {
  it('meldet geänderte, neue, entfernte und verschobene Teile', () => {
    const { geruest } = aendereGeruest(klein(), [
      { aktion: 'absatz_aendern', id: 'miete', text: 'Neu {{kaltmiete}}.' },
      { aktion: 'absatz_einfuegen', paragraph: 'drei', absatz: { id: 'neu', text: 'Neu.' } },
      { aktion: 'absatz_entfernen', id: 'lastschrift' },
      { aktion: 'paragraph_verschieben', id: 'drei', nach: null },
    ]);
    const u = vergleicheGerueste(klein(), geruest);
    expect(u.map((x) => `${x.art}:${x.id}`).sort()).toEqual(['entfernt:lastschrift', 'geaendert:miete', 'neu:neu', 'verschoben:drei', 'verschoben:eins', 'verschoben:zwei'].sort());
    expect(vergleicheGerueste(klein(), klein())).toEqual([]);
  });
});

describe('Funde aus QA und Review (06.12.2026)', () => {
  const mitText = (text: string): Vertragsgeruest => {
    const g = klein();
    g.paragraphen[0].absaetze[0].text = text;
    return g;
  };

  it('kennt keine Namen aus Object.prototype', () => {
    expect(pruefeGeruest(mitText('{{constructor}}')).fehler.join()).toMatch(/gibt es nicht/);
    expect(pruefeGeruest(mitText('{{#constructor}}x{{/constructor}}')).fehler.join()).toMatch(/gibt es nicht/);
    const g = klein();
    g.paragraphen[0].wenn = 'constructor';
    expect(pruefeGeruest(g).fehler.join()).toMatch(/gibt es nicht/);
    g.paragraphen[0].wenn = undefined;
    g.paragraphen[2].absaetze[0].block = 'constructor';
    expect(pruefeGeruest(g).fehler.join()).toMatch(/Block „constructor“/);
    for (const kaputt of [null, {}, { alle: [] }, 5]) {
      const h = klein();
      (h.paragraphen[0] as unknown as Record<string, unknown>).wenn = kaputt;
      expect(() => pruefeGeruest(h)).not.toThrow();
      expect(pruefeGeruest(h).fehler.length, JSON.stringify(kaputt)).toBeGreaterThan(0);
    }
  });

  it('lässt Fett nicht über den Rand eines Abschnitts reichen und nie offen', () => {
    expect(pruefeGeruest(mitText('a **b {{#lastschrift}}c** d{{/lastschrift}} e')).fehler.join()).toMatch(/über den Rand/);
    expect(pruefeGeruest(mitText('**{{#lastschrift}}x{{/lastschrift}}** und **{{kaltmiete}}**')).fehler).toEqual([]);
    // Werte mit eigenem Fett (Konten) in **…**: nur eine Klammer
    const r = rendereGeruest(mitText('**Konto {{kaltmiete}} Ende**'), { ...kontext(), werte: { ...kontext().werte, kaltmiete: `${FETT_AN}DE00${FETT_AUS}` } });
    expect((r[0].absaetze[0] as { text: string }).text).toBe(`${FETT_AN}Konto DE00 Ende${FETT_AUS}`);
  });

  it('ersetzt nicht ohne Ersatztext und meldet kaputte Änderungen verständlich', () => {
    expect(() => aendereGeruest(klein(), [{ aktion: 'text_ersetzen', suchen: 'Miete' } as never])).toThrow(/ersetzen fehlt/);
    expect(aendereGeruest(klein(), [{ aktion: 'text_ersetzen', suchen: 'Die ', ersetzen: '' }]).geruest.paragraphen[0].absaetze[0].text).toBe('Miete beträgt **{{kaltmiete}}**.');
    expect(() => aendereGeruest(klein(), [null as never])).toThrow(GeruestFehler);
    expect(() => aendereGeruest(klein(), [{ aktion: 'paragraph_verschieben', id: 'eins', nach: 'eins' }])).toThrow(/hinter sich selbst/);
    expect(() => aendereGeruest(klein(), [{ aktion: 'absatz_einfuegen', paragraph: 'eins' } as never])).toThrow(/absatz fehlt/);
  });

  it('druckt keinen leeren Absatz und keinen leeren Paragraphen — die Nummern rücken nicht auf', () => {
    const g = klein();
    g.paragraphen[0].absaetze.splice(1, 0, { id: 'leer', text: '{{#befristet}}Nur befristet.{{/befristet}}', nummeriert: true });
    g.paragraphen.splice(1, 0, { id: 'bedingt', titel: 'Bedingt', absaetze: [{ id: 'b1', text: 'x', wenn: 'lastschrift' }] });
    const r = rendereGeruest(g, kontext());
    expect(r.map((p) => p.titel)).toEqual(['Miete', 'Schluss']);
    expect(r[0].absaetze.map((a) => (a as { nummer?: string }).nummer)).toEqual(['1.', '2.']);
  });

  it('vergleicht unabhängig von der Reihenfolge der Schlüssel (jsonb)', () => {
    const umgestellt = JSON.parse(JSON.stringify(klein(), (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)));
    expect(vergleicheGerueste(klein(), umgestellt)).toEqual([]);
  });
});

describe('Beispielwerte', () => {
  it('haben für jeden Platzhalter einen Wert, außer unter einer nicht geltenden Bedingung', () => {
    const k = beispielKontext({ befristet: false, vertragsdatum: true });
    expect(k.werte.vertragsende).toBeUndefined();
    expect(k.werte.vertragsdatum).toBeDefined();
    for (const [name, p] of Object.entries(PLATZHALTER)) if (!p.nurWenn) expect(k.werte[name], name).toBeDefined();
  });
});
