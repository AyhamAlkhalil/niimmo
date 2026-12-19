// Schreibvorlagen (16.12.2026, Nutzer: „Claude hat keine Berechtigung, Vorlagen für Nebenkostenabrechnungen etc. zu
// erstellen — es gibt dazu noch einige Formatierungsfehler … komplett im Claude-Konnektor hinzufügen“).
//
// Bis dahin stand der Text jedes Schreibens fest im Code; ändern konnte ihn nur die Entwicklung. Am 16.12.2026 hat der
// Kunde die Betriebskostenabrechnung, die Claude erzeugt hatte, außerhalb neu gesetzt und eine Vermieterbescheinigung
// in LibreOffice geschrieben. Jetzt liegt der Text eines Schreibens als Vorlage versioniert in der Tabelle
// schreibvorlagen (wie das Vertragsgerüst in mietvertrag_gerueste): Betreff, Anrede, Absätze mit Platzhaltern und
// Bedingungen, feste Blöcke (Tabellen, die die Software rechnet), Schlusssatz, Gruß, Anlagen und je Art feste Texte
// (Fußnoten) und Schalter. Der Generator druckt immer die aktive Fassung, auf dem Briefbogen der Kundenvorlage.
//
// Zwei Sorten: Vorlagen einer festen Art (Betriebskostenabrechnung) — die Software rechnet die Werte, die Vorlage
// bestimmt den Wortlaut — und eigene Vorlagen (Art „eigen“, z. B. Vermieterbescheinigung), die Claude neu anlegt. Eine
// eigene Vorlage bringt ihre Felder mit, deren Werte beim Erstellen des Schreibens angegeben werden.
//
// Seit 19.12.2026 (Nutzer: „Mahnung, Kündigung etc. — soll auch alles von Claude manipuliert werden können!“) auch
// Mahnung, Mieterhöhungsverlangen, Kündigung, Kündigungsbestätigung und die Mailtexte dazu. Was ein Schreiben der Form
// nach tragen muss (Gründe der Kündigung, Begründung der Erhöhung), nennt `pflicht` im Katalog: Ohne diese Angabe lässt
// sich eine Vorlage nicht speichern und kein Schreiben setzen.
//
// Schreibweise wie im Vertragsgerüst: {{platzhalter}}, {{#bedingung}}…{{/bedingung}}, {{^bedingung}}…{{/bedingung}}.
// Ohne Bibliotheksimporte, damit App, Vitest und der MCP-Server (Deno) dieselbe Datei laden.

import { type Bedingung, GeruestFehler, giltBedingung, ID_MUSTER, zerlegeText } from './mietvertragGeruest.ts';
import type { Brief } from './briefbogen.ts';

export { GeruestFehler as VorlagenFehler };
export type { Bedingung };

export const VORLAGEN_FORMAT = 1;

/** Arten mit eigenem Katalog; „eigen“ sind frei angelegte Schreiben, „…_mail“ der Text der E-Mail zum Schreiben */
export const SCHREIBARTEN = [
  'betriebskostenabrechnung',
  'mahnung',
  'mieterhoehung',
  'kuendigung',
  'kuendigungsbestaetigung',
  'betriebskostenabrechnung_mail',
  'mahnung_mail',
  'kuendigungsbestaetigung_mail',
  'eigen',
] as const;
export type Schreibart = (typeof SCHREIBARTEN)[number];

export interface VorlagenAbschnitt {
  id: string;
  /** Text mit Platzhaltern; bei `aufzaehlung` je Zeile ein Punkt */
  text?: string;
  /** Statt Text ein fester Block aus dem Katalog der Art (z. B. die Kostenübersicht) */
  block?: string;
  /** Fette Überschrift unmittelbar über dem Absatz */
  titel?: string;
  wenn?: Bedingung;
  /** Ganzer Absatz fett */
  fett?: boolean;
  /** Flattersatz statt Blocksatz */
  linksbuendig?: boolean;
  /** Jede Zeile des Textes wird ein Aufzählungspunkt */
  aufzaehlung?: boolean;
}

/** Feld einer eigenen Vorlage: Wert wird beim Erstellen angegeben, im Text als {{name}} */
export interface VorlagenFeld {
  name: string;
  beschreibung: string;
  /** Ohne Wert entsteht kein Schreiben; sonst gilt die Bedingung {{#name}} nur, wenn ein Wert da ist */
  pflicht?: boolean;
  beispiel?: string;
}

export interface Schreibvorlage {
  format: number;
  art: Schreibart;
  /** Anzeigename, z. B. „Vermieterbescheinigung“ */
  name: string;
  /** Wofür die Vorlage gedacht ist (für Claude und die Liste) */
  beschreibung?: string;
  betreff: string;
  /** Briefanrede mit Komma, z. B. „Sehr geehrte Damen und Herren,“ */
  anrede: string;
  abschnitte: VorlagenAbschnitt[];
  /** Satz vor dem Gruß */
  schlusssatz?: string;
  /** Grußformel; ohne Angabe „Mit freundlichem Gruß“ */
  gruss?: string;
  /** Anlagenvermerk unter der Unterschrift */
  anlagen?: string[];
  /** Feste Texte der Art außerhalb des Briefs (Fußnoten, Hinweise); welche es gibt, nennt der Katalog */
  texte?: Record<string, string>;
  /** Schalter der Art (z. B. welche Seiten der Abrechnung angehängt werden) */
  einstellungen?: Record<string, boolean>;
  /** Nur eigene Vorlagen: Felder, die beim Erstellen ausgefüllt werden */
  felder?: VorlagenFeld[];
  /** Nur eigene Vorlagen: Kategorie unter Dokumente (Vorgabe Schriftverkehr) */
  kategorie?: string;
}

export interface PlatzhalterEintrag {
  beschreibung: string;
  beispiel: string;
  /** Der Wert fehlt, wenn diese Bedingung nicht gilt — dann nur unter ihr verwenden */
  nurWenn?: string;
}

/**
 * Was ein Schreiben in einem bestimmten Fall tragen muss: mindestens einer der Blöcke oder Platzhalter. Es zählt nur der
 * Brieftext (Abschnitte und Schlusssatz), nicht Betreff, Anrede oder Fußzeile (Review 19.12.2026).
 */
export interface Pflichtangabe {
  was: string;
  wenn?: Bedingung;
  bloecke?: string[];
  platzhalter?: string[];
  /**
   * Wörter oder Wortstämme, die alle in einem Abschnitt zusammenstehen müssen (Groß-/Kleinschreibung egal), mit einem der
   * Platzhalter, wenn welche genannt sind — für Erklärungen, die nur der Wortlaut trägt („kündige … fristlos“).
   */
  woerter?: string[];
}

export interface VorlagenKatalog {
  art: Schreibart;
  titel: string;
  /** Text einer E-Mail statt eines Briefs: **fett** mitten im Text geht, Anlagenvermerk und Flattersatz nicht */
  mail?: boolean;
  /** Angaben, ohne die das Schreiben seinen Zweck verfehlt (Form, Beträge); geprüft beim Speichern und beim Setzen */
  pflicht?: Pflichtangabe[];
  /** Bedingungen, von denen immer nur eine gilt — die Vorschau schaltet beim Einschalten der einen die anderen aus */
  gruppen?: string[][];
  platzhalter: Record<string, PlatzhalterEintrag>;
  /** impliziert: gilt diese Bedingung, gelten auch jene (nachzahlung_voll → nachzahlung; etage → mit_vertrag) */
  bedingungen: Record<string, { beschreibung: string; beispiel: boolean; impliziert?: string[] }>;
  bloecke: Record<string, { beschreibung: string; beispiel: string[] }>;
  texte: Record<string, { beschreibung: string; pflicht: boolean }>;
  einstellungen: Record<string, { beschreibung: string; vorgabe: boolean }>;
  /** Darf die Vorlage eigene Felder anlegen? */
  eigeneFelder: boolean;
  /**
   * Wirklich mögliche Fälle (QA 16.12.2026): Bedingungen, die einander ausschließen (Nachzahlung/Guthaben), prüfen die
   * Probeläufe „alle an/aus“ nicht. Jede Vorlage der Art muss in jedem dieser Kontexte setzbar sein.
   */
  probeKontexte?: () => VorlagenKontext[];
}

