// Betriebskosten pflegen über Claude (04.12.2026, Kundenwunsch „Claude soll alles können, was im Portal möglich ist“).
//
// Jedes Werkzeug bildet einen Schreibweg der Betriebskostenabrechnung nach; die Stelle steht am Werkzeug. Gerechnet wird
// nur mit _shared (Abrechnung, Aufteilung, Frist), die Prüfungen der Datenbank (RPC kostenpositionen_zahlung_speichern,
// CHECK- und UNIQUE-Regeln, RLS) greifen wie in der App, weil Claude mit dem Token des Nutzers schreibt.
// Bewusst nicht hier: das Schreiben an den Mieter (PDF) und sein Versand — sie entstehen in der App.
// Rechte: Admin wie in der App. Ein eigenes Claude-Recht (ki_rechte) gibt es nur für Dokumente und Vorlagen; die
// übrigen Fachwerkzeuge (Forderungen, Zahlungen, Verträge) prüfen es ebenfalls nicht — der Kunde will „alles über
// Claude“ (04.12.2026). Jeder Schreibvorgang steht als mcp_<werkzeug> in activity_logs.

import { DATUM_FELD, ID, MONAT_FELD, objekt, TEXT, type Schema } from '../eingabe.ts';
import { alleZeilen, cent, ergebnis, Fachfehler, genauEine, type Kontext, loescheZeile, NUR_ADMIN, schreibfehler, type Werkzeug } from '../werkzeug.ts';
import { berechneNebenkostenabrechnung, kategorieDerKostenart, mieterNamenText } from '../../_shared/nebenkostenAbrechnung.ts';
import { parseDatum, positionenImZeitraum, tagText } from '../../_shared/nebenkostenBerechnung.ts';
import {
  ALLE_KATEGORIEN,
  BERECHENBARE_SCHLUESSEL,
  findeKategorieNachId,
  findeKategorieNachName,
  type NebenkostenKategorie,
} from '../../_shared/nebenkostenKategorien.ts';
import { istZuordenbareZahlung } from '../../_shared/nebenkostenGutschrift.ts';
import {
  baueAufteilungsReihen,
  betragAusProzent,
  pruefeAufteilung,
  summePositionen,
  teileKategorie,
  type AufteilungsPosition,
} from '../../_shared/nebenkostenAufteilung.ts';
import { fristEndeText, mitteilungsstand, planeBkaForderungen, uebersprungGrundText, type BkaKandidat } from '../../_shared/nebenkostenFrist.ts';
import { verbrauchsZahl } from '../../_shared/nebenkostenVerbrauch.ts';
import { eingabeFuerJahr, IMMOBILIE, JAHR, ladeObjektDaten, type ArtZeile, type PositionZeile } from './nebenkosten.ts';

const KOSTENART = (description: string): Schema => ({ type: 'string', minLength: 2, maxLength: 100, description });
const KOSTENART_TEXT =
  'Kostenart als ID oder Name, z. B. „wasserversorgung“, „Grundsteuer“, „reparaturen“ (siehe nebenkostenarten_auflisten)';
const POSITIV = (description: string): Schema => ({ type: 'number', minimum: 0.01, maximum: 1_000_000, description });

/** BetrKV-Kostenart (oder nicht umlagefähige Art) aus ID oder Namen; unbekannte nennt die erlaubten */
export function kategorieAusEingabe(text: string): NebenkostenKategorie {
  const k = findeKategorieNachId(text.trim()) ?? findeKategorieNachName(text);
  if (!k) throw new Fachfehler(`Unbekannte Kostenart „${text}“. Erlaubt: ${ALLE_KATEGORIEN.map((x) => x.id).join(', ')}.`);
  return k;
}

/** Kategorie-ID für den Vergleich mit kategorieDerKostenart: BetrKV-ID, sonst die Eingabe (z. B. „custom_<id>“) */
function kategorieIdAusEingabe(text: string): string {
  return (findeKategorieNachId(text.trim()) ?? findeKategorieNachName(text))?.id ?? text.trim();
}

async function artenDesObjekts(ctx: Kontext, immobilieId: string): Promise<ArtZeile[]> {
  return alleZeilen<ArtZeile>(
    (von, bis) =>
      ctx.db.from('nebenkostenarten').select('id, name, verteilerschluessel_art, ist_umlagefaehig').eq('immobilie_id', immobilieId).order('id').range(von, bis),
    'Nebenkostenarten',
  );
}

/**
 * Nebenkostenart des Objekts zur Kostenart finden oder anlegen — wie findeOderErstelleNebenkostenart
 * (hooks/useNebenkostenDaten.ts): Vergleich über die zentrale Namenszuordnung, neue Art mit dem Schlüssel der
 * Kundenvorgabe; ein paralleles Anlegen (UNIQUE immobilie_id, lower(name)) wird nachgeladen.
 */
export async function findeOderErstelleArt(
  ctx: Kontext,
  immobilieId: string,
  kategorie: NebenkostenKategorie,
  vorhandene?: readonly ArtZeile[],
): Promise<{ id: string; neu: boolean }> {
  const arten = vorhandene ?? (await artenDesObjekts(ctx, immobilieId));
  const treffer = arten.find((a) => findeKategorieNachName(a.name)?.id === kategorie.id);
  if (treffer) return { id: treffer.id, neu: false };
  const { data, error } = await ctx.db
    .from('nebenkostenarten')
    .insert({ immobilie_id: immobilieId, name: kategorie.name, ist_umlagefaehig: kategorie.umlagefaehig, verteilerschluessel_art: kategorie.schluessel })
    .select('id')
    .single();
  if (error) {
    if (error.code === '23505') {
      const nachgeladen = ergebnis<{ id: string } | null>(
        await ctx.db.from('nebenkostenarten').select('id').eq('immobilie_id', immobilieId).eq('name', kategorie.name).maybeSingle(),
        'Lesen: Nebenkostenart',
      );
      if (nachgeladen) return { id: nachgeladen.id, neu: false };
    }
    throw schreibfehler(error, `Nebenkostenart ${kategorie.name} anlegen`);
  }
  return { id: (data as { id: string }).id, neu: true };
}

function pruefeZeitraum(von: string, bis: string) {
  if (bis < von) throw new Fachfehler(`Der Zeitraum endet (${bis}) vor seinem Beginn (${von}).`);
}

interface ZahlungFuerKosten {
  id: string;
  betrag: number | string;
  immobilie_id: string | null;
  kategorie: string | null;
}

async function ladeZahlung(ctx: Kontext, zahlungId: string): Promise<ZahlungFuerKosten> {
  return genauEine<ZahlungFuerKosten>(
    await ctx.db.from('zahlungen').select('id, betrag, immobilie_id, kategorie').eq('id', zahlungId).maybeSingle(),
    'Zahlung',
  );
}

interface VorhandenePosition {
  id: string;
  nebenkostenart_id: string | null;
  gesamtbetrag: number | string;
  zeitraum_von: string;
  zeitraum_bis: string;
}

/** Positionen einer Zahlung, ohne Zahlung die manuellen Positionen des Objekts */
async function vorhandenePositionen(ctx: Kontext, immobilieId: string, zahlungId: string | null): Promise<VorhandenePosition[]> {
  return alleZeilen<VorhandenePosition>(
    (von, bis) => {
      const q = ctx.db.from('kostenpositionen').select('id, nebenkostenart_id, gesamtbetrag, zeitraum_von, zeitraum_bis');
      return (zahlungId ? q.eq('zahlung_id', zahlungId) : q.eq('immobilie_id', immobilieId).is('zahlung_id', null)).order('id').range(von, bis);
    },
    zahlungId ? 'Kostenpositionen der Zahlung' : 'Manuelle Kostenpositionen',
  );
}

