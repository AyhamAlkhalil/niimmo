// MCP-Werkzeuge rund um Vertragsdokumente und die Mietvertragsvorlage (30.11.2026; Einordnen vorhandener Dokumente
// seit 01.12.2026).
//
// Seit dem 30.11.2026 trägt dokumente.dokumentart die fachliche Art eines Vertragsdokuments (entwurf, unterschrieben,
// anlage, ergaenzend). Den Stand liest dieselbe Fachlogik wie der Baustein Mietvertrag der App
// (_shared/vertragsdokumente.ts); abgelegt wird über dokument_upload_vorbereiten/-abschliessen (hochladen.ts), in der
// Datenbank über vertragsdokument_ablegen() bzw. vertragsvorlage_ablegen(). Welche Dokumente Claude ablegen darf,
// regeln die Rechte in ki_rechte (_shared/kiRechte.ts), zusätzlich zur Rolle.

import { noetigesKiRecht } from '../../_shared/kiRechte.ts';
import {
  EinordnenFehler,
  ordneAlsVertragsdokumentEin,
  QUELLE_SPALTEN,
  type QuellDokument,
  quellenRecht,
} from '../../_shared/vertragsdokumentEinordnen.ts';
import {
  type Dokumentart,
  DOKUMENTART_TEXT,
  DOKUMENTARTEN,
  istDokumentart,
  kurzHash,
  type VersionsEintrag,
  type VertragsDokument,
  vertragsdokumenteUebersicht,
  vertragsKennungAus,
  type VertragsKennung,
  zufallsteil,
} from '../../_shared/vertragsdokumente.ts';
import { EINHEIT_SPALTEN, type EinheitZeile, einheitText, ladeVertragsmieter } from '../daten.ts';
import { ID, objekt } from '../eingabe.ts';
import { ergebnis, Fachfehler, genauEine, type Kontext, NUR_ADMIN, pruefeKiRecht, type Werkzeug } from '../werkzeug.ts';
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
  /** Seit 01.12.2026; leer = App oder Altbestand */
  kanal?: string | null;
}

export const DOKUMENT_SPALTEN = 'id, titel, pfad, hochgeladen_am, kategorie, geloescht, dokumentart, mieter_id, einheit_id, sha256, dateityp, groesse_bytes, kanal';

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
    kanal: d.kanal === 'claude' || kanalClaude.has(d.id) ? 'claude' : 'app',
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
  'Die Vorlage ist zentral hinterlegt und abrufbar. Der Mietvertrags-Generator im Dashboard füllt diese Datei nicht aus; ' +
  'er druckt das Vertragsgerüst (vertragsgeruest_anzeigen, vertragsgeruest_bearbeiten).';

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

