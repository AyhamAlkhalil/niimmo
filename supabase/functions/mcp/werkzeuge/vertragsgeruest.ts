// MCP-Werkzeuge für das Vertragsgerüst (06.12.2026, Kundenwunsch: „Man soll über den Connector die
// Mietvertragsvorlage mit den ganzen Texten etc. so erstellen, wie man möchte“).
//
// Das Gerüst ist der Text des Wohnraum-Mietvertrags (Paragraphen, Absätze, Platzhalter, Bedingungen), versioniert in
// mietvertrag_gerueste (Migration 20261206100000). Claude legt einen Entwurf an, bearbeitet ihn, zeigt eine Vorschau mit
// Beispieldaten und aktiviert ihn nach Rückfrage; „Mietvertrag erstellen“ in der App druckt danach diese Fassung.
// Nachgebildet ist die App (src/components/dashboard/VertragsgeruestBereich.tsx: Aktivieren über die RPC
// mietvertrag_geruest_aktivieren, Verwerfen als DELETE des Entwurfs). Format, Prüfung und Rendern stehen in
// _shared/mietvertragGeruest.ts — dieselbe Datei, die der Generator der App benutzt.
//
// Jeder Schreibvorgang braucht das Recht vorlagen_pflegen (ki_rechte); die Datenbank setzt es selbst noch einmal durch
// (Trigger mietvertrag_gerueste_ki_recht).

import { objekt, TEXT, type Schema } from '../eingabe.ts';
import {
  aendereGeruest,
  alsLesetext,
  BEDINGUNGEN,
  beispielKontext,
  benutzteBausteine,
  BLOECKE,
  giltBedingung,
  GeruestFehler,
  type GeruestAenderung,
  PLATZHALTER,
  pruefeGeruest,
  rendereGeruest,
  teileDesGeruests,
  vergleicheGerueste,
  type Vertragsgeruest,
} from '../../_shared/mietvertragGeruest.ts';
import { ergebnis, Fachfehler, type Kontext, loescheZeile, NUR_ADMIN, pruefeKiRecht, schreibfehler, type Werkzeug } from '../werkzeug.ts';

const TABELLE = 'mietvertrag_gerueste';
const SPALTEN = 'id, version, status, notiz, basis_version, kanal, created_at, updated_at, aktiviert_am';

interface Fassung {
  id: string;
  version: number;
  status: 'entwurf' | 'aktiv' | 'abgeloest';
  notiz: string | null;
  basis_version: number | null;
  kanal: string;
  created_at: string;
  updated_at: string;
  aktiviert_am: string | null;
  inhalt?: unknown;
}

const VERSION = (description: string): Schema => ({ type: 'integer', minimum: 1, maximum: 100_000, description });
const BEDINGUNGSNAMEN = Object.keys(BEDINGUNGEN);
const BEDINGUNGSLISTE = (description: string): Schema => ({
  type: 'array',
  maxItems: BEDINGUNGSNAMEN.length,
  items: { type: 'string', enum: BEDINGUNGSNAMEN, description: 'Name einer Bedingung' },
  description,
});

/** Fehler des Gerüsts (Prüfung, Ändern, Rendern) gehen im Wortlaut an Claude — sie nennen Stelle und Grund */
function fachlich<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof GeruestFehler) throw new Fachfehler(e.message);
    throw e;
  }
}

function ohneInhalt(f: Fassung): Omit<Fassung, 'inhalt'> {
  const { inhalt: _inhalt, ...rest } = f;
  return rest;
}

async function ladeFassung(ctx: Kontext, wahl: { version: number } | { status: 'aktiv' | 'entwurf' }, mitInhalt: boolean): Promise<Fassung | null> {
  let q = ctx.db.from(TABELLE).select(mitInhalt ? `${SPALTEN}, inhalt` : SPALTEN);
  q = 'version' in wahl ? q.eq('version', wahl.version) : q.eq('status', wahl.status);
  return ergebnis<Fassung | null>(await q.maybeSingle(), 'Lesen: Vertragsgerüst');
}