/** Werte und Bedingungen eines konkreten Schreibens */
export interface VorlagenKontext {
  werte: Record<string, string | undefined>;
  bedingungen: Record<string, boolean>;
}

/** Kategorien unter Dokumente, in die ein eigenes Schreiben gehört */
export const EIGENE_KATEGORIEN = ['Schriftverkehr', 'Mieterunterlagen', 'Kündigung', 'Betriebskostenabrechnung', 'Versicherungen', 'Sonstiges'] as const;

// ─── Hilfen ────────────────────────────────────────────────────────────────────

function hat(obj: object | undefined, name: string): boolean {
  return !!obj && Object.prototype.hasOwnProperty.call(obj, name);
}

type Stueck = ReturnType<typeof zerlegeText>[number];

/** Setzt einen zerlegten Text. „**“ hat hier keine Bedeutung (der Briefbogen kennt nur ganz fette Absätze). */
function fuelle(stuecke: Stueck[], k: VorlagenKontext, katalog: VorlagenKatalog | null, benutzt?: Set<string>): string {
  let aus = '';
  for (const s of stuecke) {
    if (s.art === 'text') aus += s.text;
    else if (s.art === 'platzhalter') {
      const wert = hat(k.werte, s.name) ? k.werte[s.name] : undefined;
      if (wert === undefined || wert === null) {
        const eintrag = katalog && hat(katalog.platzhalter, s.name) ? katalog.platzhalter[s.name] : undefined;
        // Gilt die Bedingung des Platzhalters, fehlt der Wert in den Daten (z. B. kein Mietbeginn am Vertrag)
        const bedingungFehlt = eintrag?.nurWenn && !k.bedingungen[eintrag.nurWenn];
        throw new GeruestFehler(
          bedingungFehlt
            ? `Der Platzhalter {{${s.name}}} hat für dieses Schreiben keinen Wert (nur bei „${eintrag!.nurWenn}“).`
            : `Der Platzhalter {{${s.name}}} hat für dieses Schreiben keinen Wert — die Angabe ist nicht eingetragen.`,
        );
      }
      benutzt?.add(s.name);
      aus += wert;
    } else if (giltBedingung(s.nicht ? `!${s.name}` : s.name, k.bedingungen)) {
      aus += fuelle(s.inhalt, k, katalog, benutzt);
    }
  }
  return aus;
}

