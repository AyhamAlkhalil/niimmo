import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useActivityLog } from "@/hooks/useActivityLog";
import { format } from "date-fns";
import { erhoehungsMeldung, mieterhoehungAlsVorgangAnlegen } from "@/utils/mieterhoehungVorgang";
import { vereinbarteMieterhoehungKey } from "@/hooks/useVereinbarteMieterhoehung";
import { getVertragsende, istVergangenerTag, mietendeFelder, statusNachMietende } from "@/utils/contractUtils";
import {
  VERTRAG_ZAEHLER_FELDER,
  geaenderteZaehlernummern,
  geaenderteZaehlerstaende,
  istVertragZaehlerFeld,
  zaehlerFeldBezeichnung,
  zaehlerstandHistorienZeilen,
  type VertragDatumsangaben,
  type VertragZaehlerEinheit,
  type ZaehlerstandAenderungen,
  geleerteZaehlerstaende,
} from "@/utils/vertragZaehlerstaende";
import { zaehlerAnsichtenAktualisieren } from "@/lib/zaehlerAblesung";
import { geaenderteKaution, kautionFeldBezeichnung, leseKautionsbetrag } from "@/utils/vertragKaution";
import { geaenderteMietbetraege, mietFeldBezeichnung, mietfeldVorbelegung } from "@/utils/vertragMiete";
import { EURO_BETRAG_HINWEIS, leseEuroBetrag } from "@/utils/euroBetrag";
import { istPlausiblesDatum } from "@/utils/pdf/briefLayout";
import { erhoehungsMonat, monateVorErhoehung, type MonatVorErhoehung } from "@/utils/monateVorErhoehung";
import type { KontoForderung } from "@/utils/rueckstandsberechnung";
import type { Database } from "@/integrations/supabase/types";

type Mietvertrag = Database["public"]["Tables"]["mietvertrag"]["Row"];
type Einheit = Database["public"]["Tables"]["einheiten"]["Row"];
type Mieter = Database["public"]["Tables"]["mieter"]["Row"];

interface UseMietvertragMutationsProps {
  vertragId: string;
  vertrag: Mietvertrag | null;
  einheitData: Einheit | null;
  mieter: Mieter[] | undefined;
  /** Forderungen des Vertrags, für den Hinweis auf Monate vor der letzten Mieterhöhung */
  forderungen?: readonly KontoForderung[];
}

