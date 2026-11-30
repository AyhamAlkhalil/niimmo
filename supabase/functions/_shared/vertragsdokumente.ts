// Vertragsdokumente: fachliche Art, Ablageort, Titel, Stand der Fassungen und Inhalts-Hash (30.11.2026).
// Eine Quelle für die App (über src/utils/mietvertrag/fassungen.ts) und den MCP-Server (Edge Function mcp). Ohne
// Importe, damit Vite und Deno die Datei gleich laden.
//
// Bis zum 30.11.2026 ließ sich eine Fassung nur am Pfad erkennen (unterschrieben, aus dem Generator, sonst
// „hochgeladen“), und Claude konnte deshalb keine Mietvertrags-Dokumente ablegen. Seitdem trägt `dokumente.dokumentart`
// die Art (entwurf, unterschrieben, anlage, ergaenzend); die Migration 20261130170000 hat den Bestand aus dem Pfad
// gefüllt. Gesetzt hat sie Vorrang vor dem Pfad; leer (Altbestand) gilt wie bisher der Pfad.

// ─── Arten ──────────────────────────────────────────────────────────────────

export const DOKUMENTARTEN = ['entwurf', 'unterschrieben', 'anlage', 'ergaenzend'] as const;
export type Dokumentart = (typeof DOKUMENTARTEN)[number];

export const DOKUMENTART_TEXT: Record<Dokumentart, string> = {
  entwurf: 'Entwurf',
  unterschrieben: 'Unterschriebene Fassung',
  anlage: 'Anlage',
  ergaenzend: 'Ergänzendes Dokument',
};

export function istDokumentart(wert: unknown): wert is Dokumentart {
  return typeof wert === 'string' && (DOKUMENTARTEN as readonly string[]).includes(wert);
}

// ─── Ablageort ──────────────────────────────────────────────────────────────

/**
 * Muster der Pfade (fassungArt, wie die App sie bis zum 30.11.2026 kannte):
 *  - unterschrieben: `mietvertraege/<vertrag>/Mietvertrag_unterschrieben_<stempel>[_<zufall>].<endung>`
 *  - Generator:      `mietvertraege/<vertrag>/Mietvertrag_<jjjj-mm-tt>_<hhmmss>.pdf`
 *  - Vermietung:     `mietvertrag-entwuerfe/<entwurf>/Mietvertrag_Entwurf_<stempel>.pdf` (Ablauf bis 11.11.2026)
 */
export const MUSTER_UNTERSCHRIEBEN = '/Mietvertrag_unterschrieben_';
export const MUSTER_GENERATOR = '^mietvertraege/[^/]+/Mietvertrag_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}\\.pdf$';
export const MUSTER_VERMIETUNG = '^mietvertrag-entwuerfe/[^/]+/Mietvertrag_Entwurf_';

const UNTERSCHRIEBEN = new RegExp(MUSTER_UNTERSCHRIEBEN);
const AUS_GENERATOR = new RegExp(MUSTER_GENERATOR);
const AUS_VERMIETUNG = new RegExp(MUSTER_VERMIETUNG);

/**
 * Art aus dem Pfad, in dieser Reihenfolge — dieselben Ausdrücke wie public.dokumentart_aus_pfad() der Migration
 * 20261130170000 (der Test src/utils/mietvertrag/vertragsdokumente.test.ts vergleicht beide). Erkannt wird alles, was
 * `vertragsdokumentPfad` erzeugt, dazu die Altmuster aus Generator, Vermietung und den Generator-Anlagen
 * (`Anlage1_…`). So bekommt ein Dokument seine Art zurück, wenn es aus der Kategorie Mietvertrag heraus- und wieder
 * hineinsortiert wird — eine Anlage gilt dann nicht als „hochgeladen“ und damit als hinterlegter Vertrag (Review 30.11.2026).
 */