/** Bestimmte Version, sonst der Entwurf (wenn gewünscht und vorhanden), sonst die aktive Fassung */
async function waehleFassung(ctx: Kontext, version: unknown, entwurfZuerst: boolean): Promise<Fassung> {
  if (typeof version === 'number') {
    const f = await ladeFassung(ctx, { version }, true);
    if (!f) throw new Fachfehler(`Version ${version} des Vertragsgerüsts gibt es nicht. Die Versionen nennt vertragsgeruest_versionen.`);
    return f;
  }
  const entwurf = entwurfZuerst ? await ladeFassung(ctx, { status: 'entwurf' }, true) : null;
  const f = entwurf ?? (await ladeFassung(ctx, { status: 'aktiv' }, true));
  if (!f) throw new Fachfehler('Es gibt kein aktives Vertragsgerüst. Bitte in der App unter Verwaltung → Mietvertragsvorlage nachsehen.');
  return f;
}

async function offenerEntwurf(ctx: Kontext): Promise<Fassung> {
  const f = await ladeFassung(ctx, { status: 'entwurf' }, true);
  if (!f) throw new Fachfehler('Es gibt keinen offenen Entwurf. Zuerst vertragsgeruest_entwurf_anlegen aufrufen.');
  return f;
}

/** Ein gespeichertes Gerüst, geprüft; bei Fehlern mit Liste statt Absturz */
function geprueft(f: Fassung): Vertragsgeruest {
  const p = pruefeGeruest(f.inhalt);
  if (p.fehler.length > 0) {
    throw new Fachfehler(
      `Version ${f.version} besteht die Prüfung nicht: ${p.fehler.slice(0, 10).join(' ')}${p.fehler.length > 10 ? ` (und ${p.fehler.length - 10} weitere)` : ''}`,
    );
  }
  return f.inhalt as Vertragsgeruest;
}

/**
 * Prüft ein neues Gerüst wie vor dem Speichern: alle Fehler der Prüfung, dann ein Probelauf mit den Beispielwerten
 * (unter den Vorgabe-Bedingungen und mit allen Bedingungen an bzw. aus), damit kein Platzhalter ohne Wert bleibt.
 */
export function pruefeVorSpeichern(neu: unknown): { geruest: Vertragsgeruest; hinweise: string[] } {
  const p = pruefeGeruest(neu);
  if (p.fehler.length > 0) {
    throw new Fachfehler(
      `Nicht gespeichert — das Gerüst hat ${p.fehler.length} Fehler: ${p.fehler.slice(0, 15).join(' ')}${p.fehler.length > 15 ? ' …' : ''}`,
    );
  }
  const g = neu as Vertragsgeruest;
  const alleAn = Object.fromEntries(BEDINGUNGSNAMEN.map((n) => [n, true]));
  const alleAus = Object.fromEntries(BEDINGUNGSNAMEN.map((n) => [n, false]));
  for (const bedingungen of [{}, alleAn, alleAus]) {
    fachlich(() => rendereGeruest(g, beispielKontext(bedingungen)));
  }
  return { geruest: g, hinweise: p.hinweise };
}

// ─── Lesen ──────────────────────────────────────────────────────────────────────