/** Text mit Platzhaltern füllen; doppelte Leerzeichen aus weggefallenen Stellen fallen weg */
export function fuelleText(text: string, k: VorlagenKontext, katalog: VorlagenKatalog | null = null, benutzt?: Set<string>): string {
  return fuelle(zerlegeText(text), k, katalog, benutzt)
    .split('\n')
    .map((z) => z.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n')
    .trim();
}

// ─── Rendern ───────────────────────────────────────────────────────────────────

export type GerenderterTeil =
  | { art: 'absatz'; id: string; text: string; titel?: string; fett?: boolean; linksbuendig?: boolean }
  | { art: 'liste'; id: string; punkte: string[]; titel?: string }
  | { art: 'block'; id: string; block: string; titel?: string };

export interface GerendertesSchreiben {
  betreff: string;
  anrede: string;
  teile: GerenderterTeil[];
  schlusssatz: string | null;
  gruss: string;
  anlagen: string[];
  texte: Record<string, string>;
  einstellungen: Record<string, boolean>;
}

export const STANDARD_GRUSS = 'Mit freundlichem Gruß';

/** Die Einstellungen der Vorlage, fehlende mit der Vorgabe des Katalogs */
export function einstellungenMitVorgabe(v: Schreibvorlage, katalog: VorlagenKatalog): Record<string, boolean> {
  const aus: Record<string, boolean> = {};
  for (const [name, e] of Object.entries(katalog.einstellungen)) {
    aus[name] = hat(v.einstellungen, name) ? !!v.einstellungen![name] : e.vorgabe;
  }
  return aus;
}

/** Die Vorlage für ein Schreiben: Bedingungen auswerten, Platzhalter füllen, Pflichtangaben prüfen. Blöcke setzt der Generator. */
export function rendereVorlage(
  v: Schreibvorlage,
  k: VorlagenKontext,
  katalog: VorlagenKatalog,
  /** ohnePflicht: nur für Probeläufe und Vorschauen mit Bedingungen, die es so zusammen nicht gibt */
  opt: { ohnePflicht?: boolean } = {},
): GerendertesSchreiben {
  const teile: GerenderterTeil[] = [];
  // Je gedrucktem Abschnitt: Wortlaut und verwendete Platzhalter, für die Pflichtangaben
  const gedruckt: Array<{ text: string; platzhalter: Set<string> }> = [];
  for (const a of v.abschnitte) {
    if (!giltBedingung(a.wenn, k.bedingungen)) continue;
    const benutzt = new Set<string>();
    const titel = a.titel ? fuelleText(a.titel, k, katalog, benutzt) || undefined : undefined;
    if (a.block) {
      teile.push({ art: 'block', id: a.id, block: a.block, ...(titel ? { titel } : {}) });
      gedruckt.push({ text: titel ?? '', platzhalter: benutzt });
      continue;
    }
    const text = fuelleText(a.text ?? '', k, katalog, benutzt);
    // Ein Absatz, dessen Text ganz unter nicht geltenden Stellen stand, fällt weg
    if (!text) continue;
    if (a.aufzaehlung) {
      // Nur ein Aufzählungszeichen mit Leerzeichen danach fällt weg; „-5 °C“ bleibt (QA 16.12.2026)
      const punkte = text.split('\n').map((z) => z.trim().replace(/^[-•*]\s+/, '').trim()).filter((z) => z && !/^[-•*]$/.test(z));
      if (punkte.length === 0) continue;
      teile.push({ art: 'liste', id: a.id, punkte, ...(titel ? { titel } : {}) });
      gedruckt.push({ text: `${titel ?? ''} ${text}`, platzhalter: benutzt });
      continue;
    }
    // Zeilenumbrüche im Text werden eigene Absätze, wie im Freitext der Dialoge
    gedruckt.push({ text: `${titel ?? ''} ${text}`, platzhalter: benutzt });
    const absaetze = text.split(/\n+/).map((z) => z.trim()).filter(Boolean);
    absaetze.forEach((t, i) => {
      teile.push({
        art: 'absatz',
        id: a.id,
        text: t,
        ...(i === 0 && titel ? { titel } : {}),
        ...(a.fett ? { fett: true } : {}),
        ...(a.linksbuendig ? { linksbuendig: true } : {}),
      });
    });
  }
  const texte: Record<string, string> = {};
  for (const name of Object.keys(katalog.texte)) {
    texte[name] = hat(v.texte, name) ? fuelleText(v.texte![name], k, katalog) : '';
  }
  const imSchluss = new Set<string>();
  const schlusssatz = v.schlusssatz ? fuelleText(v.schlusssatz, k, katalog, imSchluss) || null : null;
  if (schlusssatz) gedruckt.push({ text: schlusssatz, platzhalter: imSchluss });
  const fertig: GerendertesSchreiben = {
    // Ein Umbruch aus den Stammdaten (Anschrift) macht den Betreff nicht mehrzeilig (QA 19.12.2026)
    betreff: fuelleText(v.betreff, k, katalog).replace(/\s*\n\s*/g, ' '),
    anrede: fuelleText(v.anrede, k, katalog),
    teile,
    schlusssatz,
    gruss: v.gruss?.trim() ? fuelleText(v.gruss, k, katalog) : STANDARD_GRUSS,
    anlagen: (v.anlagen ?? []).map((x) => fuelleText(x, k, katalog)).filter(Boolean),
    texte,
    einstellungen: einstellungenMitVorgabe(v, katalog),
  };
  if (!opt.ohnePflicht) {
    const bloecke = new Set(teile.map((t) => (t.art === 'block' ? t.block : '')));
    const erfuellt = (p: Pflichtangabe) =>
      (p.bloecke ?? []).some((b) => bloecke.has(b)) ||
      ((p.platzhalter || p.woerter) &&
        gedruckt.some(
          (g) =>
            (!p.platzhalter || p.platzhalter.some((x) => g.platzhalter.has(x))) &&
            (p.woerter ?? []).every((w) => g.text.toLowerCase().includes(w.toLowerCase())),
        ));
    const fehlt = (katalog.pflicht ?? []).filter((p) => giltBedingung(p.wenn, k.bedingungen) && !erfuellt(p));
    if (fehlt.length > 0) throw new GeruestFehler(`Dem Schreiben fehlt eine Pflichtangabe: ${fehlt.map(pflichtText).join(' ')}`);
  }
  return fertig;
}

/** „Gründe der Kündigung (Block gruende)“ — sagt, womit sich die Pflichtangabe erfüllen lässt */
export function pflichtText(p: Pflichtangabe): string {
  const wege = [...(p.bloecke ?? []).map((b) => `Block „${b}“`), ...(p.platzhalter ?? []).map((x) => `{{${x}}}`)];
  if (p.woerter) {
    const woerter = p.woerter.map((w) => `„${w}“`).join(' und ');
    return `${p.was} (in einem Abschnitt zusammen: ${woerter}${wege.length > 0 ? ` mit ${wege.join(' oder ')}` : ''}).`;
  }
  return `${p.was} (${wege.join(' oder ')}).`;
}

/** Nennt die Bedingung „!freitext“ — dieser Abschnitt weicht einem eigenen Text */
function weichtFreitext(b: Bedingung | undefined): boolean {
  if (b === undefined) return false;
  if (typeof b === 'string') return b === '!freitext';
  return ('alle' in b ? b.alle : []).some(weichtFreitext);
}

/**
 * Vorbelegung des Felds „Text anpassen“ in den Dialogen (19.12.2026): der zusammenhängende Standardtext, den ein eigener
 * Text ersetzt — die Abschnitte mit „!freitext“ ab dem ersten. Listen stehen eingerückt, so liest der Druck sie zurück
 * (freitextBloecke).
 */
export function standardtext(
  v: Schreibvorlage,
  k: VorlagenKontext,
  katalog: VorlagenKatalog,
  blockZeilen: Record<string, string[]>,
): string[] {
  const von = v.abschnitte.findIndex((a) => weichtFreitext(a.wenn));
  if (von < 0) return [];
  let bis = von;
  while (bis < v.abschnitte.length && weichtFreitext(v.abschnitte[bis].wenn)) bis++;
  const s = rendereVorlage({ ...v, abschnitte: v.abschnitte.slice(von, bis) }, k, katalog, { ohnePflicht: true });
  return s.teile.flatMap((t) => [
    ...(t.titel ? [t.titel] : []),
    ...(t.art === 'absatz' ? [t.text] : t.art === 'liste' ? t.punkte.map((p) => `  ${p}`) : (blockZeilen[t.block] ?? []).map((z) => `  ${z}`)),
  ]);
}


/** Was ein Generator außer den Daten braucht: die geprüfte Vorlage (immer die aktive Fassung, in Vorschauen auch ein Entwurf) */
export interface SchreibenSatz {
  vorlage: Schreibvorlage;
}

/** Titel eines Blocks als eigene fette Zeile darüber — für Blöcke ohne eigene Einleitung */
export function blockTitel(brief: Brief, titel: string | undefined): void {
  if (titel) brief.absatz(titel, { fett: true, blocksatz: false });
}

/**
 * Schreibt den Brieftext zwischen Anrede und Gruß auf den Briefbogen. Blöcke zeichnet der Generator (`bloecke`); ein
 * Block, den er für dieses Schreiben nicht kennt, bricht ab, statt still zu fehlen.
 */
export function setzeBrieftext(
  brief: Brief,
  s: GerendertesSchreiben,
  bloecke: Record<string, (brief: Brief, titel?: string) => void>,
  zusatz?: { anlagen?: string[] },
): void {
  brief.anrede(s.anrede);
  for (const t of s.teile) {
    if (t.art === 'absatz') brief.absatz(t.text, { fett: !!t.fett, blocksatz: !t.linksbuendig, titel: t.titel });
    else if (t.art === 'liste') {
      if (t.titel) brief.absatz(t.titel, { fett: true, blocksatz: false });
      brief.aufzaehlung(t.punkte);
    } else {
      const zeichne = hat(bloecke, t.block) ? bloecke[t.block] : undefined;
      if (!zeichne) throw new GeruestFehler(`Den Block „${t.block}“ gibt es in diesem Schreiben nicht.`);
      zeichne(brief, t.titel);
    }
  }
  brief.schluss({
    satz: s.schlusssatz ?? undefined,
    gruss: s.gruss,
    anlagen: [...s.anlagen, ...(zusatz?.anlagen ?? []).map((x) => x.trim()).filter(Boolean)],
  });
}

/** Lesefassung für Vorschau und Chat */
export function alsLesetext(s: GerendertesSchreiben, blockText: (name: string) => string[] = (n) => [`[Block: ${n}]`]): string {
  const zeilen: string[] = [`Betreff: ${s.betreff}`, '', s.anrede, ''];
  for (const t of s.teile) {
    if (t.titel) zeilen.push(t.titel);
    if (t.art === 'absatz') zeilen.push(t.text, '');
    else if (t.art === 'liste') zeilen.push(...t.punkte.map((p) => `• ${p}`), '');
    else zeilen.push(...blockText(t.block), '');
  }
  if (s.schlusssatz) zeilen.push(s.schlusssatz, '');
  zeilen.push(s.gruss);
  if (s.anlagen.length) zeilen.push('', 'Anlagen:', ...s.anlagen.map((a, i) => `${i + 1}. ${a}`));
  const texte = Object.entries(s.texte).filter(([, t]) => t);
  if (texte.length) zeilen.push('', ...texte.map(([n, t]) => `[${n}] ${t}`));
  return zeilen.join('\n');
}

// ─── Prüfen ────────────────────────────────────────────────────────────────────

const MAX_ZEICHEN = 200_000;
const MAX_ABSCHNITTE = 200;
const MAX_FELDER = 40;
const MAX_BETREFF = 300;

export interface VorlagenPruefung {
  fehler: string[];
  hinweise: string[];
}

function pruefeBedingung(b: unknown, bekannt: Set<string>, wo: string, fehler: string[]): void {
  if (typeof b === 'string') {
    const name = b.replace(/^!/, '');
    if (!/^!?[a-z][a-z0-9_]{0,59}$/.test(b)) fehler.push(`${wo}: „${b}“ ist kein gültiger Bedingungsname.`);
    else if (!bekannt.has(name)) fehler.push(`${wo}: Die Bedingung „${name}“ gibt es nicht.`);
    return;
  }
  if (b && typeof b === 'object' && !Array.isArray(b)) {
    const schluessel = Object.keys(b);
    const liste = (b as Record<string, unknown>).alle ?? (b as Record<string, unknown>).eine;
    if (schluessel.length === 1 && (schluessel[0] === 'alle' || schluessel[0] === 'eine') && Array.isArray(liste) && liste.length > 0) {
      for (const x of liste) pruefeBedingung(x, bekannt, wo, fehler);
      return;
    }
  }
  fehler.push(`${wo}: Eine Bedingung ist ein Name, „!Name“, { "alle": [...] } oder { "eine": [...] }.`);
}

/**
 * Was an einer Stelle sicher gilt: die Bedingungen des Umfelds, alles, was sie implizieren, und was immer gilt. Ein
 * Platzhalter mit nur_wenn muss unter seiner Bedingung stehen — statisch geprüft wie im Vertragsgerüst (Review
 * 16.12.2026: die Probeläufe allein ließen {{#wohnraum}}{{wohnflaeche}}{{/wohnraum}} durch).
 */
interface Umfeldregeln {
  nurWenn: Record<string, string>;
  impliziert: Record<string, string[]>;
  immer: Set<string>;
}

function mitFolgen(namen: Iterable<string>, regeln: Umfeldregeln): Set<string> {
  const aus = new Set(regeln.immer);
  const offen = [...namen];
  while (offen.length) {
    const n = offen.pop()!;
    if (aus.has(n)) continue;
    aus.add(n);
    offen.push(...(regeln.impliziert[n] ?? []));
  }
  return aus;
}

/** Bedingungen, die gelten, wenn `wenn` gilt (nur Name und „alle“; „!x“ und „eine“ sichern nichts) */
function sicherGeltend(b: unknown, ziel: string[]): void {
  if (typeof b === 'string' && !b.startsWith('!')) ziel.push(b);
  else if (b && typeof b === 'object' && Array.isArray((b as { alle?: unknown }).alle)) for (const x of (b as { alle: unknown[] }).alle) sicherGeltend(x, ziel);
}

function umfeldregeln(v: Record<string, unknown>, katalog: VorlagenKatalog): Umfeldregeln {
  const nurWenn: Record<string, string> = {};
  for (const [n, e] of Object.entries(katalog.platzhalter)) if (e.nurWenn) nurWenn[n] = e.nurWenn;
  // Ein freiwilliges eigenes Feld hat nur einen Wert, wenn es angegeben ist
  for (const f of Array.isArray(v.felder) ? v.felder : []) {
    if (f && typeof f.name === 'string' && !f.pflicht) nurWenn[f.name] = f.name;
  }
  const impliziert: Record<string, string[]> = {};
  for (const [n, e] of Object.entries(katalog.bedingungen)) if (e.impliziert) impliziert[n] = e.impliziert;
  const e = v.einstellungen && typeof v.einstellungen === 'object' ? (v.einstellungen as Record<string, unknown>) : {};
  const vertragNoetig = hat(katalog.einstellungen, 'vertrag_noetig') && (hat(e, 'vertrag_noetig') ? e.vertrag_noetig === true : katalog.einstellungen.vertrag_noetig.vorgabe);
  return { nurWenn, impliziert, immer: new Set(vertragNoetig ? ['mit_vertrag'] : []) };
}

/** Platzhalter und Bedingungen eines Textes prüfen (Syntax, Namen, Platzhalter nur unter ihrer Bedingung) */
function pruefeText(
  text: unknown,
  wo: string,
  namen: { platzhalter: Set<string>; bedingungen: Set<string> },
  fehler: string[],
  pflicht = false,
  umfeld?: { regeln: Umfeldregeln; wenn?: unknown },
): void {
  if (text === undefined || text === null) {
    if (pflicht) fehler.push(`${wo}: Text fehlt.`);
    return;
  }
  if (typeof text !== 'string') {
    fehler.push(`${wo}: Der Text muss eine Zeichenkette sein.`);
    return;
  }
  if (pflicht && !text.trim()) {
    fehler.push(`${wo}: Text ist leer.`);
    return;
  }
  let stuecke: Stueck[];
  try {
    stuecke = zerlegeText(text);
  } catch (e) {
    fehler.push(`${wo}: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  const start: string[] = [];
  sicherGeltend(umfeld?.wenn, start);
  const geh = (liste: Stueck[], gilt: string[]) => {
    for (const s of liste) {
      if (s.art === 'platzhalter') {
        if (!namen.platzhalter.has(s.name)) fehler.push(`${wo}: Den Platzhalter {{${s.name}}} gibt es nicht.`);
        else if (umfeld) {
          const noetig = hat(umfeld.regeln.nurWenn, s.name) ? umfeld.regeln.nurWenn[s.name] : undefined;
          if (noetig && !mitFolgen(gilt, umfeld.regeln).has(noetig)) {
            fehler.push(`${wo}: {{${s.name}}} hat nur einen Wert, wenn „${noetig}“ gilt — die Stelle in {{#${noetig}}}…{{/${noetig}}} setzen oder den Abschnitt mit "wenn": "${noetig}" versehen.`);
          }
        }
      }
      if (s.art === 'abschnitt') {
        if (!namen.bedingungen.has(s.name)) fehler.push(`${wo}: Die Bedingung „${s.name}“ in {{#${s.name}}} gibt es nicht.`);
        geh(s.inhalt, s.nicht ? gilt : [...gilt, s.name]);
      }
    }
  };
  geh(stuecke, start);
}

