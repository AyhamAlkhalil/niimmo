// Ein vorhandenes Dokument als Vertragsdokument einordnen (01.12.2026). Eine Quelle für die App (Reiter Dokumente,
// services/vertragsdokumentAblage.ts) und den MCP-Server (dokument_als_vertragsdokument_einordnen). Ohne Importe außer
// der Fachlogik daneben, damit Vite und Deno die Datei gleich laden; `db` ist der supabase-js-Client des Aufrufers
// (in der App mit Sitzung, in der Function mit dem Token des Nutzers — RLS gilt in beiden).
//
// Anlass: Am 30.11.2026 legte Claude vier Mietverträge als „Mieterunterlagen“ ab und konnte sie danach nicht mehr
// richtig einordnen — Umsortieren in die Kategorie Mietvertrag ist gesperrt, und ihr Pfad (<ziel>/<ms>_<zufall>.pdf)
// passt nicht zum Ablageort einer Art. Deshalb kein Umsortieren, sondern dieselbe Ablage wie bei einer neuen Datei:
//   1. Datei an den Ablageort der Art kopieren (vertragsdokumentPfad, Storage-API copy — der Speicher kann nicht umbenennen)
//   2. DB-Funktion vertragsdokument_einordnen: legt über vertragsdokument_ablegen ab (Regeln, Dublette, Version, Merker,
//      Protokoll) und blendet die Quelle in derselben Transaktion aus (geloescht, eingeordnet_als)
//   3. scheitert 2, fliegt die Kopie wieder raus; ist die Datei schon vorhanden (Dublette), ebenfalls

import type { KiRecht } from './kiRechte.ts';
import {
  type Dokumentart,
  istDokumentart,
  sha256Hex,
  vertragsdokumentPfad,
  type VertragsKennung,
  vertragsTitel,
} from './vertragsdokumente.ts';

export interface QuellDokument {
  id: string;
  pfad: string | null;
  titel: string | null;
  kategorie: string | null;
  dokumentart: string | null;
  mietvertrag_id: string | null;
  immobilie_id: string | null;
  geloescht: boolean | null;
  dateityp: string | null;
  eingeordnet_als?: string | null;
}

export const QUELLE_SPALTEN = 'id, pfad, titel, kategorie, dokumentart, mietvertrag_id, immobilie_id, geloescht, dateityp, eingeordnet_als';

/**
 * Altbestand: ein Mietvertrags-Dokument ohne Art. Es gilt in fassungenStand als hinterlegter Vertrag (live fast alle
 * 638 Scans) — wer es ausblendet oder umwidmet, ändert den Stand des Vertrags (Review 01.12.2026).
 */
export function istAltbestand(q: Pick<QuellDokument, 'kategorie' | 'dokumentart'>): boolean {
  return q.kategorie === 'Mietvertrag' && !q.dokumentart;
}

export const ALTBESTAND_NUR_UNTERSCHRIEBEN =
  'Ein Mietvertrags-Dokument ohne Art (eingescannte Altfassung) gilt als hinterlegter Vertrag und lässt sich nur als ' +
  'unterschriebene Fassung einordnen. Ist es etwas anderes (Anlage, Nachtrag), in der App erst in eine andere Kategorie verschieben.';

/**
 * Recht für Claude, das das Ausblenden der Quelle braucht — wie der Trigger dokumente_ki_recht: Altbestand wie eine
 * unterschriebene Fassung, ein Vertragsdokument mit Art wie ein Entwurf, sonst allgemein. Dazu kommen immer
 * dokumente_ablegen (vertragsdokument_einordnen) und das Recht der Ziel-Art.
 */
export function quellenRecht(q: Pick<QuellDokument, 'kategorie' | 'dokumentart'>): KiRecht {
  if (istAltbestand(q)) return 'unterschriebene_vertraege_ablegen';
  if (q.dokumentart === 'unterschrieben') return 'unterschriebene_vertraege_ablegen';
  if (q.dokumentart) return 'vertragsentwuerfe_ablegen';
  return 'dokumente_ablegen';
}