/** Schon auf Kostenpositionen verteilter Betrag einer Zahlung, ohne Vorzeichen (wie die Zeilen im Dialog) */
function verteiltOhneVorzeichen(positionen: readonly VorhandenePosition[], ausser?: string): number {
  return cent(positionen.filter((z) => z.id !== ausser).reduce((s, z) => s + Math.abs(Number(z.gesamtbetrag) || 0), 0));
}

/** Wie isOverBudget im Dialog „Zahlung aufteilen“: mehr als die Zahlung darf nicht verteilt werden (1 Cent Toleranz) */
function pruefeRahmen(zahlungBetrag: number, schonVerteilt: number, neu: number) {
  const rahmen = Math.abs(zahlungBetrag);
  if (schonVerteilt + neu > rahmen + 0.01) {
    throw new Fachfehler(
      `Die Zahlung über ${cent(rahmen)} € ist schon mit ${cent(schonVerteilt)} € verteilt; ` +
        `höchstens ${cent(Math.max(0, rahmen - schonVerteilt))} € können noch zugeordnet werden (angefragt ${cent(neu)} €).`,
    );
  }
}

interface ZeileFuerRpc {
  id: string;
  nebenkostenart_id: string;
  gesamtbetrag: number;
  zeitraum_von: string;
  zeitraum_bis: string;
  bezeichnung: string;
  ist_umlagefaehig: boolean;
  quelle: string;
}

/** Schreibt über die RPC des Dialogs (eine Transaktion, Prüfung von Objekt, Zahlung, Betrag, Zeitraum und Kostenart) */
async function speichereUeberRpc(ctx: Kontext, immobilieId: string, zahlungId: string | null, positionen: ZeileFuerRpc[], was: string) {
  const { data, error } = await ctx.db.rpc('kostenpositionen_zahlung_speichern', {
    p_immobilie_id: immobilieId,
    p_zahlung_id: zahlungId,
    p_loeschen: [],
    p_positionen: positionen,
  });
  if (error) throw schreibfehler(error, was);
  if (Number(data) !== positionen.length) throw new Fachfehler(`${was}: Nur ${Number(data) || 0} von ${positionen.length} Positionen gespeichert.`);
}

// ---------- Kostenpositionen ----------

const kostenpositionAnlegen: Werkzeug = {
  name: 'kostenposition_anlegen',
  titel: 'Kostenposition anlegen (Ausgabe zuordnen)',
  beschreibung:
    'Ordnet eine Ausgabe des Objekts einer oder mehreren Kostenarten zu (Schritt 1 der Betriebskostenabrechnung, auch ' +
    'aufgeteilt auf mehrere Kostenarten oder Zeiträume) oder legt ohne zahlung_id eine Kostenposition von Hand an. ' +
    'Beträge ohne Vorzeichen: Bei einer Gutschrift des Versorgers (Zahlungseingang) speichert der Server sie negativ. ' +
    'Mehr als der Zahlungsbetrag lässt sich nicht verteilen. Fehlt am Objekt die Nebenkostenart, wird sie mit dem ' +
    'Verteilerschlüssel der Kundenvorgabe angelegt. Besteht eine gleiche Position schon (etwa nach einem wiederholten ' +
    'Aufruf), legt das Werkzeug nichts an und nennt sie. Offene Ausgaben: nebenkosten_ausgaben_offen.',
  eingabe: objekt(
    {
      immobilie_id: IMMOBILIE,
      zahlung_id: ID('Bankbuchung, die zugeordnet wird (aus nebenkosten_ausgaben_offen); ohne Angabe eine manuelle Position'),
      positionen: {
        type: 'array',
        minItems: 1,
        maxItems: 20,
        description: 'Eine Zeile je Kostenart bzw. Zeitraum',
        items: objekt(
          {
            kostenart: KOSTENART(KOSTENART_TEXT),
            betrag: POSITIV('Betrag in Euro, ohne Vorzeichen'),
            zeitraum_von: DATUM_FELD('Beginn des Leistungszeitraums (z. B. 2025-01-01)'),
            zeitraum_bis: DATUM_FELD('Ende des Leistungszeitraums (z. B. 2025-12-31)'),
            bezeichnung: TEXT('Bezeichnung, z. B. „Grundsteuer Q1“ (Standard: Name der Kostenart)', 200),
          },
          ['kostenart', 'betrag', 'zeitraum_von', 'zeitraum_bis'],
        ),
      },
      auch_wenn_vorhanden: {
        type: 'boolean',
        description: 'true: auch anlegen, wenn eine gleiche Position (Zahlung, Kostenart, Zeitraum, Betrag) schon besteht — nur nach Rückfrage',
      },
    },
    ['immobilie_id', 'positionen'],
  ),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const immobilieId = e.immobilie_id as string;
    const zeilen = e.positionen as { kostenart: string; betrag: number; zeitraum_von: string; zeitraum_bis: string; bezeichnung?: string }[];
    for (const z of zeilen) pruefeZeitraum(z.zeitraum_von, z.zeitraum_bis);
    const kategorien = zeilen.map((z) => kategorieAusEingabe(z.kostenart));
    const neu = cent(zeilen.reduce((s, z) => s + cent(z.betrag), 0));

    // NebenkostenSplitDialog.tsx (handleSave): Gutschrift (Eingang) negativ, Ausgabe und manuelle Position positiv
    let vorzeichen: 1 | -1 = 1;
    let rest: number | null = null;
    const zahlungId = (e.zahlung_id as string | undefined) ?? null;
    const vorhanden = await vorhandenePositionen(ctx, immobilieId, zahlungId);
    if (zahlungId) {
      const zahlung = await ladeZahlung(ctx, zahlungId);
      if (zahlung.immobilie_id !== immobilieId) {
        throw new Fachfehler('Die Zahlung ist nicht diesem Objekt zugeordnet. Zuerst mit zahlung_objekt_zuordnen dem Objekt zuordnen.');
      }
      const betrag = Number(zahlung.betrag);
      if (!istZuordenbareZahlung({ betrag, kategorie: zahlung.kategorie })) {
        throw new Fachfehler('Diese Zahlung ist keine Ausgabe und keine Gutschrift eines Versorgers (Kategorie Nebenkosten) und lässt sich keiner Kostenart zuordnen.');
      }
      const schon = verteiltOhneVorzeichen(vorhanden);
      pruefeRahmen(betrag, schon, neu);
      vorzeichen = betrag > 0 ? -1 : 1;
      rest = cent(Math.abs(betrag) - schon - neu);
    }

    const arten = await artenDesObjekts(ctx, immobilieId);
    // Wiederholungsschutz (Review 04.12.2026): Wiederholt Claude einen Aufruf (Zeitüberschreitung), entstünde jede
    // Position ein zweites Mal — bei manuellen ohne jeden Rahmen. Gleich heißt: dieselbe Zahlung bzw. manuell am Objekt,
    // dieselbe Kostenart, derselbe Zeitraum und Betrag.
    if (e.auch_wenn_vorhanden !== true) {
      const kategorieDerArt = new Map(arten.map((a) => [a.id, kategorieDerKostenart(a).kategorieId]));
      const gleiche = zeilen.flatMap((z, i) =>
        vorhanden.filter(
          (p) =>
            p.nebenkostenart_id !== null &&
            kategorieDerArt.get(p.nebenkostenart_id) === kategorien[i].id &&
            p.zeitraum_von === z.zeitraum_von &&
            p.zeitraum_bis === z.zeitraum_bis &&
            cent(Number(p.gesamtbetrag)) === vorzeichen * cent(z.betrag),
        ),
      );
      if (gleiche.length > 0) {
        throw new Fachfehler(
          `Eine gleiche Kostenposition besteht schon (${[...new Set(gleiche.map((p) => p.id))].join(', ')}); nichts angelegt. ` +
            'War der vorige Aufruf schon erfolgreich, ist nichts mehr zu tun. Soll sie wirklich ein zweites Mal entstehen: auch_wenn_vorhanden=true.',
        );
      }
    }
    const artJe = new Map<string, { id: string; neu: boolean }>();
    for (const k of kategorien) {
      if (!artJe.has(k.id)) artJe.set(k.id, await findeOderErstelleArt(ctx, immobilieId, k, arten));
    }
    const positionen: ZeileFuerRpc[] = zeilen.map((z, i) => ({
      id: crypto.randomUUID(),
      nebenkostenart_id: artJe.get(kategorien[i].id)!.id,
      gesamtbetrag: vorzeichen * cent(z.betrag),
      zeitraum_von: z.zeitraum_von,
      zeitraum_bis: z.zeitraum_bis,
      bezeichnung: z.bezeichnung?.trim() || kategorien[i].name,
      ist_umlagefaehig: kategorien[i].umlagefaehig,
      quelle: zahlungId ? 'zahlung' : 'manuell',
    }));
    await speichereUeberRpc(ctx, immobilieId, zahlungId, positionen, 'Kostenposition anlegen');
    return {
      ok: true,
      angelegt: positionen.map((p, i) => ({
        id: p.id,
        kostenart: kategorien[i].name,
        betrag: p.gesamtbetrag,
        zeitraum: `${p.zeitraum_von} bis ${p.zeitraum_bis}`,
        umlagefaehig: p.ist_umlagefaehig,
      })),
      neue_nebenkostenarten: [...artJe].filter(([, a]) => a.neu).map(([id]) => kategorien.find((k) => k.id === id)!.name),
      rest_der_zahlung: rest,
    };
  },
};

