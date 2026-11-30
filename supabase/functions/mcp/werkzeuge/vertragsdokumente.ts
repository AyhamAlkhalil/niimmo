// MCP-Werkzeuge rund um Vertragsdokumente und die Mietvertragsvorlage (30.11.2026).
//
// Seit dem 30.11.2026 trägt dokumente.dokumentart die fachliche Art eines Vertragsdokuments (entwurf, unterschrieben,
// anlage, ergaenzend). Den Stand liest dieselbe Fachlogik wie der Baustein Mietvertrag der App
// (_shared/vertragsdokumente.ts); abgelegt wird über dokument_upload_vorbereiten/-abschliessen (hochladen.ts), in der
// Datenbank über vertragsdokument_ablegen() bzw. vertragsvorlage_ablegen(). Welche Dokumente Claude ablegen darf,
// regeln die Rechte in ki_rechte (_shared/kiRechte.ts), zusätzlich zur Rolle.

import {
  DOKUMENTART_TEXT,
  istDokumentart,
  kurzHash,
  type VersionsEintrag,
  type VertragsDokument,
  vertragsdokumenteUebersicht,
  vertragsKennungAus,
  type VertragsKennung,
} from '../../_shared/vertragsdokumente.ts';
import { EINHEIT_SPALTEN, type EinheitZeile, einheitText, ladeVertragsmieter } from '../daten.ts';
import { ID, objekt } from '../eingabe.ts';
import { ergebnis, Fachfehler, genauEine, type Kontext, NUR_ADMIN, type Werkzeug } from '../werkzeug.ts';
import { LINK_SEKUNDEN } from './verwaltung.ts';

// ---------- Kennung für Titel ----------

interface ParteiZeile {
  position: number | null;
  mieter: { nachname: string | null; firmenname: string | null; ist_unternehmen: boolean | null } | null;
}

/** Mieter, Anschrift und Lage für den Titel (wie ladeVertragsKennung der App); fehlt etwas, wird der Titel kürzer */
export async function ladeKennung(ctx: Kontext, a: { vertragId?: string | null; einheitId?: string | null; objektId?: string | null }): Promise<VertragsKennung> {
  let einheitId = a.einheitId ?? null;
  let parteien: ParteiZeile[] = [];
  if (a.vertragId) {
    const [vertrag, verknuepfung] = await Promise.all([
      ctx.db.from('mietvertrag').select('einheit_id').eq('id', a.vertragId).maybeSingle(),
      ctx.db.from('mietvertrag_mieter')
        .select('position, mieter:mieter!mietvertrag_mieter_mieter_id_fkey(nachname, firmenname, ist_unternehmen)')
        .eq('mietvertrag_id', a.vertragId),
    ]);
    einheitId = einheitId ?? (vertrag.data as { einheit_id: string | null } | null)?.einheit_id ?? null;
    parteien = (verknuepfung.data ?? []) as ParteiZeile[];
  }
  const einheit = einheitId
    ? ((await ctx.db.from('einheiten').select('etage, bezeichnung, immobilie_id').eq('id', einheitId).maybeSingle()).data as
      { etage: string | null; bezeichnung: string | null; immobilie_id: string | null } | null)
    : null;
  const objektId = a.objektId ?? einheit?.immobilie_id ?? null;
  const immobilie = objektId
    ? ((await ctx.db.from('immobilien').select('strasse, hausnummer').eq('id', objektId).maybeSingle()).data as
      { strasse: string | null; hausnummer: string | null } | null)
    : null;
  return vertragsKennungAus({ einheit, immobilie, parteien });
}

// ---------- Darstellung ----------

export interface DokumentZeile extends VertragsDokument {
  mieter_id: string | null;
  einheit_id: string | null;
  sha256: string | null;
  dateityp: string | null;
  groesse_bytes: number | null;
}

export const DOKUMENT_SPALTEN = 'id, titel, pfad, hochgeladen_am, kategorie, geloescht, dokumentart, mieter_id, einheit_id, sha256, dateityp, groesse_bytes';