export const PFAD_MUSTER: readonly { muster: string; art: Dokumentart }[] = [
  { muster: MUSTER_UNTERSCHRIEBEN, art: 'unterschrieben' },
  { muster: '^mietvertraege/[^/]+/Mietvertrag_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}(_[a-z0-9]{4,16})?\\.[a-z0-9]{1,5}$', art: 'entwurf' },
  { muster: MUSTER_VERMIETUNG, art: 'entwurf' },
  { muster: '^objekte/[^/]+/einheiten/[^/]+/Mietvertrag_Entwurf_', art: 'entwurf' },
  { muster: '^mietvertraege/[^/]+/Anlage[0-9]*_', art: 'anlage' },
  { muster: '^mietvertraege/[^/]+/Ergaenzung_', art: 'ergaenzend' },
];
const PFAD_REGELN = PFAD_MUSTER.map((m) => ({ ausdruck: new RegExp(m.muster), art: m.art }));

/** Die Art, die der Pfad nahelegt — wie die Rückfüllung in der Datenbank; alles andere bleibt ohne Art */
export function dokumentartAusPfad(pfad: string | null | undefined): Dokumentart | null {
  if (!pfad) return null;
  return PFAD_REGELN.find((r) => r.ausdruck.test(pfad))?.art ?? null;
}

/** Dateiname je Art; die unterschriebene Fassung behält ihr Muster, daran erkennt sie auch der Altbestand der App */
const DATEINAME: Record<Dokumentart, string> = {
  unterschrieben: 'Mietvertrag_unterschrieben',
  entwurf: 'Mietvertrag',
  anlage: 'Anlage',
  ergaenzend: 'Ergaenzung',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function teile(z: Date): Record<string, string> {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  return Object.fromEntries(f.formatToParts(z).map((t) => [t.type, t.value]));
}

/**
 * `jjjj-mm-tt_hhmmss` in deutscher Zeit — wie `schriftstueckPfad` der App. Die Edge Functions laufen in UTC; ohne feste
 * Zeitzone trügen Fassungen aus Claude eine um ein bis zwei Stunden verschobene Uhrzeit.
 */
export function stempel(jetzt: Date): string {
  const t = teile(jetzt);
  return `${t.year}-${t.month}-${t.day}_${t.hour}${t.minute}${t.second}`;
}

export interface PfadAngaben {
  art: Dokumentart;
  /** Anker Vertrag — sonst Objekt und Einheit (nur Entwurf einer Vermietung ohne Vertrag) */
  vertragId?: string | null;
  objektId?: string | null;
  einheitId?: string | null;
  /** Kleinbuchstaben und Ziffern, 1–5 Zeichen */
  endung: string;
  jetzt: Date;
  /**
   * Zufallsteil gegen zwei Ablagen in derselben Sekunde. Ein Entwurf aus dem Generator trägt keinen: Nur so passt er
   * auf das Generator-Muster, an dem ihn die App vor dem 30.11.2026 erkannte.
   */
  zufall?: string;
}

/**
 * Ablageort eines Vertragsdokuments im Bucket `dokumente`. Nie aus Namen gebaut (Umlaute lehnt der Speicher ab,
 * utils/storagePfad.ts), und jede Ablage bekommt einen eigenen Pfad: Eine unterschriebene Fassung wird nie
 * überschrieben (kein upsert; die Datenbank sperrt zusätzlich das Ersetzen).
 */
export function vertragsdokumentPfad(a: PfadAngaben): string {
  if (!/^[a-z0-9]{1,5}$/.test(a.endung)) throw new Error(`Ungültige Dateiendung: ${a.endung}`);
  if (a.zufall !== undefined && !/^[a-z0-9]{4,16}$/.test(a.zufall)) throw new Error('Ungültiger Zufallsteil');
  const rest = `${stempel(a.jetzt)}${a.zufall ? `_${a.zufall}` : ''}.${a.endung}`;
  if (a.vertragId) {
    if (!UUID.test(a.vertragId)) throw new Error('Ungültige Vertrags-ID');
    return `mietvertraege/${a.vertragId}/${DATEINAME[a.art]}_${rest}`;
  }
  if (a.art !== 'entwurf' || !a.objektId || !a.einheitId) {
    throw new Error('Ohne Vertrag lässt sich nur ein Entwurf ablegen, und zwar an Objekt und Einheit.');
  }
  if (!UUID.test(a.objektId) || !UUID.test(a.einheitId)) throw new Error('Ungültige Objekt- oder Einheiten-ID');
  return `objekte/${a.objektId}/einheiten/${a.einheitId}/Mietvertrag_Entwurf_${rest}`;
}

/** Zwölf Zeichen [a-z0-9] aus dem Zufallsgenerator von Browser bzw. Deno — gegen zwei Ablagen in derselben Sekunde */
export function zufallsteil(): string {
  const werte = crypto.getRandomValues(new Uint32Array(2));
  return Array.from(werte, (w) => w.toString(36).padStart(7, '0')).join('').slice(0, 12);
}

/** Ablageort einer Version der Mietvertragsvorlage */
export function vorlagePfad(jetzt: Date, zufall: string, endung: string): string {
  if (!/^[a-z0-9]{1,5}$/.test(endung) || !/^[a-z0-9]{4,16}$/.test(zufall)) throw new Error('Ungültiger Vorlagenpfad');
  return `vorlagen/mietvertrag/Mietvertragsvorlage_${stempel(jetzt)}_${zufall}.${endung}`;
}

/** Dateitypen einer Vorlage: die mit Claude erstellte Vorlage ist DOCX oder PDF */
export const VORLAGE_TYPEN = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
} as const;