const bausteine: Werkzeug = {
  name: 'vertragsgeruest_bausteine',
  titel: 'Vertragsgerüst: Bausteine und Schreibweise',
  beschreibung:
    'Erklärt, wie das Vertragsgerüst (der Text des Mietvertrags, den die App druckt) aufgebaut ist, und listet alle ' +
    'Platzhalter, Bedingungen und Blöcke mit Beschreibung und Beispiel sowie die Änderungsaktionen für ' +
    'vertragsgeruest_bearbeiten. Vor der ersten Änderung aufrufen.',
  eingabe: objekt({}),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren() {
    return {
      aufbau: {
        geruest: '{ format: 1, titel, einleitung, paragraphen: [ { id, titel, wenn?, absaetze: [...] } ] }',
        absatz:
          '{ id, text } oder { id, block } — dazu wahlweise nummeriert (bekommt „1.“, „2.“ …), wenn (Bedingung), ' +
          'linksbuendig (ohne Blocksatz), eng (ohne Abstand danach), fett (ganzer Absatz fett).',
        ids: 'Kleinbuchstaben, Ziffern, Unterstrich; im ganzen Gerüst eindeutig (Paragraphen und Absätze). Sie bleiben, wenn sich der Text ändert.',
        nummern: '§-Nummern und Absatzziffern vergibt der Druck fortlaufend; fällt etwas unter einer Bedingung weg, entsteht keine Lücke.',
        text:
          '{{platzhalter}} setzt einen Wert ein; {{#bedingung}}…{{/bedingung}} erscheint nur, wenn sie gilt, ' +
          '{{^bedingung}}…{{/bedingung}} nur, wenn nicht; **so** wird fett gedruckt.',
        wenn: 'Name, „!Name“ (nicht), { "alle": [ … ] } oder { "eine": [ … ] }.',
        titel_und_einleitung: 'titel ist die Überschrift der ersten Seite, einleitung der Satz nach den Vertragsparteien (die Parteien setzt der Druck selbst).',
        nur_wenn:
          'Platzhalter mit nur_wenn haben nur unter dieser Bedingung einen Wert — sie nur in einem Absatz oder Abschnitt verwenden, der an diese Bedingung geknüpft ist.',
      },
      platzhalter: Object.entries(PLATZHALTER).map(([name, p]) => ({ name, beschreibung: p.beschreibung, beispiel: p.beispiel, nur_wenn: p.nurWenn ?? null })),
      bedingungen: Object.entries(BEDINGUNGEN).map(([name, b]) => ({ name, beschreibung: b.beschreibung })),
      bloecke: Object.entries(BLOECKE).map(([name, b]) => ({ name, beschreibung: b.beschreibung })),
      aenderungsaktionen: [
        '{ aktion: "kopf_setzen", titel?, einleitung? }',
        '{ aktion: "paragraph_einfuegen", nach: <paragraph-id> | null (= an den Anfang), paragraph: { id, titel, wenn?, absaetze: [...] } }',
        '{ aktion: "paragraph_aendern", id, titel?, wenn? (null entfernt die Bedingung) }',
        '{ aktion: "paragraph_entfernen", id }',
        '{ aktion: "paragraph_verschieben", id, nach: <paragraph-id> | null }',
        '{ aktion: "absatz_einfuegen", paragraph: <paragraph-id>, nach?: <absatz-id> | null, absatz: { id, text | block, … } }',
        '{ aktion: "absatz_aendern", id, text?, wenn?, nummeriert?, linksbuendig?, eng?, fett? (null/false entfernt) }',
        '{ aktion: "absatz_entfernen", id }',
        '{ aktion: "absatz_verschieben", id, paragraph?, nach: <absatz-id> | null }',
        '{ aktion: "text_ersetzen", suchen, ersetzen, absatz? } — ersetzt jedes Vorkommen (im ganzen Gerüst oder in einem Absatz)',
      ],
      ablauf:
        'vertragsgeruest_entwurf_anlegen → vertragsgeruest_bearbeiten (beliebig oft) → vertragsgeruest_vorschau und ' +
        'vertragsgeruest_unterschiede dem Nutzer zeigen → nach ausdrücklicher Zustimmung vertragsgeruest_aktivieren.',
      grenzen:
        'Das Gerüst ist der Text des Wohnraumvertrags. Die Vertragsparteien (Rubrum), Unterschriften und Anlagen (Hausordnung, ' +
        'Betriebskostenverordnung, Widerrufsbelehrung, Datenschutz) setzt der Druck selbst; neue Platzhalter oder Bedingungen ' +
        'gibt es nur mit einer Änderung der Software.',
    };
  },
};

const versionen: Werkzeug = {
  name: 'vertragsgeruest_versionen',
  titel: 'Vertragsgerüst: Versionen',
  beschreibung:
    'Alle Fassungen des Vertragsgerüsts, neueste zuerst: aktiv (danach druckt die App), Entwurf (höchstens einer) und ' +
    'abgelöst, mit Notiz, Grundlage und Zeitpunkten.',
  eingabe: objekt({}),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(_e, ctx) {
    const zeilen =
      ergebnis<Fassung[]>(await ctx.db.from(TABELLE).select(SPALTEN).order('version', { ascending: false }).range(0, 499), 'Lesen: Vertragsgerüste') ?? [];
    return {
      versionen: zeilen,
      aktive_version: zeilen.find((z) => z.status === 'aktiv')?.version ?? null,
      entwurf_version: zeilen.find((z) => z.status === 'entwurf')?.version ?? null,
    };
  },
};