interface PositionMitObjekt {
  id: string;
  immobilie_id: string;
  zahlung_id: string | null;
  nebenkostenart_id: string | null;
  gesamtbetrag: number | string;
  zeitraum_von: string;
  zeitraum_bis: string;
  bezeichnung: string | null;
  quelle: string | null;
  ist_umlagefaehig: boolean;
}

async function ladePosition(ctx: Kontext, id: string): Promise<PositionMitObjekt> {
  return genauEine<PositionMitObjekt>(
    await ctx.db
      .from('kostenpositionen')
      .select('id, immobilie_id, zahlung_id, nebenkostenart_id, gesamtbetrag, zeitraum_von, zeitraum_bis, bezeichnung, quelle, ist_umlagefaehig')
      .eq('id', id)
      .maybeSingle(),
    'Kostenposition',
  );
}

const kostenpositionAendern: Werkzeug = {
  name: 'kostenposition_aendern',
  titel: 'Kostenposition ändern',
  beschreibung:
    'Ändert Kostenart, Betrag (ohne Vorzeichen; eine Gutschrift bleibt negativ), Leistungszeitraum oder Bezeichnung einer ' +
    'Kostenposition. Bei einer zugeordneten Zahlung darf die Summe ihrer Positionen den Zahlungsbetrag nicht übersteigen.',
  eingabe: objekt(
    {
      kostenposition_id: ID('Kostenposition (aus nebenkosten_kostenpositionen)'),
      kostenart: KOSTENART(KOSTENART_TEXT),
      betrag: POSITIV('Neuer Betrag in Euro, ohne Vorzeichen'),
      zeitraum_von: DATUM_FELD('Neuer Beginn des Leistungszeitraums'),
      zeitraum_bis: DATUM_FELD('Neues Ende des Leistungszeitraums'),
      bezeichnung: TEXT('Neue Bezeichnung', 200),
    },
    ['kostenposition_id'],
  ),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    if (['kostenart', 'betrag', 'zeitraum_von', 'zeitraum_bis', 'bezeichnung'].every((k) => e[k] === undefined)) {
      throw new Fachfehler('Nichts zu ändern: mindestens eines von kostenart, betrag, zeitraum_von, zeitraum_bis, bezeichnung angeben.');
    }
    const p = await ladePosition(ctx, e.kostenposition_id as string);
    const alterBetrag = Number(p.gesamtbetrag) || 0;
    const vorzeichen = alterBetrag < 0 ? -1 : 1;
    const von = (e.zeitraum_von as string | undefined) ?? p.zeitraum_von;
    const bis = (e.zeitraum_bis as string | undefined) ?? p.zeitraum_bis;
    pruefeZeitraum(von, bis);

    let artId = p.nebenkostenart_id;
    let umlagefaehig = p.ist_umlagefaehig;
    let kategorieName: string | null = null;
    if (typeof e.kostenart === 'string') {
      const k = kategorieAusEingabe(e.kostenart);
      artId = (await findeOderErstelleArt(ctx, p.immobilie_id, k)).id;
      umlagefaehig = k.umlagefaehig;
      kategorieName = k.name;
    }
    if (!artId) throw new Fachfehler('Die Position hat keine Kostenart. Bitte kostenart angeben.');

    const betrag = typeof e.betrag === 'number' ? vorzeichen * cent(e.betrag) : alterBetrag;
    if (p.zahlung_id && typeof e.betrag === 'number') {
      const zahlung = await ladeZahlung(ctx, p.zahlung_id);
      pruefeRahmen(Number(zahlung.betrag), verteiltOhneVorzeichen(await vorhandenePositionen(ctx, p.immobilie_id, p.zahlung_id), p.id), Math.abs(betrag));
    }
    // Trug die Position nur den Namen ihrer alten Kostenart, wandert die Bezeichnung mit (Review 04.12.2026)
    const alteArt = p.nebenkostenart_id ? (await artenDesObjekts(ctx, p.immobilie_id)).find((a) => a.id === p.nebenkostenart_id) : undefined;
    const bezeichnungWarArtname = !p.bezeichnung || (alteArt !== undefined && p.bezeichnung === kategorieDerKostenart(alteArt).name);
    const nachher: ZeileFuerRpc = {
      id: p.id,
      nebenkostenart_id: artId,
      gesamtbetrag: betrag,
      zeitraum_von: von,
      zeitraum_bis: bis,
      bezeichnung:
        typeof e.bezeichnung === 'string' && e.bezeichnung.trim()
          ? e.bezeichnung.trim()
          : kategorieName && bezeichnungWarArtname
            ? kategorieName
            : p.bezeichnung ?? kategorieName ?? '',
      ist_umlagefaehig: umlagefaehig,
      quelle: p.quelle ?? (p.zahlung_id ? 'zahlung' : 'manuell'),
    };
    // NebenkostenSplitDialog.tsx: Ändern läuft über dieselbe RPC (ON CONFLICT id), der Urheber bleibt stehen
    await speichereUeberRpc(ctx, p.immobilie_id, p.zahlung_id, [nachher], 'Kostenposition ändern');
    return {
      ok: true,
      kostenposition_id: p.id,
      vorher: {
        nebenkostenart_id: p.nebenkostenart_id,
        gesamtbetrag: alterBetrag,
        zeitraum_von: p.zeitraum_von,
        zeitraum_bis: p.zeitraum_bis,
        bezeichnung: p.bezeichnung,
        ist_umlagefaehig: p.ist_umlagefaehig,
      },
      nachher,
    };
  },
};