/** Fehler mit einer Meldung für den Nutzer; `ursache` nur fürs Protokoll */
export class EinordnenFehler extends Error {
  ursache?: string;
  constructor(meldung: string, ursache?: string) {
    super(meldung);
    this.name = 'EinordnenFehler';
    this.ursache = ursache;
  }
}

export interface ZielVertrag {
  id: string;
  /** Objekt der Einheit des Vertrags — eine Quelle am Objekt muss dort liegen */
  objektId: string | null;
}

/**
 * Darf diese Quelle an diesem Vertrag als diese Art eingeordnet werden? Wirft mit Meldung; gibt die ID des neuen
 * Dokuments zurück, wenn die Quelle schon eingeordnet (und dabei ausgeblendet) wurde. Dieselben Regeln prüft
 * vertragsdokument_einordnen in der Datenbank noch einmal — hier nur, damit nichts umsonst kopiert wird.
 */
export function pruefeQuelle(q: QuellDokument, ziel: ZielVertrag, art: string): { bereitsEingeordnet: string } | null {
  if (!istDokumentart(art)) {
    throw new EinordnenFehler(`Die Dokumentart „${art}“ gibt es nicht. Erlaubt sind: entwurf, unterschrieben, anlage, ergaenzend.`);
  }
  if (q.geloescht) {
    if (q.eingeordnet_als) return { bereitsEingeordnet: q.eingeordnet_als };
    throw new EinordnenFehler('Das Dokument ist ausgeblendet (gelöscht) und lässt sich nicht mehr einordnen.');
  }
  if (q.dokumentart === 'unterschrieben') {
    throw new EinordnenFehler(
      'Das ist schon eine unterschriebene Fassung des Vertrags; sie bleibt, wie sie ist. Ist es die falsche Datei, bitte in ' +
        'der App ausblenden und die richtige zusätzlich hochladen.',
    );
  }
  if (!q.pfad) throw new EinordnenFehler('Zu diesem Dokument gibt es keine Datei.');
  if (istAltbestand(q) && art !== 'unterschrieben') throw new EinordnenFehler(ALTBESTAND_NUR_UNTERSCHRIEBEN);
  if (q.mietvertrag_id) {
    if (q.mietvertrag_id !== ziel.id) {
      throw new EinordnenFehler(
        'Das Dokument hängt an einem anderen Mietvertrag. Eingeordnet wird nur am eigenen Vertrag oder vom Objekt des Vertrags aus.',
      );
    }
    if (q.dokumentart === art) {
      throw new EinordnenFehler(`Das Dokument ist an diesem Vertrag schon als ${art} abgelegt.`);
    }
  } else if (!q.immobilie_id || q.immobilie_id !== ziel.objektId) {
    throw new EinordnenFehler('Das Dokument hängt an einem anderen Objekt als die Einheit dieses Vertrags.');
  }
  return null;
}

/** Endung aus dem Pfad der Quelle, sonst aus dem Dateityp — wie dateiendung() beim Hochladen */
export function endungFuer(q: Pick<QuellDokument, 'pfad' | 'dateityp'>): string {
  const name = (q.pfad ?? '').split('/').pop() ?? '';
  const punkt = name.lastIndexOf('.');
  const ausPfad = punkt > 0 ? name.slice(punkt + 1).toLowerCase() : '';
  if (/^[a-z0-9]{1,5}$/.test(ausPfad)) return ausPfad;
  const ausTyp = ((q.dateityp ?? '').split(';')[0].split('/')[1] ?? '').trim().toLowerCase().replace(/^jpeg$/, 'jpg');
  return /^[a-z0-9]{1,5}$/.test(ausTyp) ? ausTyp : 'pdf';
}

/** Der bisherige Titel als Bezeichnung hinter dem Kopf, ohne Dateiendung */
export function bezeichnungAus(titel: string | null): string | null {
  const t = (titel ?? '').trim().replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();
  return t || null;
}

export interface EinordnenAngaben {
  quelle: QuellDokument;
  ziel: ZielVertrag;
  art: Dokumentart;
  mieterId?: string | null;
  einheitId?: string | null;
  kennung: VertragsKennung;
  kanal: 'app' | 'claude';
  zufall: () => string;
  jetzt?: Date;
}