const anzeigen: Werkzeug = {
  name: 'vertragsgeruest_anzeigen',
  titel: 'Vertragsgerüst anzeigen',
  beschreibung:
    'Das Gerüst einer Fassung als JSON — ohne Angabe die aktive, mit entwurf: true der offene Entwurf — ganz oder nur ' +
    'ein Paragraph. Daraus stammen die ids für vertragsgeruest_bearbeiten. Den gedruckten Wortlaut zeigt vertragsgeruest_vorschau.',
  eingabe: objekt({
    version: VERSION('Bestimmte Version; ohne Angabe die aktive Fassung'),
    entwurf: { type: 'boolean', description: 'true: den offenen Entwurf anzeigen' },
    paragraph: TEXT('Nur diesen Paragraphen (id)', 60),
  }),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const f = e.entwurf === true && e.version == null ? await offenerEntwurf(ctx) : await waehleFassung(ctx, e.version, false);
    const pruefung = pruefeGeruest(f.inhalt);
    const g = f.inhalt as Vertragsgeruest;
    const aus: Record<string, unknown> = { fassung: ohneInhalt(f), pruefung };
    if (typeof e.paragraph === 'string') {
      const p = Array.isArray(g?.paragraphen) ? g.paragraphen.find((x) => x?.id === e.paragraph) : undefined;
      if (!p) throw new Fachfehler(`Den Paragraphen „${e.paragraph}“ gibt es in Version ${f.version} nicht.`);
      aus.paragraph = p;
      aus.position = g.paragraphen.indexOf(p) + 1;
    } else {
      aus.geruest = g;
      if (pruefung.fehler.length === 0) aus.benutzt = benutzteBausteine(g);
    }
    return aus;
  },
};

const unterschiede: Werkzeug = {
  name: 'vertragsgeruest_unterschiede',
  titel: 'Vertragsgerüst: Unterschiede zweier Fassungen',
  beschreibung:
    'Was sich zwischen zwei Fassungen geändert hat (neu, entfernt, geändert, verschoben — je Paragraph und Absatz, mit ' +
    'Text vorher und nachher). Ohne Angabe: offener Entwurf gegenüber der aktiven Fassung.',
  eingabe: objekt({
    von: VERSION('Ältere Fassung; ohne Angabe die aktive'),
    bis: VERSION('Neuere Fassung; ohne Angabe der offene Entwurf'),
  }),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const von = await waehleFassung(ctx, e.von, false);
    const bis = typeof e.bis === 'number' ? await waehleFassung(ctx, e.bis, false) : await offenerEntwurf(ctx);
    const liste = vergleicheGerueste(geprueft(von), geprueft(bis));
    return { von: von.version, bis: bis.version, anzahl: liste.length, unterschiede: liste };
  },
};