/** Namen, die in einer Vorlage gelten: Katalog plus eigene Felder (je Feld ein Platzhalter und eine Bedingung) */
export function namenDerVorlage(v: Pick<Schreibvorlage, 'felder'>, katalog: VorlagenKatalog): { platzhalter: Set<string>; bedingungen: Set<string> } {
  const platzhalter = new Set(Object.keys(katalog.platzhalter));
  const bedingungen = new Set(Object.keys(katalog.bedingungen));
  for (const f of Array.isArray(v.felder) ? v.felder : []) {
    if (f && typeof f.name === 'string') {
      platzhalter.add(f.name);
      bedingungen.add(f.name);
    }
  }
  return { platzhalter, bedingungen };
}

/** Prüft Form und Namen einer Vorlage gegen den Katalog ihrer Art */
export function pruefeVorlage(wert: unknown, katalog: VorlagenKatalog): VorlagenPruefung {
  const fehler: string[] = [];
  const hinweise: string[] = [];
  if (!wert || typeof wert !== 'object' || Array.isArray(wert)) return { fehler: ['Die Vorlage muss ein Objekt sein.'], hinweise };
  const v = wert as Record<string, unknown>;
  if (JSON.stringify(v).length > MAX_ZEICHEN) fehler.push(`Die Vorlage ist zu lang (mehr als ${MAX_ZEICHEN} Zeichen).`);
  const erlaubt = new Set(['format', 'art', 'name', 'beschreibung', 'betreff', 'anrede', 'abschnitte', 'schlusssatz', 'gruss', 'anlagen', 'texte', 'einstellungen', 'felder', 'kategorie']);
  for (const k of Object.keys(v)) if (!erlaubt.has(k)) fehler.push(`Unbekanntes Feld „${k}“ in der Vorlage.`);
  if (v.format !== VORLAGEN_FORMAT) fehler.push(`format muss ${VORLAGEN_FORMAT} sein.`);
  if (v.art !== katalog.art) fehler.push(`art muss „${katalog.art}“ sein.`);
  if (typeof v.name !== 'string' || !v.name.trim() || v.name.length > 120) fehler.push('name fehlt oder ist länger als 120 Zeichen.');
  if (v.beschreibung !== undefined && (typeof v.beschreibung !== 'string' || v.beschreibung.length > 1000)) fehler.push('beschreibung muss Text bis 1000 Zeichen sein.');

  // Eigene Felder
  if (v.felder !== undefined) {
    if (!katalog.eigeneFelder) fehler.push(`Vorlagen der Art „${katalog.art}“ haben keine eigenen Felder.`);
    else if (!Array.isArray(v.felder) || v.felder.length > MAX_FELDER) fehler.push(`felder muss eine Liste mit höchstens ${MAX_FELDER} Einträgen sein.`);
    else {
      const gesehen = new Set<string>();
      v.felder.forEach((f, i) => {
        const wo = `Feld ${i + 1}`;
        if (!f || typeof f !== 'object') return void fehler.push(`${wo}: muss ein Objekt sein.`);
        const feld = f as Record<string, unknown>;
        for (const k of Object.keys(feld)) if (!['name', 'beschreibung', 'pflicht', 'beispiel'].includes(k)) fehler.push(`${wo}: unbekanntes Feld „${k}“.`);
        if (typeof feld.name !== 'string' || !ID_MUSTER.test(feld.name)) fehler.push(`${wo}: name klein mit Unterstrich, z. B. „einzugsdatum“.`);
        else if (hat(katalog.platzhalter, feld.name) || hat(katalog.bedingungen, feld.name)) fehler.push(`${wo}: „${feld.name}“ ist schon ein Platzhalter oder eine Bedingung des Katalogs.`);
        else if (gesehen.has(feld.name)) fehler.push(`${wo}: „${feld.name}“ kommt doppelt vor.`);
        else gesehen.add(feld.name);
        if (typeof feld.beschreibung !== 'string' || !feld.beschreibung.trim() || feld.beschreibung.length > 300) fehler.push(`${wo}: beschreibung fehlt (bis 300 Zeichen).`);
        if (feld.pflicht !== undefined && typeof feld.pflicht !== 'boolean') fehler.push(`${wo}: pflicht ist true oder false.`);
        if (feld.beispiel !== undefined && (typeof feld.beispiel !== 'string' || feld.beispiel.length > 500)) fehler.push(`${wo}: beispiel ist Text bis 500 Zeichen.`);
      });
    }
  }
  if (v.kategorie !== undefined) {
    if (katalog.art !== 'eigen') fehler.push('kategorie gibt es nur bei eigenen Vorlagen.');
    else if (!(EIGENE_KATEGORIEN as readonly unknown[]).includes(v.kategorie)) fehler.push(`kategorie ist eine von: ${EIGENE_KATEGORIEN.join(', ')}.`);
  }

  const namen = namenDerVorlage(v as Pick<Schreibvorlage, 'felder'>, katalog);
  const regeln = umfeldregeln(v, katalog);
  pruefeText(v.betreff, 'Betreff', namen, fehler, true, { regeln });
  pruefeText(v.anrede, 'Anrede', namen, fehler, true, { regeln });
  pruefeText(v.schlusssatz, 'Schlusssatz', namen, fehler, false, { regeln });
  pruefeText(v.gruss, 'Gruß', namen, fehler, false, { regeln });
  // Mit Bedingungen steht mehr in der Vorlage als im Brief; den fertigen Betreff begrenzen die Probeläufe
  if (typeof v.betreff === 'string' && v.betreff.length > 1500) fehler.push('Der Betreff ist länger als 1500 Zeichen.');
  if (typeof v.betreff === 'string' && /[\r\n]/.test(v.betreff)) fehler.push('Der Betreff steht in einer Zeile.');

  if (katalog.mail && Array.isArray(v.anlagen) && v.anlagen.length > 0) fehler.push('Eine E-Mail hat keinen Anlagenvermerk; das Schreiben hängt die App selbst an.');
  if (v.anlagen !== undefined) {
    if (!Array.isArray(v.anlagen) || v.anlagen.length > 20) fehler.push('anlagen ist eine Liste mit höchstens 20 Einträgen.');
    else v.anlagen.forEach((a, i) => pruefeText(a, `Anlage ${i + 1}`, namen, fehler, true, { regeln }));
  }

  const bloecke = new Set<string>();
  if (!Array.isArray(v.abschnitte)) fehler.push('abschnitte muss eine Liste sein.');
  else {
    if (v.abschnitte.length > MAX_ABSCHNITTE) fehler.push(`Höchstens ${MAX_ABSCHNITTE} Abschnitte.`);
    const ids = new Set<string>();
    v.abschnitte.forEach((roh, i) => {
      const wo = `Abschnitt ${i + 1}`;
      if (!roh || typeof roh !== 'object' || Array.isArray(roh)) return void fehler.push(`${wo}: muss ein Objekt sein.`);
      const a = roh as Record<string, unknown>;
      const hier = typeof a.id === 'string' ? `Abschnitt „${a.id}“` : wo;
      for (const k of Object.keys(a)) {
        if (!['id', 'text', 'block', 'titel', 'wenn', 'fett', 'linksbuendig', 'aufzaehlung'].includes(k)) fehler.push(`${hier}: unbekanntes Feld „${k}“.`);
      }
      if (typeof a.id !== 'string' || !ID_MUSTER.test(a.id)) fehler.push(`${wo}: id klein mit Unterstrich, z. B. „einleitung“.`);
      else if (ids.has(a.id)) fehler.push(`${hier}: Die id kommt doppelt vor.`);
      else ids.add(a.id);
      const mitText = a.text !== undefined;
      const mitBlock = a.block !== undefined;
      if (mitText === mitBlock) fehler.push(`${hier}: entweder text oder block.`);
      if (mitBlock) {
        if (typeof a.block !== 'string' || !hat(katalog.bloecke, a.block)) {
          const liste = Object.keys(katalog.bloecke);
          fehler.push(`${hier}: Den Block „${String(a.block)}“ gibt es nicht${liste.length ? ` (vorhanden: ${liste.join(', ')})` : ' (diese Art hat keine Blöcke)'}.`);
        } else {
          if (bloecke.has(a.block)) hinweise.push(`Der Block „${a.block}“ steht mehrfach im Schreiben.`);
          bloecke.add(a.block);
        }
        if (katalog.mail && a.block === 'kasten' && a.titel === undefined) fehler.push(`${hier}: Der Text des Kastens steht im Feld titel, es fehlt.`);
        if (a.fett !== undefined || a.linksbuendig !== undefined || a.aufzaehlung !== undefined) fehler.push(`${hier}: fett, linksbuendig und aufzaehlung gelten nur für Text.`);
      }
      if (mitText) pruefeText(a.text, hier, namen, fehler, true, { regeln, wenn: a.wenn });
      if (a.titel !== undefined) pruefeText(a.titel, `${hier} (Titel)`, namen, fehler, true, { regeln, wenn: a.wenn });
      if (a.wenn !== undefined) pruefeBedingung(a.wenn, namen.bedingungen, hier, fehler);
      for (const k of ['fett', 'linksbuendig', 'aufzaehlung']) {
        if (a[k] !== undefined && typeof a[k] !== 'boolean') fehler.push(`${hier}: ${k} ist true oder false.`);
      }
      if (katalog.mail && a.linksbuendig !== undefined) fehler.push(`${hier}: linksbuendig gibt es in einer E-Mail nicht.`);
      if (katalog.mail) {
        for (const t of [a.text, a.titel]) if (typeof t === 'string' && t.split('**').length % 2 === 0) fehler.push(`${hier}: „**“ steht einzeln — fett ist **so** markiert.`);
      } else if (typeof a.text === 'string' && a.text.includes('**')) hinweise.push(`${hier}: „**“ wird als Text gedruckt — fett geht nur für den ganzen Absatz (fett: true).`);
    });
    if (v.abschnitte.length === 0) fehler.push('Das Schreiben hat keinen Abschnitt.');
  }

  if (v.texte !== undefined) {
    if (!v.texte || typeof v.texte !== 'object' || Array.isArray(v.texte)) fehler.push('texte ist ein Objekt { name: text }.');
    else {
      for (const [name, t] of Object.entries(v.texte as Record<string, unknown>)) {
        if (!hat(katalog.texte, name)) fehler.push(`Den festen Text „${name}“ gibt es nicht${Object.keys(katalog.texte).length ? ` (vorhanden: ${Object.keys(katalog.texte).join(', ')})` : ''}.`);
        else pruefeText(t, `Text „${name}“`, namen, fehler, false, { regeln });
      }
    }
  }
  for (const [name, t] of Object.entries(katalog.texte)) {
    if (t.pflicht && !(hat(v.texte as object, name) && typeof (v.texte as Record<string, unknown>)[name] === 'string')) {
      fehler.push(`Der feste Text „${name}“ fehlt (${t.beschreibung}).`);
    }
  }
  if (v.einstellungen !== undefined) {
    if (!v.einstellungen || typeof v.einstellungen !== 'object' || Array.isArray(v.einstellungen)) fehler.push('einstellungen ist ein Objekt { name: true/false }.');
    else {
      for (const [name, w] of Object.entries(v.einstellungen as Record<string, unknown>)) {
        if (!hat(katalog.einstellungen, name)) fehler.push(`Die Einstellung „${name}“ gibt es nicht${Object.keys(katalog.einstellungen).length ? ` (vorhanden: ${Object.keys(katalog.einstellungen).join(', ')})` : ''}.`);
        else if (typeof w !== 'boolean') fehler.push(`Einstellung „${name}“ ist true oder false.`);
      }
    }
  }
  // Ein Block, den die Art rechnet (z. B. die Kostenübersicht), fehlt — das Schreiben nennte dann keine Beträge (Review 16.12.2026)
  for (const name of Object.keys(katalog.bloecke)) {
    if (Array.isArray(v.abschnitte) && !bloecke.has(name) && name !== 'kasten') hinweise.push(`Der Block „${name}“ steht nicht im Schreiben (${katalog.bloecke[name].beschreibung.split('.')[0]}).`);
  }
  return { fehler, hinweise };
}