const kostenpositionLoeschen: Werkzeug = {
  name: 'kostenposition_loeschen',
  titel: 'Kostenposition löschen',
  beschreibung:
    'Löscht eine Kostenposition. Ihre Zahlung bleibt bestehen und gilt danach wieder als (teilweise) offen. Wurde mit der ' +
    'Position schon abgerechnet, ändert sich die Abrechnung des Jahres.',
  eingabe: objekt({ kostenposition_id: ID('Kostenposition (aus nebenkosten_kostenpositionen)') }, ['kostenposition_id']),
  rollen: NUR_ADMIN,
  schreibt: true,
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    const p = await ladePosition(ctx, e.kostenposition_id as string);
    // NebenkostenStep1Zuordnung.tsx (deletePositionMutation): direktes Löschen
    await loescheZeile(ctx, 'kostenpositionen', p.id, 'Kostenposition löschen');
    return { ok: true, geloescht: { ...p, gesamtbetrag: Number(p.gesamtbetrag) } };
  },
};

// ---------- Kostenart aufteilen ----------

const kostenartAufteilen: Werkzeug = {
  name: 'kostenart_aufteilen',
  titel: 'Teilbetrag einer Kostenart umbuchen',
  beschreibung:
    'Löst aus einer Kostenart einen Teilbetrag (Euro oder Prozent) in eine andere heraus, z. B. den Anteil Entwässerung aus ' +
    'gebündelten Abschlägen an den Wasserverband, sobald die Endabrechnung vorliegt. Verteilt anteilig auf alle Positionen ' +
    'der Kostenart, die das Jahr berühren, auf den Cent genau; jede Position bleibt bei ihrer Zahlung. Mit Gutschriften in ' +
    'der Kostenart geht es nicht. Wurden dieselben Positionen schon einmal in die Zielart aufgeteilt (etwa ein wiederholter ' +
    'Aufruf), bucht es nicht noch einmal um, sondern meldet das.',
  eingabe: objekt(
    {
      immobilie_id: IMMOBILIE,
      jahr: JAHR('Jahr, dessen Positionen aufgeteilt werden'),
      von_kostenart: KOSTENART('Kostenart, aus der umgebucht wird'),
      nach_kostenart: KOSTENART('Kostenart, in die umgebucht wird'),
      betrag: POSITIV('Umzubuchender Betrag in Euro'),
      prozent: { type: 'number', minimum: 0.01, maximum: 100, description: 'Oder: umzubuchender Anteil in Prozent' },
      erneut: { type: 'boolean', description: 'true: auch umbuchen, wenn diese Positionen schon einmal in die Zielart aufgeteilt wurden — nur nach Rückfrage' },
    },
    ['immobilie_id', 'jahr', 'von_kostenart', 'nach_kostenart'],
  ),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    if ((e.betrag === undefined) === (e.prozent === undefined)) throw new Fachfehler('Entweder betrag oder prozent angeben.');
    const immobilieId = e.immobilie_id as string;
    const jahr = e.jahr as number;
    const quelleId = kategorieIdAusEingabe(e.von_kostenart as string);
    const ziel = kategorieAusEingabe(e.nach_kostenart as string);
    if (ziel.id === quelleId) throw new Fachfehler('Quelle und Ziel sind dieselbe Kostenart.');

    const alle = await alleZeilen<PositionZeile>(
      (von, bis) =>
        ctx.db
          .from('kostenpositionen')
          .select(
            'id, zahlung_id, nebenkostenart_id, bezeichnung, quelle, erstellt_von, gesamtbetrag, zeitraum_von, zeitraum_bis, ist_umlagefaehig, ' +
              'nebenkostenart:nebenkostenart_id(id, name, verteilerschluessel_art, ist_umlagefaehig)',
          )
          .eq('immobilie_id', immobilieId)
          .order('id')
          .range(von, bis),
      'Kostenpositionen',
    );
    // NebenkostenStep1Zuordnung.tsx: Positionen der Kostenart, die das Jahr berühren (positionenImZeitraum)
    const positionen = positionenImZeitraum(alle, parseDatum(`${jahr}-01-01`) as Date, parseDatum(`${jahr}-12-31`) as Date)
      .filter((p) => p.nebenkostenart && kategorieDerKostenart(p.nebenkostenart).kategorieId === quelleId)
      .map((p) => ({ ...p, gesamtbetrag: Number(p.gesamtbetrag) || 0 }));
    const summe = summePositionen(positionen);
    const zielBetrag = typeof e.betrag === 'number' ? cent(e.betrag) : betragAusProzent(summe, e.prozent as number);
    const fehler = pruefeAufteilung(positionen, zielBetrag);
    if (fehler) throw new Fachfehler(fehler);
    const zeilen = teileKategorie(positionen, zielBetrag);

    // Wiederholungsschutz (Review 04.12.2026): Jede Aufteilung legt in der Zielart eine Zeile mit Zahlung, Zeitraum und
    // Bezeichnung der Ausgangsposition an. Steht dort schon eine solche, war die Aufteilung (vermutlich) schon da — ein
    // zweiter Aufruf mit denselben Angaben buchte sonst still noch einmal denselben Betrag um.
    if (e.erneut !== true) {
      const imZiel = alle.filter((p) => p.nebenkostenart && kategorieDerKostenart(p.nebenkostenart).kategorieId === ziel.id);
      const schonGeteilt = positionen.filter((q) =>
        imZiel.some(
          (z) =>
            z.zahlung_id === q.zahlung_id &&
            z.zeitraum_von === q.zeitraum_von &&
            z.zeitraum_bis === q.zeitraum_bis &&
            (q.zahlung_id !== null || z.bezeichnung === (q.bezeichnung || ziel.name)),
        ),
      );
      if (schonGeteilt.length > 0) {
        throw new Fachfehler(
          `${schonGeteilt.length} der Positionen wurden schon einmal nach ${ziel.name} aufgeteilt; nichts umgebucht. ` +
            'Mit nebenkosten_kostenpositionen den Stand prüfen. Soll trotzdem weiter umgebucht werden: erneut=true.',
        );
      }
    }

    // NebenkostenKategorieTeilenDialog.tsx (speichern): erst die Zielart, dann ein Upsert aller Zeilen (ganz oder gar nicht)
    const zielArt = await findeOderErstelleArt(ctx, immobilieId, ziel);
    const reihen = baueAufteilungsReihen(
      positionen.map((p) => ({ ...p, quelle: p.quelle ?? (p.zahlung_id ? 'zahlung' : 'manuell'), ist_umlagefaehig: p.ist_umlagefaehig !== false, erstellt_von: p.erstellt_von ?? null }) as AufteilungsPosition),
      zeilen,
      { nebenkostenartId: zielArt.id, name: ziel.name, umlagefaehig: ziel.umlagefaehig },
      immobilieId,
      { urheber: ctx.benutzerId },
    );
    if (reihen.length === 0) throw new Fachfehler('Es gibt nichts zu verschieben.');
    const { data, error } = await ctx.db.from('kostenpositionen').upsert(reihen, { onConflict: 'id' }).select('id');
    if (error) throw schreibfehler(error, 'Kostenart aufteilen');
    if ((data?.length ?? 0) !== reihen.length) throw new Fachfehler('Kostenart aufteilen: Keine Berechtigung, die Positionen zu ändern.');
    return {
      ok: true,
      verschoben: cent(zeilen.reduce((s, z) => s + z.verschoben, 0)),
      nach: ziel.name,
      summe_vorher: summe,
      rest_in_quelle: cent(zeilen.reduce((s, z) => s + z.rest, 0)),
      positionen: zeilen.map((z) => ({ kostenposition_id: z.positionId, vorher: z.vorher, verschoben: z.verschoben, rest: z.rest })),
      neue_positionen: reihen.filter((r) => !positionen.some((p) => p.id === r.id)).map((r) => ({ id: r.id, betrag: r.gesamtbetrag })),
      vorher: positionen.map((p) => ({ id: p.id, gesamtbetrag: p.gesamtbetrag, nebenkostenart_id: p.nebenkostenart_id })),
    };
  },
};