const vorschau: Werkzeug = {
  name: 'vertragsgeruest_vorschau',
  titel: 'Vertragsgerüst: Vorschau des Wortlauts',
  beschreibung:
    'Der Vertrag, wie er gedruckt würde, mit Beispielwerten statt echter Vertragsdaten — als Text (**fett**). Ohne ' +
    'Angabe der offene Entwurf, sonst die aktive Fassung. Bedingungen lassen sich an- und ausschalten (etwa befristet, ' +
    'staffelmiete, lastschrift), um jede Variante zu sehen. Das PDF mit Beispieldaten zeigt die App unter Verwaltung → ' +
    'Mietvertragsvorlage.',
  eingabe: objekt({
    version: VERSION('Bestimmte Version; ohne Angabe der Entwurf, sonst die aktive'),
    bedingungen_an: BEDINGUNGSLISTE('Diese Bedingungen gelten (Namen aus vertragsgeruest_bausteine)'),
    bedingungen_aus: BEDINGUNGSLISTE('Diese Bedingungen gelten nicht'),
    paragraph: TEXT('Nur diesen Paragraphen (id)', 60),
  }),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const f = await waehleFassung(ctx, e.version, true);
    const g = geprueft(f);
    const an = (e.bedingungen_an as string[] | undefined) ?? [];
    const aus = (e.bedingungen_aus as string[] | undefined) ?? [];
    const doppelt = an.filter((n) => aus.includes(n));
    if (doppelt.length > 0) throw new Fachfehler(`Gleichzeitig an und aus: ${doppelt.join(', ')}.`);
    const kontext = beispielKontext(Object.fromEntries([...an.map((n) => [n, true]), ...aus.map((n) => [n, false])]));
    const paragraphen = fachlich(() => rendereGeruest(g, kontext));
    const gesetzt = Object.entries(kontext.bedingungen).filter(([, v]) => v).map(([k]) => k);
    const kopf = {
      version: f.version,
      status: f.status,
      stand: f.updated_at,
      geltende_bedingungen: gesetzt,
      hinweis: 'Beispielwerte, keine echten Vertragsdaten.' + (f.status === 'entwurf' ? ' Zum Aktivieren version und stand übernehmen.' : ''),
    };
    if (typeof e.paragraph === 'string') {
      const sichtbar = g.paragraphen.filter((p) => giltBedingung(p.wenn, kontext.bedingungen));
      const i = sichtbar.findIndex((p) => p.id === e.paragraph);
      if (i < 0) {
        const gibt = g.paragraphen.some((p) => p.id === e.paragraph);
        throw new Fachfehler(gibt ? `„${e.paragraph}“ steht unter diesen Bedingungen nicht im Vertrag.` : `Den Paragraphen „${e.paragraph}“ gibt es nicht.`);
      }
      // alsLesetext beginnt mit Titel, Leerzeile, Einleitung, Leerzeile
      return { ...kopf, text: alsLesetext(g, [paragraphen[i]]).split('\n').slice(4).join('\n') };
    }
    return { ...kopf, text: alsLesetext(g, paragraphen) };
  },
};

// ─── Schreiben ──────────────────────────────────────────────────────────────────

const entwurfAnlegen: Werkzeug = {
  name: 'vertragsgeruest_entwurf_anlegen',
  titel: 'Vertragsgerüst: Entwurf anlegen',
  beschreibung:
    'Legt einen Entwurf als Kopie der aktiven Fassung an (oder einer älteren Version, um zu ihr zurückzukehren). Es gibt ' +
    'höchstens einen Entwurf; die aktive Fassung bleibt unverändert, bis der Entwurf aktiviert wird.',
  eingabe: objekt({
    von_version: VERSION('Grundlage; ohne Angabe die aktive Fassung'),
    notiz: TEXT('Worum es geht, z. B. „Haustiere erlaubt, § 9 neu“', 2000),
  }),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'vorlagen_pflegen');
    const vorhanden = await ladeFassung(ctx, { status: 'entwurf' }, false);
    if (vorhanden) {
      throw new Fachfehler(
        `Es gibt schon einen Entwurf (Version ${vorhanden.version}${vorhanden.notiz ? `: ${vorhanden.notiz}` : ''}). Ihn mit ` +
          'vertragsgeruest_bearbeiten weiterbearbeiten oder — nach Rückfrage — mit vertragsgeruest_entwurf_verwerfen verwerfen.',
      );
    }
    const quelle = await waehleFassung(ctx, e.von_version, false);
    if (quelle.status === 'entwurf') throw new Fachfehler('Grundlage eines Entwurfs ist eine aktive oder abgelöste Fassung.');
    const { data, error } = await ctx.db
      .from(TABELLE)
      .insert({ inhalt: quelle.inhalt, basis_version: quelle.version, kanal: 'claude', notiz: (e.notiz as string | undefined)?.trim() || null })
      .select(SPALTEN)
      .single();
    if (error) throw schreibfehler(error, 'Entwurf anlegen');
    const neu = data as Fassung;
    return {
      entwurf: neu,
      grundlage: quelle.version,
      naechster_schritt: 'Mit vertragsgeruest_bearbeiten ändern; ids aus vertragsgeruest_anzeigen.',
    };
  },
};