// ─── Beispielwerte und Probelauf ────────────────────────────────────────────────

/** Beispielkontext aus dem Katalog (eigene Felder mit ihrem Beispiel) */
export function beispielKontext(v: Pick<Schreibvorlage, 'felder'>, katalog: VorlagenKatalog, bedingungen: Record<string, boolean> = {}): VorlagenKontext {
  const b: Record<string, boolean> = {};
  for (const [n, e] of Object.entries(katalog.bedingungen)) b[n] = hat(bedingungen, n) ? bedingungen[n] : e.beispiel;
  const werte: Record<string, string | undefined> = {};
  for (const [n, e] of Object.entries(katalog.platzhalter)) werte[n] = e.nurWenn && !b[e.nurWenn] ? undefined : e.beispiel;
  for (const f of v.felder ?? []) {
    const an = hat(bedingungen, f.name) ? bedingungen[f.name] : true;
    b[f.name] = !!f.pflicht || an;
    werte[f.name] = f.pflicht || an ? f.beispiel ?? `[${f.beschreibung}]` : undefined;
  }
  return { werte, bedingungen: b };
}

function pruefeBetreff(s: GerendertesSchreiben): void {
  if (!s.betreff) throw new GeruestFehler('Der Betreff ist leer.');
  if (s.betreff.length > MAX_BETREFF) throw new GeruestFehler(`Der fertige Betreff ist länger als ${MAX_BETREFF} Zeichen.`);
}