// ---------- Verteilung ----------

const SCHLUESSEL_WAHL: Schema = {
  type: 'string',
  enum: [...BERECHENBARE_SCHLUESSEL],
  description: 'qm = nach Wohnfläche, personen = nach Personentagen, gleich = je Einheit gleich, verbrauch = nach erfasstem Verbrauch',
};

const verteilerschluesselSetzen: Werkzeug = {
  name: 'verteilerschluessel_setzen',
  titel: 'Verteilerschlüssel einer Kostenart setzen',
  beschreibung:
    'Setzt den Verteilerschlüssel einer Kostenart am Objekt (Schritt 2 der Abrechnung). Gilt für alle Jahre, auch für schon ' +
    'erstellte Abrechnungen, wenn sie neu berechnet werden. Bei „personen“ braucht jeder Vertrag eine Personenzahl ' +
    '(mietvertrag_aendern), bei „verbrauch“ jede Nutzungsperiode einen Wert (verbrauch_erfassen) — sonst sperrt die Abrechnung.',
  eingabe: objekt({ immobilie_id: IMMOBILIE, kostenart: KOSTENART(KOSTENART_TEXT), schluessel: SCHLUESSEL_WAHL }, ['immobilie_id', 'kostenart', 'schluessel']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const gesucht = kategorieIdAusEingabe(e.kostenart as string);
    const arten = await artenDesObjekts(ctx, e.immobilie_id as string);
    const treffer = arten.filter((a) => kategorieDerKostenart(a).kategorieId === gesucht || a.id === e.kostenart);
    if (treffer.length === 0) {
      throw new Fachfehler(`Am Objekt gibt es keine Nebenkostenart „${e.kostenart}“ (siehe nebenkostenarten_auflisten). Sie entsteht mit der ersten Kostenposition.`);
    }
    const schluessel = e.schluessel as string;
    // NebenkostenStep2Verteilung.tsx (schluesselMutation) ändert die Art der ersten Position; hängen mehrere Arten an
    // derselben Kostenart, gilt in der Abrechnung die zuerst gefundene. Hier bekommen alle denselben Schlüssel, damit
    // es nicht davon abhängt, welche Position zuerst kommt.
    const geaendert = treffer.filter((a) => a.verteilerschluessel_art !== schluessel);
    const vorher = geaendert.map((a) => ({ nebenkostenart_id: a.id, verteilerschluessel_art: a.verteilerschluessel_art }));
    // Eine Anfrage für alle Arten (Review 04.12.2026): Einzeln konnte die erste geändert sein, wenn die zweite scheitert
    if (geaendert.length > 0) {
      const { data, error } = await ctx.db
        .from('nebenkostenarten')
        .update({ verteilerschluessel_art: schluessel })
        .in('id', geaendert.map((a) => a.id))
        .select('id');
      if (error) throw schreibfehler(error, 'Verteilerschlüssel setzen');
      if ((data?.length ?? 0) !== geaendert.length) throw new Fachfehler('Verteilerschlüssel setzen: Nebenkostenart nicht gefunden oder keine Berechtigung.');
    }
    return {
      ok: true,
      kostenart: kategorieDerKostenart(treffer[0]).name,
      schluessel,
      geaendert: geaendert.length,
      vorher,
      hinweis:
        schluessel === 'verbrauch'
          ? 'Jetzt je Nutzungsperiode den Verbrauch mit verbrauch_erfassen eintragen; bis alle Werte da sind, ist die Abrechnung gesperrt.'
          : schluessel === 'personen'
            ? 'Jeder Vertrag braucht eine Personenzahl (mietvertrag_aendern); fehlt eine, ist die Abrechnung gesperrt.'
            : null,
    };
  },
};

const verbrauchErfassen: Werkzeug = {
  name: 'verbrauch_erfassen',
  titel: 'Verbrauch je Nutzungsperiode erfassen',
  beschreibung:
    'Trägt für eine Kostenart mit Schlüssel „nach Verbrauch“ den Verbrauch je Nutzungsperiode ein (Zählerstand am Ende minus ' +
    'am Anfang; Mieter und Leerstand getrennt). Die Perioden (einheit_id, von) liefert nebenkostenabrechnung_berechnen in ' +
    'zeilen. Ein vorhandener Wert wird überschrieben. Die Antwort nennt die Perioden, die noch fehlen.',
  eingabe: objekt(
    {
      immobilie_id: IMMOBILIE,
      jahr: JAHR('Abrechnungsjahr'),
      kostenart: KOSTENART(KOSTENART_TEXT),
      werte: {
        type: 'array',
        minItems: 1,
        maxItems: 200,
        description: 'Ein Wert je Nutzungsperiode',
        items: objekt(
          {
            einheit_id: ID('Einheit der Periode'),
            zeitraum_von: DATUM_FELD('Beginn der Periode (Feld von in zeilen)'),
            verbrauch: { type: 'number', minimum: 0, maximum: 1_000_000_000, description: 'Verbrauch in der Periode' },
          },
          ['einheit_id', 'zeitraum_von', 'verbrauch'],
        ),
      },
    },
    ['immobilie_id', 'jahr', 'kostenart', 'werte'],
  ),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const immobilieId = e.immobilie_id as string;
    const jahr = e.jahr as number;
    const d = await ladeObjektDaten(ctx, immobilieId, [jahr]);
    const r = berechneNebenkostenabrechnung(eingabeFuerJahr(d, jahr, ctx.stichtag));
    const kategorie = kategorieIdAusEingabe(e.kostenart as string);
    if (!findeKategorieNachId(kategorie) && !r.kostenProKategorie.has(kategorie)) {
      throw new Fachfehler(`Unbekannte Kostenart „${e.kostenart}“.`);
    }
    // NebenkostenStep2Verteilung.tsx (verbrauchsPerioden): Perioden der Einheiten, die Betriebskosten tragen
    const mitKosten = new Set(r.einheiten.map((x) => x.id));
    const perioden = r.perioden
      .filter((p) => mitKosten.has(p.einheitId))
      .map((p) => ({ einheitId: p.einheitId, mietvertragId: p.mietvertragId, von: tagText(p.periode.von), bis: tagText(p.periode.bis) }));
    const schluessel = (p: { einheitId: string; von: string }) => `${p.einheitId}|${p.von}`;
    const jePeriode = new Map(perioden.map((p) => [schluessel(p), p]));

    const werte = e.werte as { einheit_id: string; zeitraum_von: string; verbrauch: number }[];
    const doppelt = werte.filter((w, i) => werte.findIndex((x) => x.einheit_id === w.einheit_id && x.zeitraum_von === w.zeitraum_von) !== i);
    if (doppelt.length > 0) throw new Fachfehler(`Periode doppelt angegeben: ${doppelt.map((w) => `${w.einheit_id} ab ${w.zeitraum_von}`).join(', ')}.`);
    const unbekannt = werte.filter((w) => !jePeriode.has(schluessel({ einheitId: w.einheit_id, von: w.zeitraum_von })));
    if (unbekannt.length > 0) {
      throw new Fachfehler(
        `Keine Nutzungsperiode ${jahr} für: ${unbekannt.map((w) => `${w.einheit_id} ab ${w.zeitraum_von}`).join(', ')}. ` +
          `Perioden: ${perioden.map((p) => `${p.einheitId} ${p.von}–${p.bis}${p.mietvertragId ? '' : ' (Leerstand)'}`).join('; ')}.`,
      );
    }

    const zeilen = werte.map((w) => {
      const p = jePeriode.get(schluessel({ einheitId: w.einheit_id, von: w.zeitraum_von }))!;
      const verbrauch = verbrauchsZahl(w.verbrauch);
      if (verbrauch === null) throw new Fachfehler(`Ungültiger Verbrauch für ${w.einheit_id} ab ${w.zeitraum_von}.`);
      return {
        immobilie_id: immobilieId,
        abrechnungsjahr: jahr,
        kategorie,
        einheit_id: p.einheitId,
        mietvertrag_id: p.mietvertragId ?? null,
        zeitraum_von: p.von,
        zeitraum_bis: p.bis,
        verbrauch,
      };
    });
    const { data, error } = await ctx.db
      .from('nebenkosten_verbrauch')
      .upsert(zeilen, { onConflict: 'abrechnungsjahr,kategorie,einheit_id,zeitraum_von' })
      .select('id');
    if (error) {
      // Wie in Schritt 2: zwei Verträge derselben Einheit mit gleichem Beginn
      if (/affect row a second time/i.test(error.message ?? '')) {
        throw new Fachfehler('Zwei Verträge derselben Einheit beginnen am selben Tag. Bitte zuerst die Überschneidung der Verträge korrigieren.');
      }
      throw schreibfehler(error, 'Verbrauch erfassen');
    }
    if ((data?.length ?? 0) !== zeilen.length) throw new Fachfehler('Verbrauch erfassen: Keine Berechtigung, den Verbrauch zu speichern.');

    const vorhanden = d.verbrauch.filter((v) => v.kategorie === kategorie);
    const erfasst = new Set([...vorhanden.map((v) => `${v.einheit_id}|${v.zeitraum_von}`), ...zeilen.map((z) => `${z.einheit_id}|${z.zeitraum_von}`)]);
    const offen = perioden.filter((p) => !erfasst.has(schluessel(p)));
    const artSchluessel = r.kostenProKategorie.get(kategorie)?.schluessel;
    return {
      ok: true,
      gespeichert: zeilen.length,
      vorher: zeilen.map((z) => ({
        einheit_id: z.einheit_id,
        zeitraum_von: z.zeitraum_von,
        verbrauch: vorhanden.find((v) => v.einheit_id === z.einheit_id && v.zeitraum_von === z.zeitraum_von)?.verbrauch ?? null,
      })),
      noch_offen: offen.map((p) => ({ einheit_id: p.einheitId, von: p.von, bis: p.bis, leerstand: !p.mietvertragId })),
      hinweis: artSchluessel && artSchluessel !== 'verbrauch' ? `Die Kostenart wird derzeit „${artSchluessel}“ verteilt; der Verbrauch zählt erst mit Schlüssel „verbrauch“ (verteilerschluessel_setzen).` : null,
    };
  },
};