// ─── Inhalts-Hash ───────────────────────────────────────────────────────────

/** SHA-256 als Kleinbuchstaben-Hex — Browser (crypto.subtle) und Deno rechnen gleich */
export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const daten = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', daten);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Die ersten zwölf Zeichen — genug, um zwei Dateien im Gespräch auseinanderzuhalten */
export function kurzHash(sha: string | null | undefined): string | null {
  return sha ? sha.slice(0, 12) : null;
}

// ─── Stand der Fassungen ────────────────────────────────────────────────────

/** Art am Pfad, wie bis zum 30.11.2026: unterschrieben, aus der Vorlage erstellt oder sonst hochgeladen */
export type FassungArt = 'unterschrieben' | 'erstellt' | 'hochgeladen';

export interface VertragsDokument {
  id: string;
  titel: string | null;
  pfad: string | null;
  hochgeladen_am: string | null;
  kategorie?: string | null;
  geloescht?: boolean | null;
  /** Seit 30.11.2026; leer im Altbestand ohne erkennbares Muster */
  dokumentart?: string | null;
}

export function fassungArt(pfad: string): FassungArt {
  if (UNTERSCHRIEBEN.test(pfad)) return 'unterschrieben';
  if (AUS_GENERATOR.test(pfad) || AUS_VERMIETUNG.test(pfad)) return 'erstellt';
  return 'hochgeladen';
}

/**
 * Was ein Vertragsdokument für den Stand bedeutet. Eine gesetzte Art hat Vorrang vor dem Pfad; Anlagen und ergänzende
 * Dokumente sind nie eine Fassung des Vertrags, auch nicht im Altbestand-Ersatz „hochgeladen“.
 */
export function wirksameArt(d: Pick<VertragsDokument, 'pfad' | 'dokumentart'>): FassungArt | 'anlage' | 'ergaenzend' {
  // Ohne gesetzte Art wie die Datenbank aus dem Pfad; was kein Muster trifft, ist eine hochgeladene Altdatei
  const art = istDokumentart(d.dokumentart) ? d.dokumentart : dokumentartAusPfad(d.pfad);
  switch (art) {
    case 'unterschrieben':
      return 'unterschrieben';
    case 'entwurf':
      return 'erstellt';
    case 'anlage':
    case 'ergaenzend':
      return art;
    default:
      return 'hochgeladen';
  }
}

export interface FassungenStand {
  /** Die maßgebliche unterschriebene Fassung (die neueste); `null`, wenn keine hinterlegt ist. */
  unterschrieben: VertragsDokument | null;
  /** Der neueste Entwurf (aus der Vorlage erstellt oder als Entwurf hochgeladen). */
  erstellt: VertragsDokument | null;
  /** Ein Entwurf, der neuer ist als die unterschriebene Fassung — er wartet auf die Unterschrift. */
  offenesPdf: VertragsDokument | null;
  /** Alle Fassungen (ohne gelöschte, ohne Anlagen und ergänzende Dokumente). */
  anzahl: number;
}

function zeit(d: VertragsDokument): number {
  const t = d.hochgeladen_am ? Date.parse(d.hochgeladen_am) : NaN;
  return Number.isFinite(t) ? t : 0;
}

