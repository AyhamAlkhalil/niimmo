// Schreibvorlagen laden und prüfen (19.12.2026 aus werkzeuge/schreibvorlagen.ts herausgezogen): Alle Werkzeuge, die ein
// Schreiben oder eine Mail erzeugen, holen den Wortlaut hier — die aktive Fassung, in Vorschauen auch einen Entwurf.

import { KATALOGE } from '../_shared/vorlagenKataloge.ts';
import { pruefeVorlage, SCHREIBARTEN, type Schreibart, type Schreibvorlage, VorlagenFehler, type VorlagenKatalog } from '../_shared/schreibvorlage.ts';
import type { Schema } from './eingabe.ts';
import { ergebnis, Fachfehler, type Kontext } from './werkzeug.ts';

export const TABELLE = 'schreibvorlagen';
export const SPALTEN = 'id, schluessel, art, version, status, name, notiz, basis_version, kanal, created_at, updated_at, aktiviert_am';

export interface VorlagenFassung {
  id: string;
  schluessel: string;
  art: Schreibart;
  version: number;
  status: 'entwurf' | 'aktiv' | 'abgeloest';
  name: string | null;
  notiz: string | null;
  basis_version: number | null;
  kanal: string;
  created_at: string;
  updated_at: string;
  aktiviert_am: string | null;
  inhalt?: unknown;
}

export const VERSION = (description: string): Schema => ({ type: 'integer', minimum: 1, maximum: 100_000, description });
/** Fehler der Vorlage (Prüfung, Ändern, Rendern) gehen im Wortlaut an Claude — sie nennen Stelle und Grund */
export function fachlich<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof VorlagenFehler) throw new Fachfehler(e.message);
    throw e;
  }
}

export function katalogDer(f: Pick<VorlagenFassung, 'art'>): VorlagenKatalog {
  const k = (SCHREIBARTEN as readonly string[]).includes(f.art) ? KATALOGE[f.art] : undefined;
  if (!k) throw new Fachfehler(`Die Art „${f.art}“ kennt dieser Server nicht.`);
  return k;
}

export async function ladeFassung(
  ctx: Kontext,
  schluessel: string,
  wahl: { version: number } | { status: 'aktiv' | 'entwurf' },
  mitInhalt: boolean,
): Promise<VorlagenFassung | null> {
  let q = ctx.db.from(TABELLE).select(mitInhalt ? `${SPALTEN}, inhalt` : SPALTEN).eq('schluessel', schluessel);
  q = 'version' in wahl ? q.eq('version', wahl.version) : q.eq('status', wahl.status);
  return ergebnis<VorlagenFassung | null>(await q.maybeSingle(), 'Lesen: Schreibvorlage');
}

/** Bestimmte Version, sonst der Entwurf (wenn gewünscht und vorhanden), sonst die aktive Fassung */
export async function waehleFassung(ctx: Kontext, schluessel: string, version: unknown, entwurfZuerst: boolean): Promise<VorlagenFassung> {
  if (typeof version === 'number') {
    const f = await ladeFassung(ctx, schluessel, { version }, true);
    if (!f) throw new Fachfehler(`Version ${version} der Vorlage „${schluessel}“ gibt es nicht. Die Versionen nennt schreibvorlagen_auflisten mit schluessel.`);
    return f;
  }
  const entwurf = entwurfZuerst ? await ladeFassung(ctx, schluessel, { status: 'entwurf' }, true) : null;
  const f = entwurf ?? (await ladeFassung(ctx, schluessel, { status: 'aktiv' }, true));
  if (f) return f;
  const alle = ergebnis<Array<{ version: number; status: string }> | null>(
    await ctx.db.from(TABELLE).select('version, status').eq('schluessel', schluessel).limit(2),
    'Lesen: Schreibvorlagen',
  ) ?? [];
  const nurEntwurf = alle.length === 1 && alle[0].status === 'entwurf' ? alle[0] : null;
  if (nurEntwurf) {
    throw new Fachfehler(
      `Die Vorlage „${schluessel}“ ist noch nicht aktiviert — es gibt nur den Entwurf (Version ${nurEntwurf.version}). Ansehen mit version ${nurEntwurf.version}, ` +
        'nach Zustimmung des Nutzers schreibvorlage_aktivieren.',
    );
  }
  throw new Fachfehler(
    alle.length > 0
      ? `Die Vorlage „${schluessel}“ hat keine aktive Fassung (stillgelegt). Eine ältere Version mit version wählen oder einen Entwurf daraus anlegen.`
      : `Eine Vorlage „${schluessel}“ gibt es nicht. Die Vorlagen nennt schreibvorlagen_auflisten.`,
  );
}