const bearbeiten: Werkzeug = {
  name: 'vertragsgeruest_bearbeiten',
  titel: 'Vertragsgerüst: Entwurf bearbeiten',
  beschreibung:
    'Ändert den offenen Entwurf — entweder mit einer Liste von Änderungen (aenderungen, Aktionen siehe ' +
    'vertragsgeruest_bausteine; alle oder keine) oder durch ein vollständiges neues Gerüst (inhalt). Gespeichert wird ' +
    'nur, was die Prüfung besteht; die Fehler nennen Stelle und Grund. Die aktive Fassung bleibt unverändert.',
  eingabe: objekt({
    aenderungen: {
      type: 'array',
      minItems: 1,
      maxItems: 100,
      items: { type: 'object', description: 'Eine Änderung mit aktion und ihren Feldern' },
      description: 'Änderungen in dieser Reihenfolge',
    },
    inhalt: { type: 'object', description: 'Das vollständige Gerüst { format: 1, titel, einleitung, paragraphen }' },
    notiz: TEXT('Notiz zum Entwurf ersetzen', 2000),
  }),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const mitListe = Array.isArray(e.aenderungen);
    const mitInhalt = e.inhalt != null;
    if (mitListe === mitInhalt) throw new Fachfehler('Bitte entweder aenderungen oder inhalt angeben.');
    await pruefeKiRecht(ctx, 'vorlagen_pflegen');
    const entwurf = await offenerEntwurf(ctx);
    // Mit vollständigem inhalt darf der alte Stand fehlerhaft sein — sonst ließe sich ein Entwurf, der nach einer
    // Softwareänderung nicht mehr besteht, nur verwerfen (Review 06.12.2026)
    const altOk = pruefeGeruest(entwurf.inhalt).fehler.length === 0;
    const alt = mitInhalt && !altOk ? null : geprueft(entwurf);

    let neu: unknown;
    let ersetzungen: number | undefined;
    if (mitListe && alt) {
      const r = fachlich(() => aendereGeruest(alt, e.aenderungen as GeruestAenderung[]));
      neu = r.geruest;
      ersetzungen = r.ersetzungen;
    } else {
      neu = e.inhalt;
    }
    const { geruest, hinweise } = pruefeVorSpeichern(neu);
    const liste = alt ? vergleicheGerueste(alt, geruest) : [];
    if (alt && liste.length === 0 && e.notiz == null) return { version: entwurf.version, unveraendert: true, hinweis: 'Der Entwurf hatte diesen Stand schon.' };

    const felder: Record<string, unknown> = { inhalt: geruest };
    if (typeof e.notiz === 'string') felder.notiz = e.notiz.trim() || null;
    // Nur, wenn niemand den Entwurf seit dem Lesen geändert hat (zweites Gespräch, App)
    const { data, error } = await ctx.db.from(TABELLE).update(felder).eq('id', entwurf.id).eq('updated_at', entwurf.updated_at).select('id, updated_at');
    if (error) throw schreibfehler(error, 'Entwurf speichern');
    if (!data || data.length === 0) {
      throw new Fachfehler('Der Entwurf wurde inzwischen geändert, aktiviert oder verworfen. Bitte neu lesen (vertragsgeruest_anzeigen mit entwurf: true) und die Änderung wiederholen.');
    }
    const ids = [...new Set(liste.map((u) => u.id))];
    // §-Nummern und Absatzziffern vergibt der Druck; feste Verweise im Text („§ 14“, „Ziff. 1“) ziehen nicht mit
    const umgestellt = !alt || liste.some((u) => u.art !== 'geaendert');
    if (umgestellt && /§§?\s*\d|Ziff(?:er|\.)\s*\d/.test(JSON.stringify(geruest))) {
      hinweise.push('Paragraphen oder Absätze sind hinzugekommen, entfallen oder verschoben. Feste Verweise im Text (z. B. „§ 14“, „Ziff. 1“) passen sich nicht an — in der Vorschau prüfen und mit text_ersetzen nachziehen.');
    }
    return {
      version: entwurf.version,
      stand: (data[0] as { updated_at?: string }).updated_at ?? null,
      geaendert: alt ? liste.map((u) => ({ art: u.art, id: u.id, paragraph: u.paragraph })) : 'vollständig ersetzt (der vorige Stand bestand die Prüfung nicht)',
      ersetzungen,
      hinweise,
      vorher: !alt ? { ersetzt_fehlerhaft: true } : ids.length <= 40 ? teileDesGeruests(alt, ids) : { anzahl_teile: ids.length },
      naechster_schritt: 'Dem Nutzer mit vertragsgeruest_vorschau zeigen; aktivieren erst nach seiner Zustimmung.',
    };
  },
};