const dokumentAlsVertragsdokumentEinordnen: Werkzeug = {
  name: 'dokument_als_vertragsdokument_einordnen',
  titel: 'Vorhandenes Dokument als Vertragsdokument einordnen',
  beschreibung:
    'Für ein Dokument, das falsch abgelegt ist, aber zum Mietvertrag gehört — etwa ein Mietvertrag unter ' +
    '„Mieterunterlagen“ oder „Sonstiges“, ein Scan ohne Art oder ein Entwurf, der in Wahrheit die unterschriebene ' +
    'Fassung ist. Legt die Datei als Vertragsdokument mit dokumentart (entwurf, unterschrieben, anlage, ergaenzend) am ' +
    'Vertrag ab — wie ein Upload, mit Dublettenprüfung, Version und bei „unterschrieben“ dem Aufheben von „Unterschrift ' +
    'ausstehend“ — und blendet das falsch abgelegte Dokument aus. Kein neuer Upload nötig. Quelle: ein sichtbares ' +
    'Dokument am Vertrag oder am Objekt des Vertrags, nie eine unterschriebene Fassung. Ein Mietvertrags-Dokument ohne ' +
    'Art (Altscan) nur als „unterschrieben“. Achtung: Eine Quelle am Objekt (etwa eine Hausordnung für mehrere ' +
    'Verträge) ist danach am Objekt ausgeblendet — dann lieber die Datei neu als Anlage hochladen. Gefahrlos wiederholbar.',
  eingabe: objekt({
    dokument_id: ID('Das falsch abgelegte Dokument (aus dokumente_auflisten)'),
    mietvertrag_id: ID('Vertrag, zu dem es gehört — Pflicht, wenn das Dokument am Objekt hängt; sonst dessen Vertrag'),
    dokumentart: { type: 'string', enum: DOKUMENTARTEN, description: 'entwurf, unterschrieben, anlage oder ergaenzend' },
    mieter_id: ID('Optional: Vertragspartei, der das Dokument zugeordnet wird (aus vertragsdokumente_anzeigen)'),
    einheit_id: ID('Optional: Einheit des Vertrags'),
  }, ['dokument_id', 'dokumentart']),
  rollen: NUR_ADMIN,
  schreibt: true,
  idempotent: true,
  async ausfuehren(e, ctx) {
    const art = e.dokumentart as string;
    if (!istDokumentart(art)) throw new Fachfehler(`Die dokumentart „${art}“ gibt es nicht. Erlaubt sind: ${DOKUMENTARTEN.join(', ')}.`);
    // Recht der Ziel-Art plus dokumente_ablegen (die Quelle wird ausgeblendet); die Datenbank prüft beides noch einmal
    await pruefeKiRecht(ctx, noetigesKiRecht({ dokumentart: art }));
    await pruefeKiRecht(ctx, 'dokumente_ablegen');

    const quelle = genauEine<QuellDokument>(
      await ctx.db.from('dokumente').select(QUELLE_SPALTEN).eq('id', e.dokument_id).maybeSingle(),
      'Dokument',
    );
    // Auch das Recht, das das Ausblenden der Quelle braucht (Altbestand wie eine unterschriebene Fassung) — die
    // Datenbank prüft es im Trigger dokumente_ki_recht noch einmal (Review 01.12.2026)
    if (!quelle.geloescht) await pruefeKiRecht(ctx, quellenRecht(quelle));
    const vertragId = (e.mietvertrag_id as string | undefined) ?? quelle.mietvertrag_id;
    if (!vertragId) {
      throw new Fachfehler(
        'Das Dokument hängt an einem Objekt. Bitte mietvertrag_id des Vertrags angeben, zu dem es gehört (aus ' +
          'objekt_anzeigen oder suche).',
      );
    }
    const vertrag = genauEine<{ id: string; einheit_id: string | null }>(
      await ctx.db.from('mietvertrag').select('id, einheit_id').eq('id', vertragId).maybeSingle(),
      'Mietvertrag',
    );
    const einheit = vertrag.einheit_id
      ? ((await ctx.db.from('einheiten').select('immobilie_id').eq('id', vertrag.einheit_id).maybeSingle()).data as { immobilie_id: string | null } | null)
      : null;

    let r;
    try {
      r = await ordneAlsVertragsdokumentEin(ctx.db, {
        quelle,
        ziel: { id: vertrag.id, objektId: einheit?.immobilie_id ?? null },
        art,
        mieterId: (e.mieter_id as string | undefined) ?? null,
        einheitId: (e.einheit_id as string | undefined) ?? null,
        kennung: await ladeKennung(ctx, { vertragId: vertrag.id }),
        kanal: 'claude',
        zufall: zufallsteil,
      });
    } catch (fehler) {
      if (fehler instanceof EinordnenFehler) {
        if (fehler.ursache) console.error('[mcp] Einordnen:', fehler.ursache);
        throw new Fachfehler(fehler.message);
      }
      throw fehler;
    }

    if (r.bereitsEingeordnet) {
      return {
        ok: true,
        bereits_eingeordnet: true,
        quelle_id: quelle.id,
        dokument_id: r.dokumentId,
        hinweis: 'Dieses Dokument wurde schon eingeordnet und ist ausgeblendet; das Vertragsdokument ist dokument_id. Den Stand zeigt vertragsdokumente_anzeigen.',
      };
    }
    let link: string | null = null;
    if (r.pfad) {
      const { data, error } = await ctx.db.storage.from('dokumente').createSignedUrl(r.pfad, LINK_SEKUNDEN);
      if (error || !data?.signedUrl) console.error('[mcp] Link nicht erzeugt:', error?.message ?? 'ohne Antwort');
      else link = data.signedUrl;
    }
    return {
      ok: true,
      bereits_eingeordnet: false,
      quelle_id: quelle.id,
      quelle_ausgeblendet: true,
      dokument_id: r.dokumentId,
      titel: r.titel,
      dokumentart: art,
      dokumentart_text: DOKUMENTART_TEXT[art as Dokumentart],
      version: r.version,
      bereits_vorhanden: !r.neu,
      zuordnung: { mietvertrag_id: vertrag.id, mieter_id: r.mieterId, einheit_id: r.einheitId },
      sha256: kurzHash(r.sha256),
      ...(art === 'unterschrieben'
        ? {
          merker_aufgehoben: r.merkerAufgehoben,
          unterschrift: r.merkerAufgehoben
            ? 'Der Vertrag stand auf „Unterschrift ausstehend“ und gilt jetzt als unterschrieben.'
            : 'Der Vertrag galt schon als unterschrieben; diese Fassung ist als weitere unterschriebene Fassung hinterlegt.',
        }
        : {}),
      link,
      ...(link ? { link_gueltig_minuten: LINK_SEKUNDEN / 60 } : {}),
      hinweis: [
        !r.neu ? 'Genau diese Datei lag schon als dieses Vertragsdokument vor; das falsch abgelegte Dokument verweist jetzt darauf.' : null,
        'Das falsch abgelegte Dokument ist ausgeblendet.',
        r.kopieLiegtNoch ? 'Eine nicht gebrauchte Kopie der Datei ließ sich nicht entfernen (unsichtbar im Speicher).' : null,
      ].filter(Boolean).join(' '),
    };
  },
};

export const VERTRAGSDOKUMENT_WERKZEUGE: readonly Werkzeug[] = [
  vertragsdokumenteAnzeigen,
  vorlagenAuflisten,
  vorlageLink,
  dokumentAlsVertragsdokumentEinordnen,
];