// ---------- Vorauszahlung und Forderungen ----------

/** Objekt des Vertrags (über die Einheit) */
async function objektDesVertrags(ctx: Kontext, mietvertragId: string): Promise<string> {
  const v = genauEine<{ id: string; einheit_id: string }>(await ctx.db.from('mietvertrag').select('id, einheit_id').eq('id', mietvertragId).maybeSingle(), 'Mietvertrag');
  const einheit = genauEine<{ immobilie_id: string }>(await ctx.db.from('einheiten').select('immobilie_id').eq('id', v.einheit_id).maybeSingle(), 'Einheit');
  return einheit.immobilie_id;
}

const vorauszahlungFeststellen: Werkzeug = {
  name: 'vorauszahlung_feststellen',
  titel: 'Betriebskosten-Vorauszahlung je Monat feststellen',
  beschreibung:
    'Stellt für einen Vertrag die im Abrechnungsjahr tatsächlich geschuldete Vorauszahlung je Monat fest — nötig, wenn ' +
    'nebenkostenabrechnung_berechnen sie als ungeklärt meldet (vorauszahlung_ungeklaert, Mietkonto passt nicht zum Vertrag). ' +
    'aktion „wie_im_vertrag“ übernimmt die Vorauszahlung laut Vertrag bzw. Verlauf für alle Monate, „monate“ setzt jeden ' +
    'Monat einzeln (alle Monate der Nutzung im Jahr angeben), „entfernen“ hebt die Feststellung auf. Danach rechnet die ' +
    'Abrechnung mit diesen Beträgen.',
  eingabe: objekt(
    {
      mietvertrag_id: ID('Mietvertrag'),
      jahr: JAHR('Abrechnungsjahr'),
      aktion: { type: 'string', enum: ['wie_im_vertrag', 'monate', 'entfernen'], description: 'Was geschehen soll' },
      monate: {
        type: 'array',
        maxItems: 12,
        description: 'Nur bei aktion „monate“: jeder Monat der Nutzung im Jahr',
        items: objekt(
          { monat: MONAT_FELD('Monat JJJJ-MM'), betrag: { type: 'number', minimum: 0, maximum: 100_000, description: 'Vorauszahlung in Euro' } },
          ['monat', 'betrag'],
        ),
      },
    },
    ['mietvertrag_id', 'jahr', 'aktion'],
  ),
  rollen: NUR_ADMIN,
  schreibt: true,
  // „entfernen“ löscht die Feststellung
  zerstoerend: true,
  async ausfuehren(e, ctx) {
    const mietvertragId = e.mietvertrag_id as string;
    const jahr = e.jahr as number;
    const aktion = e.aktion as 'wie_im_vertrag' | 'monate' | 'entfernen';
    if (aktion !== 'monate' && e.monate !== undefined) throw new Fachfehler('monate nur bei aktion „monate“ angeben.');

    if (aktion === 'entfernen') {
      // Erst lesen (Review 04.12.2026): „0 entfernt“ hieße sonst ebenso „nichts da“ wie „keine Berechtigung“
      const da = await alleZeilen<{ id: string }>(
        (von, bis) =>
          ctx.db.from('betriebskosten_vorauszahlung_monate').select('id').eq('mietvertrag_id', mietvertragId)
            .gte('monat', `${jahr}-01-01`).lte('monat', `${jahr}-12-01`).order('id').range(von, bis),
        'Festgestellte Vorauszahlungen',
      );
      if (da.length === 0) throw new Fachfehler(`Für diesen Vertrag ist ${jahr} keine Vorauszahlung festgestellt; nichts zu entfernen.`);
      // useNebenkostenDaten.ts (entferneFestgestellteVorauszahlung)
      const { data, error } = await ctx.db
        .from('betriebskosten_vorauszahlung_monate')
        .delete()
        .eq('mietvertrag_id', mietvertragId)
        .gte('monat', `${jahr}-01-01`)
        .lte('monat', `${jahr}-12-01`)
        .select('monat, betrag');
      if (error) throw schreibfehler(error, 'Feststellung entfernen');
      const geloescht = (data ?? []) as { monat: string; betrag: number | string }[];
      if (geloescht.length !== da.length) throw new Fachfehler(`Feststellung entfernen: nur ${geloescht.length} von ${da.length} Monaten entfernt (Berechtigung?).`);
      return { ok: true, entfernt: geloescht.length, geloescht: geloescht.map((z) => ({ monat: z.monat.slice(0, 7), betrag: Number(z.betrag) })) };
    }

    const immobilieId = await objektDesVertrags(ctx, mietvertragId);
    const d = await ladeObjektDaten(ctx, immobilieId, [jahr]);
    const r = berechneNebenkostenabrechnung(eingabeFuerJahr(d, jahr, ctx.stichtag));
    const eigene = r.abrechnungen.filter((a) => a.mietvertragId === mietvertragId && !a.isLeerstand);
    if (eigene.length === 0) throw new Fachfehler(`Der Vertrag hat ${jahr} keine Nutzungszeit an diesem Objekt.`);
    if (eigene.some((a) => a.ohneAbrechnung)) throw new Fachfehler('Pauschal- oder Inklusivmiete: Es gibt keine Vorauszahlung, die abgerechnet wird.');
    const monate = eigene.flatMap((a) => a.vorauszahlungsMonate);

    let zeilen: { monat: string; betrag: number }[];
    if (aktion === 'wie_im_vertrag') {
      zeilen = monate.map((m) => ({ monat: m.monat, betrag: cent(m.vertraglich) }));
    } else {
      const eingabe = (e.monate as { monat: string; betrag: number }[] | undefined) ?? [];
      const soll = new Set(monate.map((m) => m.monat));
      const fehlt = [...soll].filter((m) => !eingabe.some((x) => x.monat === m));
      const fremd = eingabe.filter((x) => !soll.has(x.monat)).map((x) => x.monat);
      const doppelt = eingabe.filter((x, i) => eingabe.findIndex((y) => y.monat === x.monat) !== i).map((x) => x.monat);
      if (fehlt.length > 0 || fremd.length > 0 || doppelt.length > 0) {
        throw new Fachfehler(
          `Alle Monate der Nutzung angeben: ${[...soll].join(', ')}.` +
            (fehlt.length ? ` Es fehlen ${fehlt.join(', ')}.` : '') +
            (fremd.length ? ` Nicht im Zeitraum: ${fremd.join(', ')}.` : '') +
            (doppelt.length ? ` Doppelt: ${doppelt.join(', ')}.` : ''),
        );
      }
      zeilen = eingabe.map((x) => ({ monat: x.monat, betrag: cent(x.betrag) }));
    }
    if (zeilen.length === 0) throw new Fachfehler(`Der Vertrag hat ${jahr} keinen Monat mit Vorauszahlung.`);

    // useNebenkostenDaten.ts (speichereFestgestellteVorauszahlung): ein Upsert, alle Monate oder keiner
    const { data, error } = await ctx.db
      .from('betriebskosten_vorauszahlung_monate')
      .upsert(zeilen.map((z) => ({ mietvertrag_id: mietvertragId, monat: `${z.monat}-01`, betrag: z.betrag })), { onConflict: 'mietvertrag_id,monat' })
      .select('id');
    if (error) throw schreibfehler(error, 'Vorauszahlung feststellen');
    if ((data?.length ?? 0) !== zeilen.length) throw new Fachfehler('Vorauszahlung feststellen: Keine Berechtigung.');
    const vorher = d.festgestellt.filter((f) => f.mietvertrag_id === mietvertragId).map((f) => ({ monat: String(f.monat).slice(0, 7), betrag: Number(f.betrag) }));
    return {
      ok: true,
      festgestellt: zeilen,
      summe: cent(zeilen.reduce((s, z) => s + z.betrag, 0)),
      vorher,
      hinweis: 'Den neuen Saldo zeigt nebenkostenabrechnung_berechnen.',
    };
  },
};