/** Ein Eintrag des Verlaufs für Claude: ohne Pfad, Hash gekürzt, Zuordnung mit Namen */
export function verlaufEintrag(
  e: VersionsEintrag<DokumentZeile>,
  kanalClaude: ReadonlySet<string>,
  mieterNamen: ReadonlyMap<string, string>,
  einheitNamen: ReadonlyMap<string, string>,
) {
  const d = e.dokument;
  return {
    dokument_id: d.id,
    titel: d.titel,
    art: e.art,
    art_text: istDokumentart(e.art) ? DOKUMENTART_TEXT[e.art] : 'Ohne Art (Altbestand, gilt wie bisher am Dateinamen)',
    version: e.version,
    abgelegt_am: d.hochgeladen_am,
    kanal: kanalClaude.has(d.id) ? 'claude' : 'app',
    mieter: d.mieter_id ? { id: d.mieter_id, name: mieterNamen.get(d.mieter_id) ?? null } : null,
    einheit: d.einheit_id ? { id: d.einheit_id, text: einheitNamen.get(d.einheit_id) ?? null } : null,
    sha256: kurzHash(d.sha256),
    dateityp: d.dateityp,
  };
}

// ---------- Werkzeuge ----------

const vertragsdokumenteAnzeigen: Werkzeug = {
  name: 'vertragsdokumente_anzeigen',
  titel: 'Vertragsdokumente anzeigen',
  beschreibung:
    'Stand des Mietvertrags als Schriftstück: maßgebliche unterschriebene Fassung, offener Entwurf, Verlauf je Art mit ' +
    'Versionsnummer, Datum, Kanal (App oder Claude), Zuordnung und gekürztem Inhalts-Hash, dazu Anlagen und ergänzende ' +
    'Dokumente. Vor jedem Ablegen eines Vertragsdokuments aufrufen.',
  eingabe: objekt({ mietvertrag_id: ID('ID des Mietvertrags') }, ['mietvertrag_id']),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    const vertrag = genauEine<{ id: string; einheit_id: string | null; unterschrift_ausstehend: boolean | null; status: string | null }>(
      await ctx.db.from('mietvertrag').select('id, einheit_id, unterschrift_ausstehend, status').eq('id', e.mietvertrag_id).maybeSingle(),
      'Mietvertrag',
    );
    const dokumente = ergebnis<DokumentZeile[]>(
      await ctx.db.from('dokumente').select(DOKUMENT_SPALTEN)
        .eq('mietvertrag_id', vertrag.id).eq('kategorie', 'Mietvertrag').eq('geloescht', false)
        .order('hochgeladen_am', { ascending: false })
        // Live höchstens ein gutes Dutzend je Vertrag; die Grenze nur gegen stille Kürzung bei 1000
        .range(0, 499),
      'Lesen: Vertragsdokumente',
    ) ?? [];
    const ids = dokumente.map((d) => d.id);
    const ausClaude = ids.length === 0 ? [] : ergebnis<{ dokument_id: string }[]>(
      await ctx.db.from('mcp_dokument_uploads').select('dokument_id').in('dokument_id', ids),
      'Lesen: Uploads über Claude',
    ) ?? [];
    const einheitIds = [...new Set([vertrag.einheit_id, ...dokumente.map((d) => d.einheit_id)].filter((x): x is string => !!x))];
    const einheiten = einheitIds.length === 0 ? [] : ergebnis<EinheitZeile[]>(
      await ctx.db.from('einheiten').select(EINHEIT_SPALTEN).in('id', einheitIds),
      'Lesen: Einheiten',
    ) ?? [];
    const parteien = (await ladeVertragsmieter(ctx, [vertrag.id])).get(vertrag.id) ?? [];

    const ausstehend = Boolean(vertrag.unterschrift_ausstehend);
    const ue = vertragsdokumenteUebersicht(dokumente, ausstehend);
    const kanal = new Set(ausClaude.map((z) => z.dokument_id));
    const mieterNamen = new Map(parteien.map((m) => [m.id, m.name]));
    const einheitNamen = new Map(einheiten.map((x) => [x.id, einheitText(x)]));
    const zeile = (x: VersionsEintrag<DokumentZeile>) => verlaufEintrag(x, kanal, mieterNamen, einheitNamen);

    return {
      mietvertrag_id: vertrag.id,
      unterschrift_ausstehend: ausstehend,
      vertragsparteien: parteien,
      einheit: vertrag.einheit_id ? { id: vertrag.einheit_id, text: einheitNamen.get(vertrag.einheit_id) ?? null } : null,
      massgeblich_unterschrieben: ue.massgeblich_unterschrieben ? zeile(ue.massgeblich_unterschrieben) : null,
      offener_entwurf: ue.offener_entwurf ? zeile(ue.offener_entwurf) : null,
      verlauf: {
        unterschrieben: ue.verlauf.unterschrieben.map(zeile),
        entwurf: ue.verlauf.entwurf.map(zeile),
        ohne_art: ue.verlauf.ohne_art.map(zeile),
      },
      anlagen: ue.verlauf.anlage.map(zeile),
      ergaenzend: ue.verlauf.ergaenzend.map(zeile),
      hinweis: ausstehend
        ? 'Die unterschriebene Fassung steht noch aus. Sie mit dokumentart „unterschrieben“ ablegen — dann gilt der Vertrag als unterschrieben.'
        : ue.massgeblich_unterschrieben?.art === 'ohne_art'
          ? 'Als hinterlegter Vertrag gilt eine eingescannte Altdatei ohne Art (wie in der App).'
          : null,
    };
  },
};