export function useMietvertragMutations({ vertragId, vertrag, einheitData, mieter, forderungen }: UseMietvertragMutationsProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { logActivity } = useActivityLog();

  // Per-field editing state
  const [editingKaution, setEditingKaution] = useState<'soll' | 'ist' | null>(null);
  const [editingMietvertrag, setEditingMietvertrag] = useState<'kaltmiete' | 'betriebskosten' | 'neue_anschrift' | 'ruecklastschrift_gebuehr' | 'start_datum' | 'ende_datum' | 'anzahl_personen' | 'mahnstufe' | null>(null);
  const [editingMeter, setEditingMeter] = useState<string | null>(null);
  const [editingMeterNumber, setEditingMeterNumber] = useState<string | null>(null);

  // Global edit mode state
  const [isGlobalEditMode, setIsGlobalEditMode] = useState(false);
  const [editedValues, setEditedValues] = useState<Record<string, unknown>>({});

  // Rent increase confirmation state
  const [showRentIncreaseConfirm, setShowRentIncreaseConfirm] = useState(false);
  const [pendingKaltmieteValue, setPendingKaltmieteValue] = useState<number | null>(null);
  const [pendingGlobalUpdates, setPendingGlobalUpdates] = useState<Partial<Mietvertrag> | null>(null);

  // Monate vor der letzten Mieterhöhung (02.11.2026, Kunde: „kurz hinweisen und dem User die Wahl lassen“): Trifft eine
  // Änderung von Beginn oder Ende solche Monate, fragt der Dialog, ob sie angepasst werden. Die Wahl gilt für das eine
  // Speichern; unverändert speichert über die RPC mietvertrag_speichern, sonst wie gewohnt.
  const [vormonateFrage, setVormonateFrage] = useState<{
    monate: MonatVorErhoehung[];
    erhoehungAb: string | null;
    fortsetzen: (anpassen: boolean) => Promise<void>;
  } | null>(null);
  const vormonateAnpassen = useRef(true);

  // Dialog visibility state
  const [showCreateForderungModal, setShowCreateForderungModal] = useState(false);
  const [showTerminationDialog, setShowTerminationDialog] = useState(false);
  const [showMahnungModal, setShowMahnungModal] = useState(false);

  // Objektansicht (ImmobilienDetail): Die Einheitskarten hängen an ['mietvertrag-detail', immobilieId, …],
  // der Objektkopf an ['alle-mietvertrag-immobilie', immobilieId]. Bis zum 28.10.2026 stand hier überall
  // der nirgends vergebene Schlüssel 'immobilie-detail' — die Objektansicht blieb nach dem Speichern alt.
  const invalidateObjektansicht = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail'] }),
    queryClient.invalidateQueries({ queryKey: ['alle-mietvertrag-immobilie'] }),
  ]);

  /** Schreibt Felder des Vertrags; nach der Wahl „unverändert lassen“ über die RPC, die die Vormonate auslässt */
  const speichereVertrag = async (aenderungen: Partial<Mietvertrag>) => {
    const anpassen = vormonateAnpassen.current;
    vormonateAnpassen.current = true;
    if (anpassen) return supabase.from('mietvertrag').update(aenderungen).eq('id', vertragId);
    return supabase.rpc('mietvertrag_speichern', {
      p_id: vertragId,
      p_aenderungen: aenderungen as unknown as Database["public"]["Functions"]["mietvertrag_speichern"]["Args"]["p_aenderungen"],
      p_vor_erhoehung_anpassen: false,
    });
  };

  /** Fragt nach, wenn die neue Laufzeit Monate vor der letzten Mieterhöhung träfe; sonst gleich weiter */
  const mitVormonatenWeiter = async (
    neu: { start_datum: string | null; ende_datum: string | null; kuendigungsdatum?: string | null },
    weiter: () => Promise<void>
  ) => {
    const monate = monateVorErhoehung(vertrag, neu, forderungen ?? []);
    if (monate.length === 0) {
      vormonateAnpassen.current = true;
      await weiter();
      return;
    }
    setVormonateFrage({
      monate,
      erhoehungAb: erhoehungsMonat(vertrag?.letzte_mieterhoehung_am),
      fortsetzen: async (anpassen) => {
        vormonateAnpassen.current = anpassen;
        try {
          await weiter();
        } catch (error) {
          vormonateAnpassen.current = true;
          toast({ title: "Fehler", description: "Die Änderungen konnten nicht gespeichert werden.", variant: "destructive" });
        }
      },
    });
  };

  const handleVormonateWahl = async (anpassen: boolean) => {
    const frage = vormonateFrage;
    setVormonateFrage(null);
    if (frage) await frage.fortsetzen(anpassen);
  };
  const handleVormonateAbbrechen = () => setVormonateFrage(null);

  const invalidateAll = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] }),
    invalidateObjektansicht(),
    queryClient.invalidateQueries({ queryKey: ['immobilien'] }),
    queryClient.invalidateQueries({ queryKey: ['einheiten'] }),
    queryClient.invalidateQueries({ queryKey: ['rueckstaende'] }),
  ]);

  // Helper to save a numeric field on mietvertrag. Eine Mieterhöhung läuft seit dem 29.10.2026 als Vorgang
  // (mieterhoehungVereinbaren), hier nur Korrekturen: Sie gelten sofort, ohne Erhöhungsdatum.
  const saveNumericField = async (field: string, numericValue: number) => {
    try {
      const altWert = vertrag ? Number(vertrag[field as keyof Mietvertrag] ?? 0) : undefined;
      const updateData: Partial<Mietvertrag> = { [field]: numericValue };

      const { error } = await supabase.from('mietvertrag').update(updateData).eq('id', vertragId);
      if (error) throw error;

      const mieterName = mieter?.map(m => `${m.vorname} ${m.nachname}`.trim()).join(', ') || undefined;
      const fieldName = field === 'kaltmiete' ? 'Kaltmiete' : field === 'betriebskosten' ? 'Betriebskosten' : 'Rücklastschrift-Gebühr';
      toast({ title: "Aktualisiert", description: `${fieldName} wurde erfolgreich aktualisiert.` });
      logActivity('mietvertrag_geaendert', 'mietvertrag', vertragId, { feld: field, altWert, neuerWert: numericValue, mieter: mieterName });

      setEditingMietvertrag(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] }),
        invalidateObjektansicht(),
        queryClient.invalidateQueries({ queryKey: ['immobilien'] }),
        queryClient.invalidateQueries({ queryKey: ['einheiten'] }),
        queryClient.invalidateQueries({ queryKey: ['all-mietvertraege'] }),
        // Der Trigger update_forderungen_on_rent_change passt die Forderungen an (28.10.2026)
        queryClient.invalidateQueries({ queryKey: ['mietforderungen', vertragId] }),
        queryClient.invalidateQueries({ queryKey: ['rueckstaende'] }),
      ]);
    } catch (error) {
      toast({ title: "Fehler", description: "Änderung konnte nicht gespeichert werden.", variant: "destructive" });
    }
  };

  const handleEditMietvertrag = async (field: 'kaltmiete' | 'betriebskosten' | 'neue_anschrift' | 'ruecklastschrift_gebuehr' | 'start_datum' | 'ende_datum' | 'anzahl_personen' | 'mahnstufe', value: string) => {
    try {
      // Handle mahnstufe
      // Die Mahnstufe darf hier nur gesenkt werden. Erhöht wird sie ausschliesslich
      // beim tatsaechlichen Mahnungsversand (Edge Function send-mahnung).
      if (field === 'mahnstufe') {
        const numValue = parseInt(value, 10);
        if (isNaN(numValue) || numValue < 0 || numValue > 3) {
          toast({ title: "Fehler", description: "Mahnstufe muss zwischen 0 und 3 liegen.", variant: "destructive" });
          return;
        }
        const aktuelleStufe = Number(vertrag?.mahnstufe || 0);
        if (numValue > aktuelleStufe) {
          toast({
            title: "Erhöhen nicht möglich",
            description: `Die Mahnstufe kann nur zurückgesetzt werden (aktuell ${aktuelleStufe}). Sie steigt automatisch, sobald eine Mahnung versendet wird.`,
            variant: "destructive",
          });
          return;
        }
        const { error } = await supabase.from('mietvertrag').update({ mahnstufe: numValue }).eq('id', vertragId);
        if (error) throw error;
        toast({ title: "✅ Mahnstufe zurückgesetzt", description: `Mahnstufe wurde von ${aktuelleStufe} auf ${numValue} gesetzt.` });
        setEditingMietvertrag(null);
        await queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] });
        await invalidateObjektansicht();
        return;
      }

      // Handle anzahl_personen
      if (field === 'anzahl_personen') {
        const numValue = value && value.trim() !== '' ? parseInt(value) : null;
        const { error } = await supabase.from('mietvertrag').update({ anzahl_personen: numValue }).eq('id', vertragId);
        if (error) throw error;
        toast({ title: "✅ Personenanzahl aktualisiert", description: numValue !== null ? `Personenanzahl wurde auf ${numValue} gesetzt.` : "Personenanzahl wurde entfernt." });
        setEditingMietvertrag(null);
        await queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] });
        await invalidateObjektansicht();
        return;
      }

      // Handle ende_datum
      if (field === 'ende_datum') {
        const newEndForDb = value && value.trim() !== '' ? value : null;
        if (newEndForDb && vertrag.start_datum) {
          if (new Date(newEndForDb) < new Date(vertrag.start_datum)) {
            toast({ title: "Ungültiges Datum", description: "Das Mietende kann nicht vor dem Mietbeginn liegen.", variant: "destructive" });
            return;
          }
        }
        const felder = mietendeFelder(newEndForDb, vertrag);
        if ('fehler' in felder) {
          toast({ title: "Mietende fehlt", description: felder.fehler, variant: "destructive" });
          return;
        }
        if (vertrag?.einheit_id && vertrag.start_datum) {
          const { bestaetigeUeberschneidung } = await import("@/utils/contractOverlapValidation");
          const ende = getVertragsende({ ende_datum: newEndForDb, kuendigungsdatum: vertrag.kuendigungsdatum });
          if (!(await bestaetigeUeberschneidung(vertrag.einheit_id, vertrag.start_datum, ende, vertragId))) return;
        }
        const isPast = istVergangenerTag(newEndForDb);
        const neuesKuendigungsdatum = 'kuendigungsdatum' in felder ? felder.kuendigungsdatum : vertrag.kuendigungsdatum;
        const neuerStatus = statusNachMietende(vertrag.status, getVertragsende(vertrag), newEndForDb, neuesKuendigungsdatum);
        await mitVormonatenWeiter({ start_datum: vertrag.start_datum, ende_datum: felder.ende_datum, kuendigungsdatum: neuesKuendigungsdatum }, async () => {
          const { error } = await speichereVertrag({ ...felder, ...(neuerStatus ? { status: neuerStatus } : {}) });
          if (error) throw error;
          toast({ title: "✅ Mietende aktualisiert", description: newEndForDb ? `Mietende wurde auf ${new Date(newEndForDb).toLocaleDateString('de-DE')} gesetzt.${isPast ? ' Vertrag wird als beendet behandelt.' : ''}` : "Mietvertrag wurde auf unbefristet gesetzt." });
          setEditingMietvertrag(null);
          await queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] });
          await queryClient.invalidateQueries({ queryKey: ['mietforderungen', vertragId] });
          await invalidateObjektansicht();
        });
        return;
      }

      // Handle start_datum
      if (field === 'start_datum') {
        // Wie in der Gesamtbearbeitung: kein leerer oder halber Mietbeginn (28.10.2026)
        if (!istPlausiblesDatum(value)) {
          toast({ title: "Mietbeginn fehlt", description: "Bitte einen vollständigen Mietbeginn eintragen.", variant: "destructive" });
          return;
        }
        if (!vertrag?.einheit_id) {
          toast({ title: "Fehler", description: "Einheit-ID nicht gefunden.", variant: "destructive" });
          return;
        }
        const { bestaetigeUeberschneidung } = await import('@/utils/contractOverlapValidation');
        if (!(await bestaetigeUeberschneidung(vertrag.einheit_id, value, getVertragsende(vertrag), vertragId))) return;
        await mitVormonatenWeiter({ start_datum: value, ende_datum: vertrag.ende_datum, kuendigungsdatum: vertrag.kuendigungsdatum }, async () => {
          const { error } = await speichereVertrag({ start_datum: value });
          if (error) throw error;
          toast({ title: "✅ Startdatum aktualisiert", description: "Startdatum wurde erfolgreich aktualisiert." });
          setEditingMietvertrag(null);
          await queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] });
          await queryClient.invalidateQueries({ queryKey: ['mietforderungen', vertragId] });
          await invalidateObjektansicht();
        });
        return;
      }

      // Handle neue_anschrift
      if (field === 'neue_anschrift') {
        const { error } = await supabase.from('mietvertrag').update({ [field]: value.trim() }).eq('id', vertragId);
        if (error) throw error;
        toast({ title: "Aktualisiert", description: "Neue Anschrift wurde erfolgreich aktualisiert." });
        setEditingMietvertrag(null);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] }),
          invalidateObjektansicht(),
          queryClient.invalidateQueries({ queryKey: ['immobilien'] }),
        ]);
        return;
      }

      // Handle numeric fields (kaltmiete, betriebskosten, ruecklastschrift_gebuehr)
      // Abnahmeprüfung 30.11.2026 (3.4): parseFloat las „1.200“ still als 1,20 €. Ein mehrdeutiger Betrag wird
      // abgelehnt statt geraten, wie in der Gesamtbearbeitung; ein leeres Feld ist hier kein Betrag.
      const numericValue = leseEuroBetrag(value);
      if (numericValue === undefined) {
        toast({ title: "Betrag prüfen", description: EURO_BETRAG_HINWEIS, variant: "destructive" });
        return;
      }
      if (numericValue === null) {
        toast({ title: "Fehler", description: "Bitte geben Sie einen gültigen Betrag ein.", variant: "destructive" });
        return;
      }
      const oldKaltmiete = Number(vertrag?.kaltmiete || 0);
      if (field === 'kaltmiete' && numericValue !== oldKaltmiete) {
        setPendingKaltmieteValue(numericValue);
        setShowRentIncreaseConfirm(true);
        return;
      }
      await saveNumericField(field, numericValue);
    } catch (error) {
      const fieldName = field === 'kaltmiete' ? 'Kaltmiete' : field === 'betriebskosten' ? 'Betriebskosten' : field === 'neue_anschrift' ? 'Neue Anschrift' : 'Rücklastschrift-Gebühr';
      toast({ title: "Fehler", description: `${fieldName} konnte nicht aktualisiert werden.`, variant: "destructive" });
    }
  };

  /**
   * Bestätigung einer geänderten Kaltmiete: `giltAb` null ist eine Korrektur (gilt sofort, ohne Erhöhungsdatum),
   * sonst eine Mieterhöhung als Vorgang ab diesem Monatsersten (Kundenentscheidung 29.10.2026). Die Vertragsmiete
   * schreibt dann nicht der Dialog, sondern die Datenbank: rückwirkend sofort (mieterhoehung_zustimmen samt der schon
   * angelegten Monatsmiete), sonst der Nachtlauf am Wirksamkeitstag. Übrige Änderungen werden normal gespeichert.
   */
  const handleRentIncreaseConfirm = async (giltAb: string | null) => {
    if (giltAb === null) {
      if (pendingGlobalUpdates) {
        await finishGlobalSave({ ...pendingGlobalUpdates });
        setPendingGlobalUpdates(null);
      } else if (pendingKaltmieteValue !== null) {
        await saveNumericField('kaltmiete', pendingKaltmieteValue);
      }
    } else {
      await mieterhoehungVereinbaren(giltAb);
    }
    // Ohne weiteres Speichern (nur der Vorgang) bliebe die Wahl zu den Vormonaten sonst für das nächste stehen
    vormonateAnpassen.current = true;
    setShowRentIncreaseConfirm(false);
    setPendingKaltmieteValue(null);
  };

  const mieterhoehungVereinbaren = async (giltAb: string) => {
    const alteKaltmiete = Number(vertrag?.kaltmiete || 0);
    const alteBetriebskosten = Number(vertrag?.betriebskosten || 0);
    const neueKaltmiete = pendingKaltmieteValue ?? alteKaltmiete;
    const neueBetriebskosten = pendingGlobalUpdates?.betriebskosten != null
      ? Number(pendingGlobalUpdates.betriebskosten)
      : alteBetriebskosten;
    if (!(neueKaltmiete > alteKaltmiete)) {
      toast({ title: "Keine Mieterhöhung", description: "Die Kaltmiete sinkt oder bleibt gleich — das ist eine Korrektur.", variant: "destructive" });
      return;
    }
    // Die Miete geht in den Vorgang, alles andere aus der Gesamtbearbeitung wird wie gewohnt gespeichert
    if (pendingGlobalUpdates) {
      const { kaltmiete: _kaltmiete, betriebskosten: _betriebskosten, ...uebrige } = pendingGlobalUpdates;
      if (Object.keys(uebrige).length > 0) {
        await finishGlobalSave(uebrige);
      } else {
        setIsGlobalEditMode(false);
        setEditedValues({});
      }
      setPendingGlobalUpdates(null);
    }
    const ergebnis = await mieterhoehungAlsVorgangAnlegen({
      mietvertragId: vertragId, alteKaltmiete, alteBetriebskosten, neueKaltmiete, neueBetriebskosten, giltAb,
    });
    if (!ergebnis.ok) {
      toast({ title: "Mieterhöhung nicht erfasst", description: ergebnis.meldung, variant: "destructive" });
      return;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: vereinbarteMieterhoehungKey(vertragId) }),
      queryClient.invalidateQueries({ queryKey: ['rent-increase-eligibility'] }),
      invalidateAll(),
      queryClient.invalidateQueries({ queryKey: ['mietforderungen', vertragId] }),
    ]);
    toast(erhoehungsMeldung(ergebnis, giltAb, neueKaltmiete));
    logActivity('mieterhoehung_dokumentiert', 'mietvertrag', vertragId, {
      altKaltmiete: alteKaltmiete, neueKaltmiete, giltAb,
      mieter: mieter?.map(m => `${m.vorname} ${m.nachname}`.trim()).join(', ') || undefined,
    });
  };

  const handleEditKaution = async (field: 'soll' | 'ist', value: string) => {
    try {
      // Leer heißt „nicht erfasst" (null), nicht 0 -- wie bei den Zählerständen
      const numericValue = leseKautionsbetrag(value);
      if (numericValue === undefined) {
        toast({ title: "Fehler", description: "Bitte geben Sie einen gültigen Betrag ein oder leeren Sie das Feld.", variant: "destructive" });
        return;
      }
      // Das Ist rechnet seit 28.10.2026 die Datenbank (Grundwert + Kautionsbuchungen); von Hand wird
      // nur der Anteil gepflegt, der außerhalb des Kontos einging (vertragKaution.ts)
      const updateData = field === 'soll' ? { kaution_betrag: numericValue } : { kaution_ist_grundwert: numericValue };
      const { error } = await supabase.from('mietvertrag').update(updateData).eq('id', vertragId);
      if (error) throw error;
      toast({ title: "Aktualisiert", description: `Kaution ${field === 'soll' ? 'Soll' : 'Ist'} wurde erfolgreich aktualisiert.` });
      // kaution_ist_grundwert kennt types.ts erst nach Migration 20261028145000 (dann neu erzeugen und den Cast streichen)
      const altKautionWert = (field === 'soll' ? vertrag?.kaution_betrag : (vertrag as { kaution_ist_grundwert?: number | null } | undefined)?.kaution_ist_grundwert) ?? null;
      const mieterNameKaution = mieter?.map(m => `${m.vorname} ${m.nachname}`.trim()).join(', ') || undefined;
      logActivity('kaution_geaendert', 'mietvertrag', vertragId, { feld: field, altWert: altKautionWert, neuerWert: numericValue, mieter: mieterNameKaution });
      setEditingKaution(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] }),
        invalidateObjektansicht(),
        queryClient.invalidateQueries({ queryKey: ['immobilien'] }),
      ]);
    } catch (error) {
      toast({ title: "Fehler", description: "Kaution konnte nicht aktualisiert werden.", variant: "destructive" });
    }
  };

  // Historienzeilen zu geänderten Zählerständen. Liefert false, wenn das Einfügen scheiterte --
  // der Vertrag ist dann schon gespeichert, nur die Historie fehlt. Der Aufrufer meldet das im
  // Abschluss-Toast, weil die App nur einen Toast zugleich zeigt (TOAST_LIMIT = 1).
  const schreibeZaehlerHistorie = async (
    aenderungen: ZaehlerstandAenderungen,
    vertragNachher: VertragDatumsangaben | null,
    einheitNachher: VertragZaehlerEinheit | null = einheitData
  ): Promise<boolean> => {
    if (!einheitNachher?.id) return true;
    // Geleerte Stände: die Ablesung dieses Vertrags entfernen (geleerteZaehlerstaende, 26.11.2026)
    for (const geleert of geleerteZaehlerstaende(aenderungen)) {
      const { error: loeschFehler } = await supabase
        .from('zaehlerstand_historie')
        .delete()
        .eq('einheit_id', einheitNachher.id)
        .eq('zaehler_typ', geleert.zaehler_typ)
        .eq('quelle', geleert.quelle)
        .eq('mietvertrag_id', vertragId);
      if (loeschFehler) return false;
    }
    const zeilen = zaehlerstandHistorienZeilen(aenderungen, vertragNachher, einheitNachher, format(new Date(), 'yyyy-MM-dd'), vertragId);
    // Die Zählerliste zeigt die jüngste Ablesung; die Datenbank zieht sie nach (Migration 20261126100000)
    if (zeilen.length === 0) {
      await zaehlerAnsichtenAktualisieren(queryClient);
      return true;
    }
    // Eine zweite Korrektur desselben Felds aktualisiert ihre Zeile: Zwei Zeilen
    // am selben Tag machten es zum Zufall, welche die Übergabe als Vergleich nimmt
    for (const zeile of zeilen) {
      const { data: vorhanden, error: leseFehler } = await supabase
        .from('zaehlerstand_historie')
        .select('id')
        .eq('einheit_id', zeile.einheit_id)
        .eq('zaehler_typ', zeile.zaehler_typ)
        .eq('quelle', zeile.quelle)
        .eq('datum', zeile.datum)
        .eq('mietvertrag_id', vertragId)
        .limit(1);
      if (leseFehler) return false;
      const { error: histError } = vorhanden && vorhanden.length > 0
        ? await supabase
            .from('zaehlerstand_historie')
            // Eine fehlende Nummer an der Einheit löscht nicht die der Zeile
            .update(zeile.zaehler_nummer ? { stand: zeile.stand, zaehler_nummer: zeile.zaehler_nummer } : { stand: zeile.stand })
            .eq('id', vorhanden[0].id)
        : await supabase.from('zaehlerstand_historie').insert(zeile);
      if (histError) return false;
    }
    await zaehlerAnsichtenAktualisieren(queryClient);
    return true;
  };

  const HISTORIE_FEHLT_TOAST = {
    title: "Gespeichert, Historie unvollständig",
    description: "Die Änderungen sind gespeichert, die Zählerhistorie konnte aber nicht ergänzt werden.",
    variant: "destructive" as const,
  };

  const handleEditMeter = async (field: string, value: string) => {
    try {
      // Leer heißt „nicht erfasst" (null), nicht 0 -- bis 23.10.2026 wurde jeder Stand
      // mit parseFloat gelesen und landete samt Historienzeile vom heutigen Tag im Vertrag.
      const { aenderungen, ungueltig } = geaenderteZaehlerstaende(vertrag, { [field]: value });
      if (!istVertragZaehlerFeld(field) || ungueltig.length > 0) {
        toast({ title: "Fehler", description: "Bitte geben Sie einen gültigen Zählerstand ein oder leeren Sie das Feld.", variant: "destructive" });
        return;
      }
      if (!(field in aenderungen)) {
        setEditingMeter(null);
        return;
      }
      const neuerStand = aenderungen[field] ?? null;
      const { error } = await supabase.from('mietvertrag').update({ [field]: neuerStand }).eq('id', vertragId);
      if (error) throw error;

      const historieOk = await schreibeZaehlerHistorie(aenderungen, vertrag);

      toast(historieOk
        ? { title: "Aktualisiert", description: neuerStand === null ? "Zählerstand wurde entfernt." : "Zählerstand wurde erfolgreich aktualisiert." }
        : HISTORIE_FEHLT_TOAST);
      setEditingMeter(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] }),
        invalidateObjektansicht(),
      ]);
    } catch (error) {
      toast({ title: "Fehler", description: "Zählerstand konnte nicht aktualisiert werden.", variant: "destructive" });
    }
  };

  const handleEditMeterNumber = async (field: string, value: string) => {
    try {
      if (!einheitData?.id) {
        toast({ title: "Fehler", description: "Einheit nicht gefunden.", variant: "destructive" });
        return;
      }
      // Leer heißt „nicht gesetzt" (null), nicht ''
      const { error } = await supabase.from('einheiten').update({ [field]: value.trim() || null }).eq('id', einheitData.id);
      if (error) throw error;
      toast({ title: "Aktualisiert", description: "Zählernummer wurde erfolgreich aktualisiert." });
      setEditingMeterNumber(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] }),
        queryClient.invalidateQueries({ queryKey: ['einheit-detail', einheitData.id] }),
        invalidateObjektansicht(),
        queryClient.invalidateQueries({ queryKey: ['einheiten'] }),
      ]);
    } catch (error) {
      toast({ title: "Fehler", description: "Zählernummer konnte nicht aktualisiert werden.", variant: "destructive" });
    }
  };

  const handleTerminationSuccess = () => {
    setShowTerminationDialog(false);
    invalidateAll();
    toast({ title: "Kündigung erfolgreich", description: "Der Mietvertrag wurde erfolgreich gekündigt." });
    const mieterNameKuendigung = mieter?.map(m => `${m.vorname} ${m.nachname}`.trim()).join(', ') || undefined;
    logActivity('kuendigung_durchgefuehrt', 'mietvertrag', vertragId, { mieter: mieterNameKuendigung, kuendigungsDatum: vertrag?.kuendigungsdatum ?? undefined });
  };

  // Global edit mode handlers
  const handleStartGlobalEdit = () => {
    const initialValues: Record<string, any> = {
      start_datum: vertrag?.start_datum || '',
      ende_datum: getVertragsende(vertrag) || '',
      // Bis 27.10.2026 `|| 0` bzw. `|| 7,50`: 0 € Gebühr wurde still zu 7,50 € (vertragMiete.ts)
      kaltmiete: mietfeldVorbelegung('kaltmiete', vertrag?.kaltmiete),
      betriebskosten: mietfeldVorbelegung('betriebskosten', vertrag?.betriebskosten),
      anzahl_personen: vertrag?.anzahl_personen ?? null,
      ruecklastschrift_gebuehr: mietfeldVorbelegung('ruecklastschrift_gebuehr', vertrag?.ruecklastschrift_gebuehr),
      neue_anschrift: vertrag?.neue_anschrift || '',
      bankkonto_mieter: vertrag?.bankkonto_mieter || '',
      // Bis 26.10.2026 `|| 0`: Eine leere Kaution wurde beim nächsten Speichern zu 0
      kaution_betrag: vertrag?.kaution_betrag ?? null,
      kaution_ist_grundwert: (vertrag as { kaution_ist_grundwert?: number | null } | undefined)?.kaution_ist_grundwert ?? null,
    };
    // Zählerstände mit dem geladenen Wert vorbelegen, leer bleibt null. Bis 23.10.2026 stand
    // hier `|| 0` -- jeder leere Stand wurde beim nächsten Speichern zu 0 (535 Historienzeilen).
    VERTRAG_ZAEHLER_FELDER.forEach((feld) => {
      initialValues[feld] = vertrag?.[feld] ?? null;
    });
    if (einheitData) {
      initialValues.kaltwasser_zaehler = einheitData.kaltwasser_zaehler || '';
      initialValues.warmwasser_zaehler = einheitData.warmwasser_zaehler || '';
      initialValues.strom_zaehler = einheitData.strom_zaehler || '';
      initialValues.gas_zaehler = einheitData.gas_zaehler || '';
      initialValues.qm = einheitData.qm ?? null;
      initialValues.soll_miete = einheitData.soll_miete ?? null;
    }
    if (mieter) {
      mieter.forEach((m) => {
        initialValues[`mieter_${m.id}_vorname`] = m.vorname || '';
        initialValues[`mieter_${m.id}_nachname`] = m.nachname || '';
        initialValues[`mieter_${m.id}_hauptmail`] = m.hauptmail || '';
        initialValues[`mieter_${m.id}_telnr`] = m.telnr || '';
        initialValues[`mieter_${m.id}_ausweisnummer`] = m.ausweisnummer || '';
      });
    }
    setEditedValues(initialValues);
    setIsGlobalEditMode(true);
  };

  const handleCancelGlobalEdit = () => {
    setEditedValues({});
    setIsGlobalEditMode(false);
  };

  const handleSaveGlobalEdit = async () => {
    try {
      const mietvertragUpdates: Partial<Mietvertrag> = {};
      const rawStart = (editedValues.start_datum ?? vertrag?.start_datum ?? '') as string;
      const rawEnd = (editedValues.ende_datum ?? getVertragsende(vertrag) ?? '') as string;
      const startForDb = rawStart && rawStart.trim() !== '' ? rawStart : null;
      const endForDb = rawEnd && rawEnd.trim() !== '' ? rawEnd : null;

      // Ein geleerter oder halb getippter Mietbeginn wurde bis zum 28.10.2026 still zu start_datum = null:
      // Die Sollstellung (start_datum <= current_date) übersprang den Vertrag, istLaufenderVertrag zählte
      // ihn weiter mit, und die Überschneidungsprüfung lief nicht. Wie beim Mietende (mietendeFelder)
      // wird das gemeldet statt gespeichert. Ein schon leer geladener Beginn, der leer bleibt, sperrt nicht.
      if (startForDb !== (vertrag?.start_datum || null) && !istPlausiblesDatum(startForDb)) {
        toast({ title: "Mietbeginn fehlt", description: "Der Mietbeginn darf nicht leer sein. Bitte ein vollständiges Datum eintragen.", variant: "destructive" });
        return;
      }

      // Soll-Miete der Einheit kommt als Rohtext; „1.200“ wurde bis zum 28.10.2026 zu 1,20 €
      if (editedValues.soll_miete !== undefined && leseEuroBetrag(editedValues.soll_miete) === undefined) {
        toast({ title: "Ungültiger Betrag", description: `SOLL-Miete: ${EURO_BETRAG_HINWEIS}`, variant: "destructive" });
        return;
      }

      // Validation: end date must not be before start date
      if (startForDb && endForDb && new Date(endForDb) < new Date(startForDb)) {
        toast({ title: "Ungültiges Datum", description: "Das Mietende kann nicht vor dem Mietbeginn liegen.", variant: "destructive" });
        return;
      }

      // Nur Zählerstände, die sich gegenüber dem geladenen Vertrag geändert haben
      const zaehler = geaenderteZaehlerstaende(vertrag, editedValues);
      if (zaehler.ungueltig.length > 0) {
        toast({ title: "Ungültiger Zählerstand", description: `Bitte prüfen: ${zaehler.ungueltig.map(zaehlerFeldBezeichnung).join(', ')}. Gültige Zahl eintragen oder Feld leeren.`, variant: "destructive" });
        return;
      }
      // Ebenso die Kaution: nur geänderte Felder, leer bleibt null
      const kaution = geaenderteKaution(vertrag, editedValues);
      if (kaution.ungueltig.length > 0) {
        toast({ title: "Ungültige Kaution", description: `Bitte prüfen: ${kaution.ungueltig.map(kautionFeldBezeichnung).join(', ')}. Gültigen Betrag eintragen oder Feld leeren.`, variant: "destructive" });
        return;
      }

      // Kaltmiete, Betriebskosten, Gebühr: nur geänderte Felder; ein geleerter Betrag wird
      // gemeldet statt als 0 gespeichert (bis 27.10.2026 senkte das still die Forderungen)
      const miete = geaenderteMietbetraege(vertrag, editedValues);
      if (miete.fehlend.length > 0) {
        toast({ title: "Betrag fehlt", description: `${miete.fehlend.map(mietFeldBezeichnung).join(', ')} darf nicht leer sein. Bitte einen Betrag eintragen (0, wenn wirklich nichts anfällt).`, variant: "destructive" });
        return;
      }
      if (miete.ungueltig.length > 0) {
        toast({ title: "Ungültiger Betrag", description: `Bitte prüfen: ${miete.ungueltig.map(mietFeldBezeichnung).join(', ')}.`, variant: "destructive" });
        return;
      }

      // Overlap check only if dates actually changed
      // Beide Seiten gleich normalisieren: Ein leeres Ende ist null, nicht '' -- sonst gilt bei
      // jedem unbefristeten Vertrag das Ende als geändert und die Prüfung läuft bei jedem Speichern.
      // Verglichen wird mit getVertragsende(), weil das Feld auch so vorbelegt wird.
      const startDatumChanged = startForDb !== (vertrag?.start_datum || null);
      const endDatumChanged = endForDb !== (getVertragsende(vertrag) || null);

      const endeFelder = mietendeFelder(endForDb, vertrag);
      if (endDatumChanged && 'fehler' in endeFelder) {
        toast({ title: "Mietende fehlt", description: endeFelder.fehler, variant: "destructive" });
        return;
      }

      if (vertrag?.einheit_id && startForDb && (startDatumChanged || endDatumChanged)) {
        const { bestaetigeUeberschneidung } = await import("@/utils/contractOverlapValidation");
        const ende = getVertragsende({ ende_datum: endForDb, kuendigungsdatum: vertrag.kuendigungsdatum });
        if (!(await bestaetigeUeberschneidung(vertrag.einheit_id, startForDb, ende, vertragId))) return;
      }

      const mietvertragFields = [
        'start_datum', 'ende_datum', 'anzahl_personen', 'neue_anschrift', 'bankkonto_mieter',
      ];

      mietvertragFields.forEach(field => {
        if (editedValues[field] !== undefined) {
          if (field === 'start_datum') { mietvertragUpdates.start_datum = startForDb; return; }
          if (field === 'ende_datum') {
            // Unverändert nichts schreiben -- sonst bekäme ein Altvertrag ohne ende_datum still eins.
            if (endDatumChanged && !('fehler' in endeFelder)) Object.assign(mietvertragUpdates, endeFelder);
            const neuerStatus = statusNachMietende(
              vertrag?.status,
              getVertragsende(vertrag),
              endForDb,
              !('fehler' in endeFelder) && 'kuendigungsdatum' in endeFelder ? endeFelder.kuendigungsdatum : vertrag?.kuendigungsdatum
            );
            if (neuerStatus) mietvertragUpdates.status = neuerStatus;
            return;
          }
          mietvertragUpdates[field] = editedValues[field];
        }
      });
      Object.assign(mietvertragUpdates, zaehler.aenderungen, kaution.aenderungen, miete.aenderungen);

      const weiter = async () => {
        // Check if kaltmiete changed
        if (miete.aenderungen.kaltmiete !== undefined) {
          setPendingGlobalUpdates(mietvertragUpdates);
          setPendingKaltmieteValue(miete.aenderungen.kaltmiete);
          setShowRentIncreaseConfirm(true);
          return;
        }
        await finishGlobalSave(mietvertragUpdates);
      };

      // Laufzeit geändert: erst die Frage nach Monaten vor der letzten Mieterhöhung, die Wahl gilt bis zum Speichern
      if (startDatumChanged || endDatumChanged) {
        const ende = endDatumChanged && !('fehler' in endeFelder)
          ? endeFelder
          : { ende_datum: vertrag?.ende_datum ?? null, kuendigungsdatum: vertrag?.kuendigungsdatum ?? null };
        await mitVormonatenWeiter({
          start_datum: startForDb,
          ende_datum: ende.ende_datum,
          kuendigungsdatum: 'kuendigungsdatum' in ende ? ende.kuendigungsdatum : vertrag?.kuendigungsdatum,
        }, weiter);
        return;
      }
      vormonateAnpassen.current = true;
      await weiter();
    } catch (error) {
      toast({ title: "Fehler", description: "Die Änderungen konnten nicht gespeichert werden.", variant: "destructive" });
    }
  };

  const finishGlobalSave = async (mietvertragUpdates: Partial<Mietvertrag>) => {
    try {
      if (Object.keys(mietvertragUpdates).length > 0) {
        const { error } = await speichereVertrag(mietvertragUpdates);
        if (error) throw error;
      } else {
        vormonateAnpassen.current = true;
      }

      // Zählernummern nur, wenn geändert -- bis 26.10.2026 wurde jede fehlende Nummer als '' zurückgeschrieben.
      // Die Einheit vor der Historie: Scheitert sie, steht keine Zeile mit einer Nummer, die die Einheit nicht hat.
      const nummern = geaenderteZaehlernummern(einheitData, editedValues);
      if (einheitData) {
        const einheitUpdates: Partial<Einheit> = { ...nummern };
        if (editedValues.qm !== undefined) einheitUpdates.qm = editedValues.qm as number | null;
        // Geprüft in handleSaveGlobalEdit; ein unlesbarer Wert wird nie geschrieben
        const sollMiete = editedValues.soll_miete !== undefined ? leseEuroBetrag(editedValues.soll_miete) : undefined;
        if (sollMiete !== undefined) einheitUpdates.soll_miete = sollMiete;
        if (Object.keys(einheitUpdates).length > 0) {
          const { error } = await supabase.from('einheiten').update(einheitUpdates).eq('id', einheitData.id);
          if (error) throw error;
        }
      }

      // Historie nur für die geänderten Zählerstände (mietvertragUpdates enthält seit 23.10.2026
      // keine unveränderten mehr). Datum nach dem gespeicherten Stand, falls Beginn/Ende mitgeändert wurden;
      // die Nummer nach der gespeicherten Einheit, damit ein Zählertausch die neue Nummer bekommt.
      const historieOk = await schreibeZaehlerHistorie(
        mietvertragUpdates,
        { ...vertrag, ...mietvertragUpdates },
        einheitData ? { ...einheitData, ...nummern } : null
      );

      // Update mieter data
      if (mieter) {
        for (const m of mieter) {
          const mieterUpdates: Partial<Mieter> = {};
          if (editedValues[`mieter_${m.id}_vorname`] !== undefined) mieterUpdates.vorname = editedValues[`mieter_${m.id}_vorname`] as string;
          if (editedValues[`mieter_${m.id}_nachname`] !== undefined) mieterUpdates.nachname = editedValues[`mieter_${m.id}_nachname`] as string;
          if (editedValues[`mieter_${m.id}_hauptmail`] !== undefined) mieterUpdates.hauptmail = editedValues[`mieter_${m.id}_hauptmail`] as string;
          if (editedValues[`mieter_${m.id}_telnr`] !== undefined) mieterUpdates.telnr = editedValues[`mieter_${m.id}_telnr`] as string;
          // Besprechung 12.11.2026 — leer heißt keine, nicht ""
          if (editedValues[`mieter_${m.id}_ausweisnummer`] !== undefined) {
            mieterUpdates.ausweisnummer = String(editedValues[`mieter_${m.id}_ausweisnummer`] ?? '').trim() || null;
          }
          if (Object.keys(mieterUpdates).length > 0) {
            const { error } = await supabase.from('mieter').update(mieterUpdates).eq('id', m.id);
            if (error) throw error;
          }
        }
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] }),
        // Nach einer Änderung von Kaltmiete oder Betriebskosten passt der Trigger die Forderungen an;
        // bis zum 28.10.2026 rechneten Detail und Mahnung danach mit dem alten Soll weiter
        queryClient.invalidateQueries({ queryKey: ['mietforderungen', vertragId] }),
        queryClient.invalidateQueries({ queryKey: ['mietvertrag-mieter-detail', vertragId] }),
        queryClient.invalidateQueries({ queryKey: ['einheit-detail', einheitData?.id] }),
        queryClient.invalidateQueries({ queryKey: ['rueckstaende'] }),
        invalidateObjektansicht(),
        queryClient.invalidateQueries({ queryKey: ['immobilien'] }),
        queryClient.invalidateQueries({ queryKey: ['einheiten'] }),
        queryClient.invalidateQueries({ queryKey: ['mietaufstellung-bank'] }),
        queryClient.invalidateQueries({ queryKey: ['all-mietvertraege'] }),
        queryClient.invalidateQueries({ queryKey: ['mietvertraege'] }),
        queryClient.invalidateQueries({ predicate: (query) => Array.isArray(query.queryKey) && query.queryKey[0] === 'mietvertrag-detail' }),
        queryClient.invalidateQueries({ queryKey: ['mieter'] }),
        queryClient.invalidateQueries({ queryKey: ['all-tenants'] }),
        queryClient.invalidateQueries({ predicate: (query) => Array.isArray(query.queryKey) && (query.queryKey[0] === 'mietvertrag-mieter' || query.queryKey[0] === 'mietvertrag-mieter-detail') }),
      ]);

      // Eine Mieterhöhung speichert seit dem 29.10.2026 mieterhoehungVereinbaren als Vorgang, nicht diese Funktion
      toast(historieOk ? { title: "Erfolgreich gespeichert", description: "Alle Änderungen wurden übernommen." } : HISTORIE_FEHLT_TOAST);

      const mieterNameGlobal = mieter?.map(m => `${m.vorname} ${m.nachname}`.trim()).join(', ') || undefined;
      const feldLabels: Record<string, string> = {
        kaltmiete: 'Kaltmiete', betriebskosten: 'Betriebskosten', start_datum: 'Startdatum',
        ende_datum: 'Mietende', kaution_betrag: 'Kaution Soll', kaution_ist_grundwert: 'Kaution Ist (von Hand)',
        anzahl_personen: 'Personenzahl', neue_anschrift: 'Neue Anschrift', ruecklastschrift_gebuehr: 'Rücklastschrift-Gebühr',
        bankkonto_mieter: 'Bankkonto',
      };
      const lesbareFelder = Object.keys(mietvertragUpdates)
        .filter(f => f !== 'letzte_mieterhoehung_am' && f !== 'status')
        .map(f => (istVertragZaehlerFeld(f) ? zaehlerFeldBezeichnung(f) : feldLabels[f] ?? f));
      logActivity(
        'mietvertrag_geaendert',
        'mietvertrag',
        vertragId,
        { geaenderteFelder: lesbareFelder, mieter: mieterNameGlobal }
      );

      setIsGlobalEditMode(false);
      setEditedValues({});
    } catch (error) {
      toast({ title: "Fehler", description: "Die Änderungen konnten nicht gespeichert werden.", variant: "destructive" });
    }
  };

  const handleUpdateEditedValue = (key: string, value: unknown) => {
    setEditedValues(prev => ({ ...prev, [key]: value }));
  };

  const handleRentIncreaseCancel = () => {
    vormonateAnpassen.current = true;
    setShowRentIncreaseConfirm(false);
    setPendingKaltmieteValue(null);
    setPendingGlobalUpdates(null);
    setEditingMietvertrag(null);
  };

  return {
    // Per-field editing
    editingKaution, setEditingKaution,
    editingMietvertrag, setEditingMietvertrag,
    editingMeter, setEditingMeter,
    editingMeterNumber, setEditingMeterNumber,

    // Global edit
    isGlobalEditMode, editedValues,
    handleStartGlobalEdit, handleCancelGlobalEdit, handleSaveGlobalEdit,
    handleUpdateEditedValue,

    // Mutations
    handleEditMietvertrag,
    handleEditKaution,
    handleEditMeter,
    handleEditMeterNumber,
    handleTerminationSuccess,

    // Rent increase confirmation
    showRentIncreaseConfirm, handleRentIncreaseConfirm, handleRentIncreaseCancel, pendingKaltmieteValue,

    // Monate vor der letzten Mieterhöhung (02.11.2026)
    vormonateFrage, handleVormonateWahl, handleVormonateAbbrechen,

    // Dialog visibility
    showCreateForderungModal, setShowCreateForderungModal,
    showTerminationDialog, setShowTerminationDialog,
    showMahnungModal, setShowMahnungModal,
  };
}