/** Eine gespeicherte Vorlage, geprüft; bei Fehlern mit Liste statt Absturz */
export function geprueft(f: VorlagenFassung): Schreibvorlage {
  const p = pruefeVorlage(f.inhalt, katalogDer(f));
  if (p.fehler.length > 0) {
    throw new Fachfehler(
      `Version ${f.version} der Vorlage „${f.schluessel}“ besteht die Prüfung nicht: ${p.fehler.slice(0, 10).join(' ')}${p.fehler.length > 10 ? ` (und ${p.fehler.length - 10} weitere)` : ''}`,
    );
  }
  return f.inhalt as Schreibvorlage;
}

/**
 * Die Vorlage, nach der ein Schreiben entsteht: die aktive Fassung, für eine Vorschau auch eine bestimmte Version (etwa
 * der Entwurf, um ihn mit echten Daten zu sehen). Ohne aktive Fassung entsteht kein Schreiben — es gibt keinen Rückfall
 * auf einen Text im Code (wie beim Vertragsgerüst).
 */
export async function vorlageFuerSchreiben(
  ctx: Kontext,
  schluessel: string,
  version?: unknown,
): Promise<{ fassung: VorlagenFassung; vorlage: Schreibvorlage }> {
  const fassung = await waehleFassung(ctx, schluessel, version, false);
  return { fassung, vorlage: geprueft(fassung) };
}

/** Eingabe der Vorschauen: ein Entwurf lässt sich mit echten Daten ansehen, erstellt wird nur nach der aktiven Fassung */
export const VORLAGE_VERSION: Schema = VERSION('Bestimmte Version der Schreibvorlage, etwa der Entwurf (schreibvorlagen_auflisten); ohne Angabe die aktive');

/**
 * Pflichtangabe der Ablagewerkzeuge (19.12.2026): Abgelegt wird nach der aktiven Fassung — wurde seit der Vorschau eine
 * andere aktiviert, hat der Nutzer diesen Wortlaut nicht gesehen. Beim Versand übernimmt das der Freigabe-Code.
 */
export const FREIGEGEBENE_VERSION: Schema = VERSION('Version der Schreibvorlage aus der gezeigten Vorschau (vorlage.version); weicht die aktive ab, wird nichts abgelegt');

export function pruefeFreigegebeneVersion(freigegeben: unknown, aktiv: number): void {
  if (freigegeben === aktiv) return;
  throw new Fachfehler(
    `Aktiv ist Version ${aktiv} der Schreibvorlage, freigegeben wurde Version ${String(freigegeben ?? 'ohne Angabe')}. Es wurde nichts abgelegt — ` +
      'bitte die Vorschau erneut zeigen (ohne vorlage_version, also nach der aktiven Fassung) und deren Version übergeben.',
  );
}

export interface GewaehlteVorlage {
  vorlage: Schreibvorlage;
  aktiv: boolean;
  /** Für den Freigabe-Code: Eine andere Fassung oder ein geänderter Stand macht ihn ungültig */
  kennung: { schluessel: string; version: number; stand: string };
  /** Für die Antwort des Werkzeugs */
  angaben: { vorlage: { schluessel: string; version: number; status: string }; hinweis_vorlage?: string };
}

export async function ladeSchreibvorlage(ctx: Kontext, schluessel: string, version?: unknown): Promise<GewaehlteVorlage> {
  const { fassung, vorlage } = await vorlageFuerSchreiben(ctx, schluessel, version);
  const aktiv = fassung.status === 'aktiv';
  return {
    vorlage,
    aktiv,
    kennung: { schluessel: fassung.schluessel, version: fassung.version, stand: fassung.updated_at },
    angaben: {
      vorlage: { schluessel: fassung.schluessel, version: fassung.version, status: fassung.status },
      ...(aktiv ? {} : { hinweis_vorlage: `Version ${fassung.version} der Vorlage ist nicht aktiv; erstellt und versendet wird nur nach der aktiven Fassung.` }),
    },
  };
}