function vertragsdokumente(dokumente: readonly VertragsDokument[]): VertragsDokument[] {
  return dokumente
    .filter((d) => !d.geloescht && !!d.pfad && (d.kategorie === undefined || d.kategorie === 'Mietvertrag'))
    .sort((a, b) => zeit(b) - zeit(a));
}

/**
 * `ausstehend` ist der Merker am Vertrag: Solange er steht, gilt nichts als unterschrieben — auch keine Datei, die
 * jemand im Reiter Dokumente hochgeladen hat. Ohne Merker (Altbestand, nachgereicht) gilt die neueste unterschriebene
 * oder, wenn es keine gibt, die neueste hochgeladene Datei ohne Art als hinterlegter Vertrag.
 */
export function fassungenStand(dokumente: readonly VertragsDokument[], ausstehend: boolean): FassungenStand {
  const vertrag = vertragsdokumente(dokumente);
  const neueste = (art: FassungArt) => vertrag.find((d) => wirksameArt(d) === art) ?? null;

  const unterschrieben = ausstehend ? null : neueste('unterschrieben') ?? neueste('hochgeladen');
  const erstellt = neueste('erstellt');
  const offenesPdf = erstellt && (!unterschrieben || zeit(erstellt) > zeit(unterschrieben)) ? erstellt : null;
  const anzahl = vertrag.filter((d) => {
    const art = wirksameArt(d);
    return art !== 'anlage' && art !== 'ergaenzend';
  }).length;
  return { unterschrieben, erstellt, offenesPdf, anzahl };
}

/** „12.11.2026“ aus einem Zeitstempel; leer, wenn er fehlt. */
export function fassungDatum(d: VertragsDokument | null): string {
  if (!d?.hochgeladen_am) return '';
  const t = new Date(d.hochgeladen_am);
  return Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' });
}

export type VerlaufArt = Dokumentart | 'ohne_art';

export interface VersionsEintrag<T extends VertragsDokument> {
  dokument: T;
  art: VerlaufArt;
  /** 1 für die älteste Ablage dieser Art am Vertrag */
  version: number;
}

export interface VertragsdokumenteUebersicht<T extends VertragsDokument> {
  /** Wie `fassungenStand`, mit Versionsnummer */
  massgeblich_unterschrieben: VersionsEintrag<T> | null;
  offener_entwurf: VersionsEintrag<T> | null;
  /** Je Art, älteste zuerst; „ohne_art“ ist der Altbestand, den kein Muster einordnet */
  verlauf: Record<VerlaufArt, VersionsEintrag<T>[]>;
}

/**
 * Übersicht für Claude (vertragsdokumente_anzeigen) und die App: maßgebliche Fassung, offener Entwurf und alle
 * Ablagen je Art mit Versionsnummer. Gezählt wird je Art nach Ablagezeit, ohne gelöschte.
 */
export function vertragsdokumenteUebersicht<T extends VertragsDokument>(
  dokumente: readonly T[],
  ausstehend: boolean,
): VertragsdokumenteUebersicht<T> {
  const vertrag = vertragsdokumente(dokumente) as T[];
  const verlauf: Record<VerlaufArt, VersionsEintrag<T>[]> = { entwurf: [], unterschrieben: [], anlage: [], ergaenzend: [], ohne_art: [] };
  const art = (d: T): VerlaufArt => {
    const w = wirksameArt(d);
    return w === 'erstellt' ? 'entwurf' : w === 'hochgeladen' ? 'ohne_art' : w;
  };
  for (const d of [...vertrag].reverse()) {
    const a = art(d);
    verlauf[a].push({ dokument: d, art: a, version: verlauf[a].length + 1 });
  }
  const eintrag = (d: VertragsDokument | null) => {
    if (!d) return null;
    for (const liste of Object.values(verlauf)) {
      const e = liste.find((x) => x.dokument.id === d.id);
      if (e) return e;
    }
    return null;
  };
  const stand = fassungenStand(vertrag, ausstehend);
  return { massgeblich_unterschrieben: eintrag(stand.unterschrieben), offener_entwurf: eintrag(stand.offenesPdf), verlauf };
}

// ─── Titel und Dateiname ────────────────────────────────────────────────────

export interface VertragsKennung {
  /** Nachnamen bzw. Firmen der Mieter, in Vertragsreihenfolge. */
  mieter: string[];
  /** „Mühlenweg 5“ */
  adresse: string;
  /** „EG links“ — Lage oder Bezeichnung der Einheit, sonst leer. */
  lage: string;
}