const bkaForderungenEintragen: Werkzeug = {
  name: 'bka_forderungen_eintragen',
  titel: 'BKA-Salden als Forderung eintragen',
  beschreibung:
    'Trägt die Salden der Betriebskostenabrechnung eines Jahres in die Forderungen ein (Typ BKA, Sollmonat Dezember des ' +
    'Jahres): Nachzahlungen positiv, Guthaben negativ. Wie „Alle BKA-Salden eintragen“ in der App: nur bei nicht gesperrter ' +
    'Abrechnung, Nachzahlungen nur, wenn die Abrechnung dem Mieter mitgeteilt wurde, und höchstens in der rechtzeitig ' +
    'mitgeteilten Höhe (§ 556 Abs. 3 BGB); schon eingetragene und Verträge mit ungeklärter Vorauszahlung werden ' +
    'übersprungen. Erst mit nur_vorschau=true ansehen und dem Nutzer zeigen.',
  eingabe: objekt(
    {
      immobilie_id: IMMOBILIE,
      jahr: JAHR('Abrechnungsjahr'),
      mietvertrag_id: ID('Nur diesen Vertrag'),
      nur_vorschau: { type: 'boolean', description: 'true: nur zeigen, was eingetragen würde' },
    },
    ['immobilie_id', 'jahr'],
  ),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const jahr = e.jahr as number;
    const d = await ladeObjektDaten(ctx, e.immobilie_id as string, [jahr]);
    const r = berechneNebenkostenabrechnung(eingabeFuerJahr(d, jahr, ctx.stichtag));
    if (r.sperrgruende.length > 0) throw new Fachfehler(`Die Abrechnung ${jahr} ist gesperrt: ${r.sperrgruende.join(' ')}`);
    // Strenger als die App (04.12.2026, live geprüft): Ohne erfasste umlagefähige Kosten wäre jeder Saldo die volle
    // Vorauszahlung als Guthaben — 2025 hätte das bei mehreren Objekten fünfstellige Guthaben eingetragen
    if (!(r.gesamtkostenUmlagefaehig > 0)) {
      throw new Fachfehler(`Für ${jahr} sind keine umlagefähigen Kosten erfasst. Erst die Ausgaben zuordnen (nebenkosten_ausgaben_offen, kostenposition_anlegen).`);
    }
    // NebenkostenStep3Abrechnung.tsx (bkaKandidaten, createForderungenMutation)
    const mieter = r.abrechnungen.filter((a) => !a.isLeerstand && !a.ohneAbrechnung && (!e.mietvertrag_id || a.mietvertragId === e.mietvertrag_id));
    if (e.mietvertrag_id && mieter.length === 0) throw new Fachfehler(`Der Vertrag ist in der Abrechnung ${jahr} dieses Objekts nicht enthalten.`);
    const kandidaten: BkaKandidat[] = mieter.map((a) => ({
      id: a.id,
      mietvertragId: a.mietvertragId,
      name: mieterNamenText(a.mieterNamen),
      saldo: cent(a.saldo),
      mitteilung: mitteilungsstand(jahr, d.versand.find((v) => v.mietvertrag_id === a.mietvertragId && v.abrechnungsjahr === jahr) ?? null),
      vorauszahlungUngeklaert: a.vorauszahlungUngeklaert.length > 0,
    }));
    const ids = kandidaten.filter((k) => k.mietvertragId && Math.abs(k.saldo) > 0.01).map((k) => k.mietvertragId as string);
    const vorhanden = new Set<string>();
    for (let i = 0; i < ids.length; i += 200) {
      const teil = ergebnis(
        await ctx.db.from('mietforderungen').select('mietvertrag_id').eq('typ', 'BKA').eq('sollmonat', `${jahr}-12-01`).in('mietvertrag_id', ids.slice(i, i + 200)),
        'Lesen: BKA-Forderungen',
      ) as { mietvertrag_id: string }[] | null;
      for (const z of teil ?? []) vorhanden.add(z.mietvertrag_id);
    }
    const plan = planeBkaForderungen(kandidaten, jahr, vorhanden, ctx.stichtag);
    const ausgabe = {
      kosten_umlagefaehig: cent(r.gesamtkostenUmlagefaehig),
      eintragen: plan.eintragen.map((x) => ({
        mietvertrag_id: x.kandidat.mietvertragId,
        mieter: x.kandidat.name,
        art: x.betrag > 0 ? 'Nachzahlung' : 'Guthaben',
        betrag: x.betrag,
        saldo_laut_abrechnung: x.kandidat.saldo,
        begrenzt_auf_mitteilung: x.begrenzt,
      })),
      uebersprungen: plan.uebersprungen.map((u) => ({
        mietvertrag_id: u.kandidat.mietvertragId,
        mieter: u.kandidat.name,
        saldo: u.kandidat.saldo,
        grund: u.grund,
        text: uebersprungGrundText(u.grund, jahr),
      })),
    };
    if (e.nur_vorschau === true || plan.eintragen.length === 0) return { ok: true, eingetragen: 0, vorschau: e.nur_vorschau === true, ...ausgabe };

    // Zwei gleichzeitige Aufrufe hält der Index mietforderungen_bka_je_jahr (UNIQUE mietvertrag_id, sollmonat für BKA) auf
    const zeilen = plan.eintragen.map((x) => ({ mietvertrag_id: x.kandidat.mietvertragId, sollmonat: `${jahr}-12-01`, sollbetrag: x.betrag, typ: 'BKA' }));
    const { data, error } = await ctx.db.from('mietforderungen').insert(zeilen).select('id');
    if (error) throw schreibfehler(error, 'BKA-Forderungen eintragen');
    if ((data?.length ?? 0) !== zeilen.length) throw new Fachfehler('BKA-Forderungen eintragen: Keine Berechtigung.');
    return { ok: true, eingetragen: zeilen.length, forderung_ids: (data as { id: string }[]).map((z) => z.id), ...ausgabe };
  },
};