/**
 * Prüft eine Vorlage wie vor dem Speichern: alle Fehler der Prüfung, dann Probeläufe mit den Beispielwerten (Vorgabe,
 * alle Bedingungen an, alle aus), damit kein Platzhalter ohne Wert bleibt. Wirft GeruestFehler mit allen Gründen.
 */
export function pruefeVorSpeichern(wert: unknown, katalog: VorlagenKatalog): { vorlage: Schreibvorlage; hinweise: string[] } {
  const p = pruefeVorlage(wert, katalog);
  if (p.fehler.length > 0) {
    throw new GeruestFehler(`Die Vorlage hat ${p.fehler.length} Fehler: ${p.fehler.slice(0, 15).join(' ')}${p.fehler.length > 15 ? ' …' : ''}`);
  }
  const v = wert as Schreibvorlage;
  const namen = [...Object.keys(katalog.bedingungen), ...(v.felder ?? []).map((f) => f.name)];
  // Was immer gilt, bleibt in allen Probeläufen an: Ein eigenes Schreiben, das stets für einen Vertrag entsteht
  // (Einstellung vertrag_noetig), hat immer dessen Werte
  const fest: Record<string, boolean> = einstellungenMitVorgabe(v, katalog).vertrag_noetig ? { mit_vertrag: true } : {};
  const alleAn = { ...Object.fromEntries(namen.map((n) => [n, true])), ...fest };
  const alleAus = { ...Object.fromEntries(namen.map((n) => [n, false])), ...fest };
  const erklaerung = 'Platzhalter, die nur unter einer Bedingung einen Wert haben, gehören in {{#bedingung}}…{{/bedingung}}.';
  for (const b of [fest, alleAn, alleAus]) {
    try {
      const s = rendereVorlage(v, beispielKontext(v, katalog, b), katalog, { ohnePflicht: true });
      if (b === fest) pruefeBetreff(s);
    } catch (e) {
      const lauf = b === alleAn ? 'wenn alle Bedingungen gelten' : b === alleAus ? 'wenn keine Bedingung gilt' : 'mit den Beispielwerten';
      throw new GeruestFehler(`${e instanceof Error ? e.message : String(e)} (Probelauf ${lauf}: ${erklaerung})`);
    }
  }
  // Mögliche Fälle der Art; eigene Felder dabei mit ihrem Beispielwert
  const felder = beispielKontext(v, { ...katalog, platzhalter: {}, bedingungen: {} });
  for (const k of katalog.probeKontexte?.() ?? []) {
    try {
      pruefeBetreff(rendereVorlage(v, { werte: { ...k.werte, ...felder.werte }, bedingungen: { ...k.bedingungen, ...felder.bedingungen } }, katalog));
    } catch (e) {
      const an = Object.entries(k.bedingungen).filter(([, x]) => x).map(([n]) => n).join(', ');
      throw new GeruestFehler(`${e instanceof Error ? e.message : String(e)} (Probelauf mit einem möglichen Schreiben, in dem gilt: ${an || 'keine Bedingung'}. ${erklaerung})`);
    }
  }
  return { vorlage: v, hinweise: p.hinweise };
}