export interface EinordnenErgebnis {
  dokumentId: string;
  pfad: string | null;
  titel: string | null;
  /** false: Dieselbe Datei lag schon mit dieser Art am Vertrag — die Quelle verweist dann auf dieses Dokument */
  neu: boolean;
  /** Die Quelle war schon eingeordnet; nichts geändert */
  bereitsEingeordnet: boolean;
  version: number | null;
  merkerAufgehoben: boolean;
  mieterId: string | null;
  einheitId: string | null;
  sha256: string | null;
  /** Die nicht gebrauchte Kopie ließ sich nicht entfernen (unsichtbar im Speicher) */
  kopieLiegtNoch: boolean;
}

interface DbFehler {
  message: string;
  code?: string;
  hint?: string | null;
}

/** Regeln der Datenbank (P0001 ohne Hinweiscode) im Wortlaut, alles andere fest */
function dbMeldung(e: DbFehler, fest: string): EinordnenFehler {
  return new EinordnenFehler(e.code === 'P0001' && !e.hint ? e.message : fest, `${e.code ?? ''} ${e.message}`);
}

// deno-lint-ignore no-explicit-any
async function entferne(db: any, pfad: string): Promise<boolean> {
  try {
    const { error } = await db.storage.from('dokumente').remove([pfad]);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Ordnet die Quelle als Vertragsdokument ein. Prüft vorab (pruefeQuelle, dokument_zuordnung_pruefen), kopiert dann
 * erst die Datei, legt ab und blendet die Quelle aus. Wirft EinordnenFehler mit einer Meldung für den Nutzer.
 */
// deno-lint-ignore no-explicit-any
export async function ordneAlsVertragsdokumentEin(db: any, a: EinordnenAngaben): Promise<EinordnenErgebnis> {
  const bereits = pruefeQuelle(a.quelle, a.ziel, a.art);
  if (bereits) {
    return {
      dokumentId: bereits.bereitsEingeordnet, pfad: null, titel: null, neu: false, bereitsEingeordnet: true, version: null,
      merkerAufgehoben: false, mieterId: null, einheitId: null, sha256: null, kopieLiegtNoch: false,
    };
  }
  const jetzt = a.jetzt ?? new Date();
  const quellPfad = a.quelle.pfad as string;
  const pfad = vertragsdokumentPfad({
    art: a.art,
    vertragId: a.ziel.id,
    endung: endungFuer(a.quelle),
    jetzt,
    // Wie bei der Ablage: Nur der Entwurf trägt keinen Zufallsteil (Generator-Muster)
    zufall: a.art === 'entwurf' ? undefined : a.zufall(),
  });

  // Zuordnung und Ablageort mit derselben Regel wie beim Eintragen — vor dem Kopieren
  const { error: zuordnungFehler } = await db.rpc('dokument_zuordnung_pruefen', {
    p_kategorie: 'Mietvertrag',
    p_dokumentart: a.art,
    p_mietvertrag_id: a.ziel.id,
    p_immobilie_id: null,
    p_einheit_id: a.einheitId ?? null,
    p_mieter_id: a.mieterId ?? null,
    p_pfad: pfad,
  });
  if (zuordnungFehler) throw dbMeldung(zuordnungFehler, 'Die Zuordnung ließ sich nicht prüfen. Bitte später erneut versuchen.');

  // Inhalts-Hash aus den Bytes der Quelle: daran erkennt die Datenbank eine Dublette
  const { data: datei, error: ladeFehler } = await db.storage.from('dokumente').download(quellPfad);
  if (ladeFehler || !datei) {
    throw new EinordnenFehler('Die Datei des Dokuments ließ sich nicht laden. Bitte gleich noch einmal versuchen.', ladeFehler?.message);
  }
  const bytes = new Uint8Array(await (datei as Blob).arrayBuffer());
  if (bytes.length === 0) throw new EinordnenFehler('Die Datei des Dokuments ist leer und lässt sich nicht einordnen.');
  const sha256 = await sha256Hex(bytes);
  const dateityp = a.quelle.dateityp?.includes('/') ? a.quelle.dateityp : (datei as Blob).type || 'application/octet-stream';
  const titel = vertragsTitel(a.kennung, {
    art: a.art,
    zeitpunkt: jetzt,
    bezeichnung: a.art === 'unterschrieben' ? null : bezeichnungAus(a.quelle.titel),
  });

  const { error: kopierFehler } = await db.storage.from('dokumente').copy(quellPfad, pfad);
  if (kopierFehler) {
    throw new EinordnenFehler(
      'Die Datei ließ sich nicht an den Ablageort des Vertrags kopieren. Bitte gleich noch einmal versuchen; geändert wurde nichts.',
      kopierFehler.message,
    );
  }

  const { data, error } = await db.rpc('vertragsdokument_einordnen', {
    p_quelle_id: a.quelle.id,
    p_dokumentart: a.art,
    p_pfad: pfad,
    p_titel: titel,
    p_dateityp: dateityp,
    p_groesse_bytes: bytes.length,
    p_sha256: sha256,
    p_mietvertrag_id: a.ziel.id,
    p_einheit_id: a.einheitId ?? null,
    p_mieter_id: a.mieterId ?? null,
    p_kanal: a.kanal,
  });
  if (error) {
    // Kam nur die Antwort nicht an, steht das neue Dokument schon — dann bleibt die Kopie. Lässt sich das nicht prüfen,
    // bleibt sie auch: Lieber eine unsichtbare Kopie als ein Vertragsdokument ohne Datei (Review 01.12.2026)
    const { data: steht, error: pruefFehler } = await db.from('dokumente').select('id').eq('pfad', pfad).maybeSingle();
    if (pruefFehler) {
      throw new EinordnenFehler(
        'Ob das Einordnen geklappt hat, ist unklar — die Datenbank antwortete nicht. Bitte die Vertragsdokumente neu laden ' +
          'und nachsehen, bevor du es noch einmal versuchst.',
        `${error.message} / ${pruefFehler.message}`,
      );
    }
    if (steht?.id) {
      return {
        dokumentId: steht.id, pfad, titel, neu: true, bereitsEingeordnet: false, version: null, merkerAufgehoben: false,
        mieterId: a.mieterId ?? null, einheitId: a.einheitId ?? null, sha256, kopieLiegtNoch: false,
      };
    }
    const weg = await entferne(db, pfad);
    const fehler = dbMeldung(error, 'Das Dokument ließ sich nicht einordnen.');
    throw new EinordnenFehler(
      `${fehler.message}${weg ? ' Es wurde nichts geändert.' : ' Die eben angelegte Kopie der Datei ließ sich nicht entfernen.'}`,
      fehler.ursache,
    );
  }

  const r = (data ?? {}) as {
    dokument_id?: string; pfad?: string | null; titel?: string | null; neu?: boolean; bereits_eingeordnet?: boolean;
    version?: number | null; merker_aufgehoben?: boolean; mieter_id?: string | null; einheit_id?: string | null;
  };
  if (!r.dokument_id) {
    await entferne(db, pfad);
    throw new EinordnenFehler('Die Datenbank hat das Einordnen nicht bestätigt. Bitte neu laden und nachsehen.');
  }
  // Dublette oder (gleichzeitig) schon eingeordnet: Die Kopie wird nicht gebraucht
  let kopieLiegtNoch = false;
  if (r.pfad !== pfad) kopieLiegtNoch = !(await entferne(db, pfad));
  return {
    dokumentId: r.dokument_id,
    pfad: r.pfad ?? null,
    titel: r.titel ?? null,
    neu: r.neu !== false,
    bereitsEingeordnet: Boolean(r.bereits_eingeordnet),
    version: r.version ?? null,
    merkerAufgehoben: Boolean(r.merker_aufgehoben),
    mieterId: r.mieter_id ?? null,
    einheitId: r.einheit_id ?? null,
    sha256,
    kopieLiegtNoch,
  };
}