export interface KennungRoh {
  einheit: { etage?: string | null; bezeichnung?: string | null } | null;
  immobilie: { strasse?: string | null; hausnummer?: string | null } | null;
  parteien: {
    position?: number | null;
    mieter: { nachname?: string | null; firmenname?: string | null; ist_unternehmen?: boolean | null } | null;
  }[];
}

/** Kennung für den Titel aus Einheit, Objekt und Vertragsparteien — App (ladeVertragsKennung) und MCP gleich */
export function vertragsKennungAus(r: KennungRoh): VertragsKennung {
  return {
    mieter: [...r.parteien]
      .sort((a, b) => (a.position ?? 99) - (b.position ?? 99))
      .map((v) => (v.mieter?.ist_unternehmen && v.mieter.firmenname?.trim()) || v.mieter?.nachname?.trim() || '')
      .filter(Boolean),
    adresse: [r.immobilie?.strasse, r.immobilie?.hausnummer].filter(Boolean).join(' ').trim(),
    lage: (r.einheit?.etage || r.einheit?.bezeichnung || '').trim(),
  };
}

/** Zeichen, die in Dateinamen unter Windows oder macOS nicht gehen. */
function dateinamenSicher(text: string): string {
  return text.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function zeitpunktText(z: Date): string {
  const t = teile(z);
  return `${t.day}.${t.month}.${t.year} ${t.hour}.${t.minute} Uhr`;
}

export type TitelArt = 'erstellt' | Dokumentart;

const KOPF: Record<Exclude<TitelArt, 'erstellt'>, string> = {
  unterschrieben: 'Mietvertrag (unterschrieben)',
  entwurf: 'Mietvertrag (Entwurf)',
  anlage: 'Anlage zum Mietvertrag',
  ergaenzend: 'Ergänzung zum Mietvertrag',
};

/**
 * Titel eines Vertragsdokuments — er ist zugleich der Dateiname beim Herunterladen (`downloadDateiname`). Bis zum
 * 12.11.2026 hieß jede erstellte Fassung „Mietvertrag “ plus Einheitenbezeichnung (live fast immer leer) und jede
 * unterschriebene „Mietvertrag (unterschrieben)“ — mehrere Fassungen ließen sich nach dem Herunterladen nicht
 * unterscheiden (Nutzer: „Dateiname muss passen — man kann den Mietvertrag ja beliebig oft erstellen“). Deshalb mit
 * Mieter, Mietsache und Zeitpunkt auf die Minute. `erstellt` ist das PDF aus dem Generator, die übrigen Arten kommen
 * seit 30.11.2026 als hochgeladene Datei hinzu; `bezeichnung` (z. B. „Hausordnung“) steht hinter dem Kopf.
 */
export function vertragsTitel(
  k: VertragsKennung,
  a: { art: TitelArt; zeitpunkt: Date; mitAnlagen?: boolean; bezeichnung?: string | null },
): string {
  const namen = k.mieter.map((n) => n.trim()).filter(Boolean);
  const mieter = namen.length > 2 ? `${namen.slice(0, 2).join(', ')} u. a.` : namen.join(', ');
  const mietsache = [k.adresse.trim(), k.lage.trim()].filter(Boolean).join(', ');
  const kopf = a.art === 'erstellt' ? (a.mitAnlagen ? 'Mietvertrag einschließlich Anlagen' : 'Mietvertrag') : KOPF[a.art];
  const wann = `${a.art === 'erstellt' ? 'erstellt' : 'hochgeladen'} ${zeitpunktText(a.zeitpunkt)}`;
  // Dateinamen dürfen höchstens 255 Zeichen haben; gekürzt wird in der Mitte, Kopf und Zeitpunkt bleiben
  const bezeichnung = dateinamenSicher(a.bezeichnung ?? '').slice(0, 60).trim();
  const mitte = dateinamenSicher([mieter, mietsache].filter(Boolean).join(' – '));
  const gekuerzt = mitte.length > 150 ? `${mitte.slice(0, 149).trim()}…` : mitte;
  return dateinamenSicher([kopf, bezeichnung, gekuerzt, wann].filter(Boolean).join(' – '));
}