/** Werte der eigenen Felder aus der Eingabe; Pflichtfelder ohne Wert sperren */
export function feldwerte(v: Schreibvorlage, eingabe: Record<string, unknown> | undefined): { werte: Record<string, string | undefined>; bedingungen: Record<string, boolean>; fehlt: string[] } {
  const werte: Record<string, string | undefined> = {};
  const bedingungen: Record<string, boolean> = {};
  const fehlt: string[] = [];
  const bekannt = new Set((v.felder ?? []).map((f) => f.name));
  for (const name of Object.keys(eingabe ?? {})) {
    if (!bekannt.has(name)) fehlt.push(`Das Feld „${name}“ hat die Vorlage nicht (Felder: ${[...bekannt].join(', ') || 'keine'}).`);
  }
  for (const f of v.felder ?? []) {
    const roh = eingabe?.[f.name];
    const wert = typeof roh === 'number' ? (Number.isFinite(roh) ? String(roh) : '') : typeof roh === 'string' ? roh.trim() : '';
    if (!wert && f.pflicht) fehlt.push(`Das Pflichtfeld „${f.name}“ (${f.beschreibung}) hat keinen Wert.`);
    werte[f.name] = wert || undefined;
    bedingungen[f.name] = !!wert;
  }
  return { werte, bedingungen, fehlt };
}

// ─── Ändern ────────────────────────────────────────────────────────────────────

export type VorlagenAenderung =
  | { aktion: 'setzen'; feld: 'name' | 'beschreibung' | 'betreff' | 'anrede' | 'schlusssatz' | 'gruss' | 'kategorie'; wert: string | null }
  | { aktion: 'abschnitt_ersetzen'; id: string; abschnitt: VorlagenAbschnitt }
  | { aktion: 'abschnitt_einfuegen'; abschnitt: VorlagenAbschnitt; nach?: string; vor?: string }
  | { aktion: 'abschnitt_entfernen'; id: string }
  | { aktion: 'abschnitt_verschieben'; id: string; nach?: string; vor?: string }
  | { aktion: 'text_setzen'; name: string; wert: string | null }
  | { aktion: 'einstellung_setzen'; name: string; wert: boolean | null }
  | { aktion: 'anlagen_setzen'; wert: string[] }
  | { aktion: 'feld_setzen'; feld: VorlagenFeld }
  | { aktion: 'feld_entfernen'; name: string }
  | { aktion: 'ersetzen'; suche: string; durch: string };

export const AENDERUNGSAKTIONEN: Record<VorlagenAenderung['aktion'], string> = {
  setzen: 'Ein Feld der Vorlage setzen: feld (name, beschreibung, betreff, anrede, schlusssatz, gruss, kategorie), wert (null löscht schlusssatz, gruss, beschreibung, kategorie)',
  abschnitt_ersetzen: 'Abschnitt mit id durch abschnitt ersetzen (ganzes Objekt, die id darf sich ändern)',
  abschnitt_einfuegen: 'Neuen abschnitt einfügen, nach oder vor einer id; ohne beides ans Ende',
  abschnitt_entfernen: 'Abschnitt mit id entfernen',
  abschnitt_verschieben: 'Abschnitt mit id nach oder vor eine andere id verschieben',
  text_setzen: 'Festen Text der Art setzen (name aus dem Katalog), wert null entfernt ihn',
  einstellung_setzen: 'Schalter der Art setzen (name aus dem Katalog), wert null = Vorgabe',
  anlagen_setzen: 'Anlagenvermerk ersetzen (Liste, leer = keiner)',
  feld_setzen: 'Eigenes Feld anlegen oder ersetzen (nur eigene Vorlagen): { name, beschreibung, pflicht?, beispiel? }',
  feld_entfernen: 'Eigenes Feld entfernen',
  ersetzen: 'Text suchen und ersetzen — in Betreff, Anrede, allen Abschnitten, Schlusssatz, Gruß, Anlagen und festen Texten',
};

function kopie<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

function stelle(liste: VorlagenAbschnitt[], id: string): number {
  const i = liste.findIndex((a) => a.id === id);
  if (i < 0) throw new GeruestFehler(`Den Abschnitt „${id}“ gibt es nicht (vorhanden: ${liste.map((a) => a.id).join(', ')}).`);
  return i;
}

function einsetzen(liste: VorlagenAbschnitt[], a: VorlagenAbschnitt, ort: { nach?: string; vor?: string }): void {
  if (ort.nach && ort.vor) throw new GeruestFehler('Entweder nach oder vor, nicht beides.');
  if (ort.nach) liste.splice(stelle(liste, ort.nach) + 1, 0, a);
  else if (ort.vor) liste.splice(stelle(liste, ort.vor), 0, a);
  else liste.push(a);
}