// ---------- Zugang per Post oder Bote ----------

const bkaZugangBestaetigen: Werkzeug = {
  name: 'bka_zugang_bestaetigen',
  titel: 'Zugang der Betriebskostenabrechnung bestätigen',
  beschreibung:
    'Bestätigt, an welchem Tag die zuletzt in der App erstellte Betriebskostenabrechnung eines Vertrags dem Mieter per ' +
    'Post oder Bote zugegangen ist (wie „Zugang bestätigen“ in der App). Erst damit gilt sie als mitgeteilt; für die ' +
    'Frist (§ 556 Abs. 3 BGB) zählt der Zugang, nicht der Versand. Nicht in der Zukunft, nicht vor Ende des ' +
    'Abrechnungsjahres. Lässt sich danach nicht zurücknehmen oder vorverlegen — nur nach Rückfrage.',
  eingabe: objekt({
    mietvertrag_id: ID('Mietvertrag'),
    jahr: JAHR('Abrechnungsjahr'),
    zugestellt_am: DATUM_FELD('Tag des Zugangs (Einwurf, Übergabe durch Boten) — nicht der Tag des Versands'),
    erneuter_versand: { type: 'boolean', description: 'Nur wenn ein Zugang schon bestätigt ist und die Abrechnung erneut zuging (z. B. geändert): späteres Datum als neue Mitteilung' },
  }, ['mietvertrag_id', 'jahr', 'zugestellt_am']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const jahr = e.jahr as number;
    const tag = e.zugestellt_am as string;
    if (tag > ctx.heute) throw new Fachfehler('Der Zugang kann nicht in der Zukunft liegen.');
    if (tag < `${jahr + 1}-01-01`) throw new Fachfehler('Der Zugang muss nach dem Ende des Abrechnungsjahres liegen.');
    const zeile = ergebnis<{ id: string; saldo: number | string | null; pdf_erstellt_am: string | null; post_zugestellt_am: string | null; erstmals_mitgeteilt_am: string | null } | null>(
      await ctx.db.from('nebenkosten_abrechnungen')
        .select('id, saldo, pdf_erstellt_am, post_zugestellt_am, erstmals_mitgeteilt_am')
        .eq('mietvertrag_id', e.mietvertrag_id).eq('abrechnungsjahr', jahr).maybeSingle(),
      'Lesen: Abrechnung',
    );
    if (!zeile) throw new Fachfehler('Zu diesem Vertrag ist für das Jahr noch keine Abrechnung erstellt (das PDF entsteht in der App).');
    if (!zeile.pdf_erstellt_am) throw new Fachfehler('Ohne erstelltes PDF gibt es keinen Postversand zu bestätigen.');
    if (zeile.post_zugestellt_am === tag) {
      return { ok: true, unveraendert: true, abrechnung_id: zeile.id, zugestellt_am: tag, saldo: Number(zeile.saldo ?? 0) };
    }
    if (zeile.post_zugestellt_am && tag < zeile.post_zugestellt_am) {
      throw new Fachfehler(`Der Zugang ist schon zum ${zeile.post_zugestellt_am} bestätigt und lässt sich nicht vorverlegen.`);
    }
    // Ein späteres Datum lässt der Trigger als neue Mitteilung zu (erneuter Versand einer geänderten Abrechnung) — aus
    // Claude nur ausdrücklich, damit kein Tippfehler den bestätigten Zugang überschreibt (Review 04.12.2026)
    if (zeile.post_zugestellt_am && e.erneuter_versand !== true) {
      throw new Fachfehler(
        `Der Zugang ist schon zum ${zeile.post_zugestellt_am} bestätigt. Ein späteres Datum nur, wenn die Abrechnung erneut ` +
        'zugegangen ist (erneuter_versand: true); die erste Mitteilung bleibt für die Frist maßgeblich.',
      );
    }
    // NebenkostenZugangDialog.tsx (bestaetigen); der Trigger nebenkosten_abrechnung_mitteilung_merken prüft dieselben
    // Regeln und merkt den rechtzeitig mitgeteilten Saldo
    const { data, error } = await ctx.db.from('nebenkosten_abrechnungen').update({ post_zugestellt_am: tag }).eq('id', zeile.id)
      .select('erstmals_mitgeteilt_am, fristgerechter_saldo');
    if (error) throw schreibfehler(error, 'Zugang bestätigen');
    if (!data || data.length === 0) throw new Fachfehler('Zugang bestätigen: Keine Berechtigung.');
    const nachher = data[0] as { erstmals_mitgeteilt_am: string | null; fristgerechter_saldo: number | string | null };
    return {
      ok: true,
      abrechnung_id: zeile.id,
      zugestellt_am: tag,
      saldo: Number(zeile.saldo ?? 0),
      // Für die Frist zählt, was die Datenbank sich gemerkt hat (früheste Mitteilung, zuletzt rechtzeitig mitgeteilter
      // Saldo) — nicht dieser Aufruf allein
      dieser_zugang_rechtzeitig: tag <= `${jahr + 1}-12-31`,
      erstmals_mitgeteilt_am: nachher.erstmals_mitgeteilt_am,
      frist_ende: fristEndeText(jahr),
      fristgerechter_saldo: nachher.fristgerechter_saldo === null ? null : Number(nachher.fristgerechter_saldo),
      vorher: { post_zugestellt_am: zeile.post_zugestellt_am, erstmals_mitgeteilt_am: zeile.erstmals_mitgeteilt_am },
    };
  },
};

export const NEBENKOSTEN_SCHREIBEN: readonly Werkzeug[] = [
  kostenpositionAnlegen,
  kostenpositionAendern,
  kostenpositionLoeschen,
  kostenartAufteilen,
  verteilerschluesselSetzen,
  verbrauchErfassen,
  vorauszahlungFeststellen,
  bkaForderungenEintragen,
  bkaZugangBestaetigen,
];