const aktivieren: Werkzeug = {
  name: 'vertragsgeruest_aktivieren',
  titel: 'Vertragsgerüst: Entwurf aktivieren',
  beschreibung:
    'Macht den offenen Entwurf zur aktiven Fassung: Neue Mietverträge („Mietvertrag erstellen“ in der App) werden ab ' +
    'dann nach diesem Text erzeugt; die bisherige Fassung wird abgelöst und bleibt im Verlauf. Gespeicherte Verträge ' +
    'ändern sich nicht. Nur nach ausdrücklicher Zustimmung des Nutzers und mit der Version aus der Vorschau.',
  eingabe: objekt(
    {
      version: VERSION('Version des Entwurfs, wie in der Vorschau gezeigt'),
      stand: TEXT('stand aus vertragsgeruest_vorschau (bzw. vertragsgeruest_bearbeiten) — wurde der Entwurf danach geändert, wird nicht aktiviert', 40),
    },
    ['version', 'stand'],
  ),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'vorlagen_pflegen');
    const entwurf = await offenerEntwurf(ctx);
    if (entwurf.version !== e.version) {
      throw new Fachfehler(`Der offene Entwurf ist Version ${entwurf.version}, nicht ${e.version}. Bitte die Vorschau erneut zeigen.`);
    }
    if (entwurf.updated_at !== e.stand) {
      throw new Fachfehler(`Der Entwurf (Version ${entwurf.version}) wurde nach der Vorschau noch geändert. Bitte die Vorschau erneut zeigen.`);
    }
    pruefeVorSpeichern(entwurf.inhalt);
    // Die Datenbank prüft den Stand unter Sperre noch einmal; der Kanal kommt dort aus dem Token
    const { data, error } = await ctx.db.rpc('mietvertrag_geruest_aktivieren', { p_version: entwurf.version, p_stand: entwurf.updated_at });
    if (error) throw schreibfehler(error, 'Aktivieren');
    const r = data as { version: number; abgeloest: number | null };
    return {
      aktiv: r.version,
      abgeloest: r.abgeloest ?? null,
      vorher: { aktive_version: r.abgeloest ?? null },
      hinweis: 'Neue Mietverträge werden ab jetzt nach dieser Fassung erzeugt; gespeicherte Verträge bleiben, wie sie sind.',
    };
  },
};

const entwurfVerwerfen: Werkzeug = {
  name: 'vertragsgeruest_entwurf_verwerfen',
  titel: 'Vertragsgerüst: Entwurf verwerfen',
  beschreibung: 'Löscht den offenen Entwurf. Aktive und abgelöste Fassungen bleiben immer stehen. Nur nach Rückfrage.',
  eingabe: objekt({ version: VERSION('Version des Entwurfs') }, ['version']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    await pruefeKiRecht(ctx, 'vorlagen_pflegen');
    const entwurf = await offenerEntwurf(ctx);
    if (entwurf.version !== e.version) throw new Fachfehler(`Der offene Entwurf ist Version ${entwurf.version}, nicht ${e.version}.`);
    await loescheZeile(ctx, TABELLE, entwurf.id, 'Entwurf verwerfen');
    return {
      verworfen: entwurf.version,
      geloescht: { version: entwurf.version, notiz: entwurf.notiz, basis_version: entwurf.basis_version, inhalt: entwurf.inhalt },
    };
  },
};

export const VERTRAGSGERUEST_WERKZEUGE: readonly Werkzeug[] = [
  bausteine,
  versionen,
  anzeigen,
  unterschiede,
  vorschau,
  entwurfAnlegen,
  bearbeiten,
  aktivieren,
  entwurfVerwerfen,
];