/** Wendet Änderungen der Reihe nach an; prüft danach nicht (das tut pruefeVorSpeichern) */
export function aendereVorlage(v: Schreibvorlage, aenderungen: readonly VorlagenAenderung[]): { vorlage: Schreibvorlage; ersetzungen: number } {
  const n = kopie(v);
  let ersetzungen = 0;
  if (!Array.isArray(aenderungen) || aenderungen.length === 0) throw new GeruestFehler('Keine Änderung angegeben.');
  aenderungen.forEach((roh, i) => {
    const a = roh as VorlagenAenderung;
    const wo = `Änderung ${i + 1}`;
    switch (a?.aktion) {
      case 'setzen': {
        const felder = ['name', 'beschreibung', 'betreff', 'anrede', 'schlusssatz', 'gruss', 'kategorie'] as const;
        if (!felder.includes(a.feld)) throw new GeruestFehler(`${wo}: feld ist eines von ${felder.join(', ')}.`);
        if (a.wert === null) {
          if (['name', 'betreff', 'anrede'].includes(a.feld)) throw new GeruestFehler(`${wo}: ${a.feld} kann nicht entfernt werden.`);
          delete (n as unknown as Record<string, unknown>)[a.feld];
        } else if (typeof a.wert !== 'string') throw new GeruestFehler(`${wo}: wert ist Text oder null.`);
        else (n as unknown as Record<string, unknown>)[a.feld] = a.wert;
        break;
      }
      case 'abschnitt_ersetzen':
        if (!a.abschnitt || typeof a.abschnitt !== 'object') throw new GeruestFehler(`${wo}: abschnitt fehlt.`);
        n.abschnitte[stelle(n.abschnitte, a.id)] = kopie(a.abschnitt);
        break;
      case 'abschnitt_einfuegen':
        if (!a.abschnitt || typeof a.abschnitt !== 'object') throw new GeruestFehler(`${wo}: abschnitt fehlt.`);
        einsetzen(n.abschnitte, kopie(a.abschnitt), a);
        break;
      case 'abschnitt_entfernen':
        n.abschnitte.splice(stelle(n.abschnitte, a.id), 1);
        break;
      case 'abschnitt_verschieben': {
        if (a.nach === a.id || a.vor === a.id) throw new GeruestFehler(`${wo}: Ein Abschnitt kann nicht neben sich selbst stehen.`);
        if (!a.nach && !a.vor) throw new GeruestFehler(`${wo}: nach oder vor angeben.`);
        const [x] = n.abschnitte.splice(stelle(n.abschnitte, a.id), 1);
        einsetzen(n.abschnitte, x, a);
        break;
      }
      case 'text_setzen':
        n.texte = { ...(n.texte ?? {}) };
        if (a.wert === null) delete n.texte[a.name];
        else if (typeof a.wert !== 'string') throw new GeruestFehler(`${wo}: wert ist Text oder null.`);
        else n.texte[a.name] = a.wert;
        break;
      case 'einstellung_setzen':
        n.einstellungen = { ...(n.einstellungen ?? {}) };
        if (a.wert === null) delete n.einstellungen[a.name];
        else if (typeof a.wert !== 'boolean') throw new GeruestFehler(`${wo}: wert ist true, false oder null.`);
        else n.einstellungen[a.name] = a.wert;
        break;
      case 'anlagen_setzen':
        if (!Array.isArray(a.wert)) throw new GeruestFehler(`${wo}: wert ist eine Liste.`);
        if (a.wert.length === 0) delete n.anlagen;
        else n.anlagen = [...a.wert];
        break;
      case 'feld_setzen': {
        if (!a.feld || typeof a.feld !== 'object') throw new GeruestFehler(`${wo}: feld fehlt.`);
        const felder = [...(n.felder ?? [])];
        const j = felder.findIndex((f) => f.name === a.feld.name);
        if (j >= 0) felder[j] = kopie(a.feld);
        else felder.push(kopie(a.feld));
        n.felder = felder;
        break;
      }
      case 'feld_entfernen': {
        const felder = (n.felder ?? []).filter((f) => f.name !== a.name);
        if (felder.length === (n.felder ?? []).length) throw new GeruestFehler(`${wo}: Das Feld „${a.name}“ gibt es nicht.`);
        if (felder.length) n.felder = felder;
        else delete n.felder;
        break;
      }
      case 'ersetzen': {
        if (typeof a.suche !== 'string' || !a.suche) throw new GeruestFehler(`${wo}: suche fehlt.`);
        if (typeof a.durch !== 'string') throw new GeruestFehler(`${wo}: durch fehlt.`);
        const tausche = (t: string | undefined): string | undefined => {
          if (typeof t !== 'string' || !t.includes(a.suche)) return t;
          ersetzungen += t.split(a.suche).length - 1;
          return t.split(a.suche).join(a.durch);
        };
        n.betreff = tausche(n.betreff) as string;
        n.anrede = tausche(n.anrede) as string;
        if (n.schlusssatz !== undefined) n.schlusssatz = tausche(n.schlusssatz);
        if (n.gruss !== undefined) n.gruss = tausche(n.gruss);
        if (n.anlagen) n.anlagen = n.anlagen.map((x) => tausche(x) as string);
        for (const ab of n.abschnitte) {
          if (ab.text !== undefined) ab.text = tausche(ab.text);
          if (ab.titel !== undefined) ab.titel = tausche(ab.titel);
        }
        if (n.texte) for (const k of Object.keys(n.texte)) n.texte[k] = tausche(n.texte[k]) as string;
        break;
      }
      default:
        throw new GeruestFehler(`${wo}: Unbekannte Aktion „${String((a as { aktion?: unknown })?.aktion)}“ (möglich: ${Object.keys(AENDERUNGSAKTIONEN).join(', ')}).`);
    }
  });
  return { vorlage: n, ersetzungen };
}

// ─── Vergleichen ───────────────────────────────────────────────────────────────

export interface VorlagenUnterschied {
  wo: string;
  art: 'neu' | 'entfernt' | 'geaendert';
  vorher?: unknown;
  nachher?: unknown;
}

function gleich(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function vergleicheVorlagen(alt: Schreibvorlage, neu: Schreibvorlage): VorlagenUnterschied[] {
  const aus: VorlagenUnterschied[] = [];
  for (const feld of ['name', 'beschreibung', 'betreff', 'anrede', 'schlusssatz', 'gruss', 'kategorie', 'anlagen', 'einstellungen', 'felder'] as const) {
    if (!gleich(alt[feld], neu[feld])) aus.push({ wo: feld, art: 'geaendert', vorher: alt[feld] ?? null, nachher: neu[feld] ?? null });
  }
  const altIds = new Map(alt.abschnitte.map((a) => [a.id, a]));
  const neuIds = new Map(neu.abschnitte.map((a) => [a.id, a]));
  for (const [id, a] of neuIds) {
    const vorher = altIds.get(id);
    if (!vorher) aus.push({ wo: `Abschnitt ${id}`, art: 'neu', nachher: a });
    else if (!gleich(vorher, a)) aus.push({ wo: `Abschnitt ${id}`, art: 'geaendert', vorher, nachher: a });
  }
  for (const [id, a] of altIds) if (!neuIds.has(id)) aus.push({ wo: `Abschnitt ${id}`, art: 'entfernt', vorher: a });
  const altFolge = alt.abschnitte.map((a) => a.id).filter((id) => neuIds.has(id));
  const neuFolge = neu.abschnitte.map((a) => a.id).filter((id) => altIds.has(id));
  if (!gleich(altFolge, neuFolge)) aus.push({ wo: 'Reihenfolge', art: 'geaendert', vorher: altFolge, nachher: neuFolge });
  const texte = new Set([...Object.keys(alt.texte ?? {}), ...Object.keys(neu.texte ?? {})]);
  for (const t of texte) {
    const a = alt.texte?.[t];
    const b = neu.texte?.[t];
    if (!gleich(a, b)) aus.push({ wo: `Text ${t}`, art: a === undefined ? 'neu' : b === undefined ? 'entfernt' : 'geaendert', vorher: a, nachher: b });
  }
  return aus;
}

/** Platzhalter, Bedingungen und Blöcke, die eine Vorlage benutzt */
export function benutzteBausteine(v: Schreibvorlage): { platzhalter: string[]; bedingungen: string[]; bloecke: string[] } {
  const platzhalter = new Set<string>();
  const bedingungen = new Set<string>();
  const bloecke = new Set<string>();
  const geh = (liste: Stueck[]) => {
    for (const s of liste) {
      if (s.art === 'platzhalter') platzhalter.add(s.name);
      if (s.art === 'abschnitt') {
        bedingungen.add(s.name);
        geh(s.inhalt);
      }
    }
  };
  const text = (t: unknown) => {
    if (typeof t !== 'string') return;
    try {
      geh(zerlegeText(t));
    } catch {
      // ungültige Texte meldet die Prüfung
    }
  };
  const wenn = (b: unknown) => {
    if (typeof b === 'string') bedingungen.add(b.replace(/^!/, ''));
    else if (b && typeof b === 'object') for (const x of ((b as { alle?: unknown[] }).alle ?? (b as { eine?: unknown[] }).eine ?? [])) wenn(x);
  };
  [v.betreff, v.anrede, v.schlusssatz, v.gruss, ...(v.anlagen ?? []), ...Object.values(v.texte ?? {})].forEach(text);
  for (const a of v.abschnitte) {
    text(a.text);
    text(a.titel);
    wenn(a.wenn);
    if (a.block) bloecke.add(a.block);
  }
  return { platzhalter: [...platzhalter].sort(), bedingungen: [...bedingungen].sort(), bloecke: [...bloecke].sort() };
}

/** Schlüssel einer eigenen Vorlage aus ihrem Namen: „Vermieterbescheinigung“ → „vermieterbescheinigung“ */
export function schluesselAusName(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    // übrige Akzente (é → e) über die Zerlegung, statt sie wegzulassen
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const mitBuchstabe = /^[a-z]/.test(s) ? s : s ? `vorlage_${s}` : 'vorlage';
  return mitBuchstabe.slice(0, 50).replace(/_+$/, '');
}