interface VorlageZeile {
  id: string;
  titel: string;
  version: number;
  pfad: string;
  dateityp: string;
  groesse_bytes: number;
  sha256: string;
  aktiv: boolean;
  beschreibung: string | null;
  created_at: string;
}

const VORLAGE_SPALTEN = 'id, titel, version, pfad, dateityp, groesse_bytes, sha256, aktiv, beschreibung, created_at';

export const VORLAGE_HINWEIS =
  'Die Vorlage ist zentral hinterlegt und abrufbar. Der Mietvertrags-Generator im Dashboard setzt den Vertrag weiter aus ' +
  'seinen eigenen Klauseln zusammen und füllt diese Datei nicht aus.';

const vorlagenAuflisten: Werkzeug = {
  name: 'vorlagen_auflisten',
  titel: 'Mietvertragsvorlagen auflisten',
  beschreibung:
    'Alle Versionen der zentral hinterlegten Mietvertragsvorlage (DOCX/PDF), neueste zuerst, mit der aktiven Version. ' +
    'Die Datei öffnet vorlage_link; eine neue Version legt dokument_upload_vorbereiten mit ziel „vorlage“ ab.',
  eingabe: objekt({}),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(_e, ctx) {
    const zeilen = ergebnis<VorlageZeile[]>(
      await ctx.db.from('vertragsvorlagen').select(VORLAGE_SPALTEN).order('version', { ascending: false }).range(0, 199),
      'Lesen: Vorlagen',
    ) ?? [];
    return {
      vorlagen: zeilen.map(({ pfad: _pfad, sha256, ...rest }) => ({ ...rest, sha256: kurzHash(sha256) })),
      aktive_version: zeilen.find((z) => z.aktiv)?.version ?? null,
      hinweis: VORLAGE_HINWEIS,
    };
  },
};

const vorlageLink: Werkzeug = {
  name: 'vorlage_link',
  titel: 'Mietvertragsvorlage öffnen (Link)',
  beschreibung: `Download-Link zur aktiven Mietvertragsvorlage oder zu einer bestimmten Version, gültig ${LINK_SEKUNDEN / 60} Minuten.`,
  eingabe: objekt({ vorlage_id: ID('Bestimmte Version (aus vorlagen_auflisten); ohne Angabe die aktive') }),
  rollen: NUR_ADMIN,
  schreibt: false,
  async ausfuehren(e, ctx) {
    let q = ctx.db.from('vertragsvorlagen').select(VORLAGE_SPALTEN);
    q = e.vorlage_id ? q.eq('id', e.vorlage_id) : q.eq('aktiv', true);
    const vorlage = ergebnis<VorlageZeile | null>(await q.maybeSingle(), 'Lesen: Vorlage');
    if (!vorlage) {
      throw new Fachfehler(
        e.vorlage_id
          ? 'Diese Vorlage gibt es nicht. Bitte eine vorlage_id aus vorlagen_auflisten verwenden.'
          : 'Es ist noch keine Mietvertragsvorlage hinterlegt. Eine Datei legt dokument_upload_vorbereiten mit ziel „vorlage“ ab.',
      );
    }
    const { data, error } = await ctx.db.storage.from('dokumente').createSignedUrl(vorlage.pfad, LINK_SEKUNDEN);
    if (error || !data?.signedUrl) {
      console.error('[mcp] Vorlagen-Link nicht erzeugt:', error?.message ?? 'ohne Antwort');
      throw new Fachfehler('Für diese Vorlage ließ sich kein Link erzeugen. Bitte später erneut versuchen.');
    }
    return {
      titel: vorlage.titel,
      version: vorlage.version,
      aktiv: vorlage.aktiv,
      dateityp: vorlage.dateityp,
      link: data.signedUrl,
      gueltig_minuten: LINK_SEKUNDEN / 60,
      hinweis: VORLAGE_HINWEIS,
    };
  },
};

export const VERTRAGSDOKUMENT_WERKZEUGE: readonly Werkzeug[] = [vertragsdokumenteAnzeigen, vorlagenAuflisten, vorlageLink];
