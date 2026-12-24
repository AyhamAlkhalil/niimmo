import React, { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  Loader2,
  Building2,
  Droplets,
  Flame,
  Zap,
  ThermometerSun,
  Save,
  ChevronDown,
  ChevronRight,
  Gauge,
  Pencil,
  X,
} from "lucide-react";
import { format } from "date-fns";
import { de } from "date-fns/locale";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ZaehlerHistorie } from "@/components/dashboard/ZaehlerHistorie";
import { Seitenkopf } from "@/components/dashboard/Seitenkopf";
import { einheitenInReihenfolge } from "@/utils/einheitenReihenfolge";
import { einheitZaehlerarten, hausanschlussZaehlerarten, hausanschlussZweiterZaehler, versorgerArten } from "@/utils/zaehlerarten";
import { ZaehlerartenAuswahl } from "@/components/dashboard/ZaehlerartenAuswahl";
import { getLaufenderVertrag } from "@/utils/contractUtils";
import { parseZaehlerstand, zaehlerstandAnzeige } from "@/utils/zaehlerstandUtils";
import { ablesungAktion, ablesungHinweis, entwurfNachfuehren } from "@/utils/zaehlerAblesung";
import { ablesungSpeichern, zaehlerAnsichtenAktualisieren } from "@/lib/zaehlerAblesung";
import { zaehlerFehlerText } from "@/lib/zaehler";
import { zaehlernummerEnthaelt } from "@/utils/zaehler";
import { ZaehlerNummerFeld } from "@/components/dashboard/zaehler/ZaehlerNummerFeld";

interface ZaehlerVerwaltungProps {
  onBack: () => void;
}

const UNIT_TYPES = ['kaltwasser', 'warmwasser', 'strom', 'gas'] as const;
type UnitType = typeof UNIT_TYPES[number];

/**
 * Gleicher Zählerstand? Numerisch über parseZaehlerstand (Komma oder Punkt), damit
 * „1234.50“, „1234,5“ und der gespeicherte Wert 1234.5 als gleich gelten. Ein reiner
 * Textvergleich setzte dort das Datum auf heute bzw. schrieb eine Historienzeile ohne
 * neue Ablesung (Review 28.10.2026). Nicht lesbare Eingaben werden als Text verglichen.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function gleicherStand(a: string, b: string): boolean {
  const zahlA = parseZaehlerstand(a);
  const zahlB = parseZaehlerstand(b);
  if (zahlA !== null && zahlB !== null) return zahlA === zahlB;
  return a.trim() === b.trim();
}

/**
 * Setzt im Bearbeitungsentwurf einen neuen Zählerstand und führt das Ablesedatum mit.
 *
 * Bis zum 28.10.2026 stand beim Bearbeiten das alte Ablesedatum im Feld, und gespeichert wurde
 * `newDatum || heute` — ein neuer Stand landete also mit dem Datum der vorigen Ablesung in
 * Einheit und Historie. Jetzt springt das Datum auf heute, sobald sich der Stand ändert und
 * im Feld noch das alte Datum steht. Ein bewusst gewähltes anderes Datum bleibt stehen. Wird
 * der Stand auf den alten Wert zurückgesetzt, kehrt auch das automatisch gesetzte Datum zurück.
 * Auch für den Hausanschluss im Objektdetail (ImmobilienDetail).
 */
// eslint-disable-next-line react-refresh/only-export-components
export function standImEntwurf(
  entwurf: Record<string, string>,
  schluessel: string,
  stand: string,
  original: { stand: string; datum: string },
  heute: string
): Record<string, string> {
  const datumKey = `${schluessel}_datum`;
  const datum = entwurf[datumKey] ?? '';
  const naechster = { ...entwurf, [`${schluessel}_stand`]: stand };
  const geaendert = !gleicherStand(stand, original.stand);
  if (geaendert && datum === original.datum) {
    naechster[datumKey] = heute;
  } else if (!geaendert && datum === heute && original.datum !== heute) {
    naechster[datumKey] = original.datum;
  }
  return naechster;
}

/** Bearbeitungsentwurf einer Einheit bzw. eines Hausanschlusses, wie er aus den geladenen Daten entsteht */
const einheitEntwurf = (einheit: Record<string, unknown>): Record<string, string> => {
  const draft: Record<string, string> = {};
  for (const t of UNIT_TYPES) {
    draft[`${t}_zaehler`] = String(einheit[`${t}_zaehler`] ?? '');
    draft[`${t}_stand`] = String(einheit[`${t}_stand_aktuell`] ?? '');
    draft[`${t}_datum`] = String(einheit[`${t}_stand_datum`] ?? '');
  }
  return draft;
};
const objektEntwurf = (immobilie: Record<string, unknown>): Record<string, string> => {
  const draft: Record<string, string> = {};
  for (const t of ['wasser', 'strom', 'gas'] as const) {
    for (const suffix of ['', '_2'] as const) {
      draft[`${t}${suffix}_zaehler`] = String(immobilie[`allgemein_${t}_zaehler${suffix}`] ?? '');
      draft[`${t}${suffix}_stand`] = String(immobilie[`allgemein_${t}_stand${suffix}`] ?? '');
      draft[`${t}${suffix}_datum`] = String(immobilie[`allgemein_${t}_datum${suffix}`] ?? '');
    }
    draft[`versorger_${t}_name`] = String(immobilie[`versorger_${t}_name`] ?? '');
    draft[`versorger_${t}_email`] = String(immobilie[`versorger_${t}_email`] ?? '');
  }
  return draft;
};

export const ZaehlerVerwaltung = ({ onBack }: ZaehlerVerwaltungProps) => {
  const queryClient = useQueryClient();
  const [expandedImmobilien, setExpandedImmobilien] = useState<Set<string>>(new Set());
  const [searchTerm, setSearchTerm] = useState("");

  // Edit-Modus: eine Einheit oder eine Immobilie gleichzeitig
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [unitDraft, setUnitDraft] = useState<Record<string, string>>({});
  // Stand der Daten, aus dem der offene Entwurf entstanden ist: daran erkennt man, was eingetippt wurde
  const entwurfBasis = useRef<Record<string, string>>({});
  const [savingUnit, setSavingUnit] = useState(false);

  const [editingPropertyId, setEditingPropertyId] = useState<string | null>(null);
  const [propertyDraft, setPropertyDraft] = useState<Record<string, string>>({});
  const [savingProperty, setSavingProperty] = useState(false);

  const { data: immobilien, isLoading } = useQuery({
    queryKey: ['zaehler-verwaltung-immobilien'],
    queryFn: async () => {
      const { data: props, error: propsError } = await supabase
        .from('immobilien')
        .select(`
          id, name, adresse, hat_strom, hat_gas, hat_wasser,
          zaehlerarten_einheiten, hausanschluss_zweiter_zaehler,
          versorger_strom_name, versorger_strom_email,
          versorger_gas_name, versorger_gas_email,
          versorger_wasser_name, versorger_wasser_email,
          allgemein_wasser_zaehler, allgemein_wasser_stand, allgemein_wasser_datum,
          allgemein_strom_zaehler, allgemein_strom_stand, allgemein_strom_datum,
          allgemein_gas_zaehler, allgemein_gas_stand, allgemein_gas_datum,
          allgemein_strom_zaehler_2, allgemein_strom_stand_2, allgemein_strom_datum_2,
          allgemein_gas_zaehler_2, allgemein_gas_stand_2, allgemein_gas_datum_2,
          allgemein_wasser_zaehler_2, allgemein_wasser_stand_2, allgemein_wasser_datum_2
        `);
      if (propsError) throw propsError;

      const sortedProps = [...(props || [])].sort((a, b) =>
        a.name.localeCompare(b.name, 'de', { numeric: true })
      );

      const propsWithUnits = await Promise.all(
        sortedProps.map(async (prop) => {
          const { data: units, error: unitsError } = await supabase
            .from('einheiten')
            .select(`
              id, zaehler, etage, qm, einheitentyp, erstellt_am,
              kaltwasser_zaehler, warmwasser_zaehler, strom_zaehler, gas_zaehler,
              kaltwasser_stand_aktuell, kaltwasser_stand_datum,
              warmwasser_stand_aktuell, warmwasser_stand_datum,
              strom_stand_aktuell, strom_stand_datum,
              gas_stand_aktuell, gas_stand_datum
            `)
            .eq('immobilie_id', prop.id);
          if (unitsError) throw unitsError;

          const unitIds = units?.map(u => u.id) || [];
          let contracts: any[] = [];
          if (unitIds.length > 0) {
            // Der heute laufende Vertrag je Einheit (Kanon), nicht nur 'aktiv': Bis zum 27.10.2026 fehlte
            // bei gekündigten, noch laufenden Verträgen der Mieter, ein künftiger Nachmieter erschien
            const { data: contractData, error: contractError } = await supabase
              .from('mietvertrag')
              .select(`id, einheit_id, status, start_datum, ende_datum, kuendigungsdatum, mietvertrag_mieter!inner(mieter:mieter_id(vorname, nachname))`)
              .in('einheit_id', unitIds)
              .in('status', ['aktiv', 'gekuendigt']);
            if (contractError) throw contractError;
            contracts = contractData || [];
          }
          const contractMap = new Map<string, any>();
          for (const einheitId of new Set(contracts.map(c => c.einheit_id as string))) {
            const laufend = getLaufenderVertrag(contracts.filter(c => c.einheit_id === einheitId));
            if (laufend) contractMap.set(einheitId, laufend);
          }
          return {
            ...prop,
            // Reihenfolge und Nummer wie in der Objektübersicht (utils/einheitenReihenfolge.ts)
            einheiten: einheitenInReihenfolge(units ?? []).map((u, index) => ({
              ...u,
              einheitNummer: index + 1,
              vertrag: contractMap.get(u.id),
            })),
          };
        })
      );
      return propsWithUnits;
    },
  });

  // Wird während des Bearbeitens in der Historie oder im Zählerdialog etwas berichtigt, folgen die unberührten Felder
  useEffect(() => {
    const einheit = editingUnitId ? immobilien?.flatMap((i) => i.einheiten).find((e) => e.id === editingUnitId) : null;
    const objekt = editingPropertyId ? immobilien?.find((i) => i.id === editingPropertyId) : null;
    if (!einheit && !objekt) return;
    const neu = einheit ? einheitEntwurf(einheit as Record<string, unknown>) : objektEntwurf(objekt as Record<string, unknown>);
    const basis = entwurfBasis.current;
    entwurfBasis.current = neu;
    (einheit ? setUnitDraft : setPropertyDraft)((entwurf) => entwurfNachfuehren(entwurf, basis, neu));
  }, [immobilien, editingUnitId, editingPropertyId]);

  /** Nummer berichtigt oder Zähler gewechselt: Eingetipptes zu diesem Zähler gilt nicht mehr, das zu den anderen schon */
  const zaehlerEingabeVerwerfen = (setze: typeof setUnitDraft, schluessel: string) =>
    setze((entwurf) => ({ ...entwurf, ...Object.fromEntries(['zaehler', 'stand', 'datum'].map((f) => [`${schluessel}_${f}`, entwurfBasis.current[`${schluessel}_${f}`] ?? ''])) }));

  const updateUnitMutation = useMutation({
    mutationFn: async ({ einheitId, updates }: { einheitId: string; updates: Record<string, unknown> }) => {
      const { data, error } = await supabase.from('einheiten').update(updates).eq('id', einheitId).select('id');
      if (error) throw error;
      // RLS lässt einen verweigerten Schreibzugriff still ins Leere laufen
      if (!data || data.length === 0) throw new Error('Nicht gespeichert');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['zaehler-verwaltung-immobilien'] }),
  });

  const updatePropertyMutation = useMutation({
    mutationFn: async ({ immobilieId, updates }: { immobilieId: string; updates: Record<string, unknown> }) => {
      const { data, error } = await supabase.from('immobilien').update(updates).eq('id', immobilieId).select('id');
      if (error) throw error;
      // RLS lässt einen verweigerten Schreibzugriff still ins Leere laufen
      if (!data || data.length === 0) throw new Error('Nicht gespeichert');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['zaehler-verwaltung-immobilien'] }),
  });

  // ── Einheit Edit-Modus ──────────────────────────────────────────────────────

  const startEditUnit = (einheit: any) => {
    // Gleichzeitig nur eine Einheit bearbeiten — anderen abbrechen
    if (editingPropertyId) cancelEditProperty();
    const draft = einheitEntwurf(einheit);
    entwurfBasis.current = draft;
    setUnitDraft(draft);
    setEditingUnitId(einheit.id);
  };

  const cancelEditUnit = () => {
    setEditingUnitId(null);
    setUnitDraft({});
  };

  // Seit 26.11.2026 nur noch Ablesungen über ablesungSpeichern; den aktuellen Stand zieht die Datenbank
  // aus der Historie nach. Bis dahin wurde er hier selbst geschrieben, und ein zurückgestelltes Datum
  // verschwand ohne Meldung (Kundenmeldung 07.11.2026).
  const saveUnitDraft = async (einheit: any) => {
    const heute = format(new Date(), 'yyyy-MM-dd');
    const plan = UNIT_TYPES.map((t) => {
      const aktuell = { stand: einheit[`${t}_stand_aktuell`], datum: einheit[`${t}_stand_datum`] };
      const nummerAlt = String(einheit[`${t}_zaehler`] ?? '').trim();
      const nummerNeu = (unitDraft[`${t}_zaehler`] ?? '').trim();
      return {
        t,
        aktuell,
        aktion: ablesungAktion({ stand: unitDraft[`${t}_stand`] ?? '', datum: unitDraft[`${t}_datum`] ?? '' }, aktuell, heute),
        nummerNeu,
        nummerGeaendert: nummerNeu !== nummerAlt,
      };
    });
    const fehler = plan.find((p) => p.aktion.art === 'ungueltig');
    if (fehler && fehler.aktion.art === 'ungueltig') {
      toast.error(`${getMeterLabel(fehler.t)}: ${fehler.aktion.grund}`);
      return;
    }
    const nummern = Object.fromEntries(plan.filter((p) => p.nummerGeaendert).map((p) => [`${p.t}_zaehler`, p.nummerNeu || null]));
    const ablesungen = plan.filter((p) => p.aktion.art !== 'keine');
    if (Object.keys(nummern).length === 0 && ablesungen.length === 0) {
      cancelEditUnit();
      return;
    }

    setSavingUnit(true);
    try {
      // Nur bei einem Platz ohne Nummer; eine vorhandene ändert der Dialog (ZaehlerNummerFeld)
      if (Object.keys(nummern).length > 0) await updateUnitMutation.mutateAsync({ einheitId: einheit.id, updates: nummern });
      const hinweise: string[] = [];
      for (const p of ablesungen) {
        const hinweis = (await ablesungSpeichern({ einheitId: einheit.id }, p.t, p.aktion, p.nummerNeu || null)) ?? ablesungHinweis(p.aktion, p.aktuell);
        if (hinweis) hinweise.push(`${getMeterLabel(p.t)}: ${hinweis}`);
      }
      await zaehlerAnsichtenAktualisieren(queryClient);
      cancelEditUnit();
      if (hinweise.length > 0) toast.info('Zählerstände gespeichert', { description: hinweise.join(' ') });
      else toast.success('Zählerstände gespeichert');
    } catch (fehler) {
      toast.error(zaehlerFehlerText(fehler, 'Fehler beim Speichern'));
    } finally {
      setSavingUnit(false);
    }
  };

  // ── Hausanschluss Edit-Modus ────────────────────────────────────────────────

  const startEditProperty = (immobilie: any) => {
    if (editingUnitId) cancelEditUnit();
    const draft = objektEntwurf(immobilie);
    entwurfBasis.current = draft;
    setPropertyDraft(draft);
    setEditingPropertyId(immobilie.id);
  };

  const cancelEditProperty = () => {
    setEditingPropertyId(null);
    setPropertyDraft({});
  };

  // Wie bei den Einheiten (26.11.2026): Ablesungen über ablesungSpeichern, Typ wasser … gas_2
  const savePropertyDraft = async (immobilie: any) => {
    const heute = format(new Date(), 'yyyy-MM-dd');
    const plan = (['wasser', 'strom', 'gas'] as const).flatMap((t) =>
      (['', '_2'] as const).map((suffix) => {
        const key = suffix ? `${t}_2` : t;
        const aktuell = { stand: immobilie[`allgemein_${t}_stand${suffix}`], datum: immobilie[`allgemein_${t}_datum${suffix}`] };
        const nummerAlt = String(immobilie[`allgemein_${t}_zaehler${suffix}`] ?? '').trim();
        const nummerNeu = (propertyDraft[`${key}_zaehler`] ?? '').trim();
        return {
          key,
          label: `${getMeterLabel(t)}${suffix ? ' (2)' : ''}`,
          nummerSpalte: `allgemein_${t}_zaehler${suffix}`,
          aktuell,
          aktion: ablesungAktion({ stand: propertyDraft[`${key}_stand`] ?? '', datum: propertyDraft[`${key}_datum`] ?? '' }, aktuell, heute),
          nummerNeu,
          nummerGeaendert: nummerNeu !== nummerAlt,
        };
      })
    );
    const fehler = plan.find((p) => p.aktion.art === 'ungueltig');
    if (fehler && fehler.aktion.art === 'ungueltig') {
      toast.error(`${fehler.label}: ${fehler.aktion.grund}`);
      return;
    }

    const updates: Record<string, unknown> = Object.fromEntries(
      plan.filter((p) => p.nummerGeaendert).map((p) => [p.nummerSpalte, p.nummerNeu || null])
    );
    for (const t of ['wasser', 'strom', 'gas'] as const) {
      for (const feld of ['name', 'email'] as const) {
        const spalte = `versorger_${t}_${feld}`;
        const neu = (propertyDraft[spalte] ?? '').trim();
        if (neu !== String(immobilie[spalte] ?? '').trim()) updates[spalte] = neu || null;
      }
    }
    const ablesungen = plan.filter((p) => p.aktion.art !== 'keine');
    if (Object.keys(updates).length === 0 && ablesungen.length === 0) {
      cancelEditProperty();
      return;
    }

    setSavingProperty(true);
    try {
      if (Object.keys(updates).length > 0) await updatePropertyMutation.mutateAsync({ immobilieId: immobilie.id, updates });
      const hinweise: string[] = [];
      for (const p of ablesungen) {
        const hinweis = (await ablesungSpeichern({ immobilieId: immobilie.id }, p.key, p.aktion, p.nummerNeu || null)) ?? ablesungHinweis(p.aktion, p.aktuell);
        if (hinweis) hinweise.push(`${p.label}: ${hinweis}`);
      }
      await zaehlerAnsichtenAktualisieren(queryClient);
      cancelEditProperty();
      if (hinweise.length > 0) toast.info('Hausanschlusszähler gespeichert', { description: hinweise.join(' ') });
      else toast.success('Hausanschlusszähler gespeichert');
    } catch (fehler) {
      toast.error(zaehlerFehlerText(fehler, 'Fehler beim Speichern'));
    } finally {
      setSavingProperty(false);
    }
  };

  // ── Helpers ─────────────────────────────────────────────────────────────────

  const toggleImmobilie = (id: string) => {
    setExpandedImmobilien(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const expandAll  = () => { if (immobilien) setExpandedImmobilien(new Set(immobilien.map(i => i.id))); };
  const collapseAll = () => setExpandedImmobilien(new Set());

  const getMeterIcon = (type: string, className = "h-3.5 w-3.5") => {
    switch (type) {
      case 'kaltwasser': return <Droplets className={`${className} text-blue-500`} />;
      case 'warmwasser': return <ThermometerSun className={`${className} text-orange-500`} />;
      case 'strom':      return <Zap className={`${className} text-yellow-600`} />;
      case 'gas':        return <Flame className={`${className} text-red-500`} />;
      default:           return null;
    }
  };

  const getMeterLabel = (type: string) => {
    const labels: Record<string, string> = {
      kaltwasser: 'KW', warmwasser: 'WW', strom: 'Strom', gas: 'Gas', wasser: 'Wasser',
    };
    return labels[type] || type;
  };

  const getPropertyMeterIcon = (type: string, className = "h-3.5 w-3.5") => {
    switch (type) {
      case 'wasser': return <Droplets className={`${className} text-blue-600`} />;
      case 'strom':  return <Zap className={`${className} text-yellow-600`} />;
      case 'gas':    return <Flame className={`${className} text-red-500`} />;
      default:       return null;
    }
  };

  const formatStandDatum = (datum: string | null) =>
    datum ? format(new Date(datum), 'dd.MM.yy', { locale: de }) : '-';

  // Seit 24.11.2026 getrennt: Hausanschluss (hat_*), zweiter Hausanschlusszähler und die Zählerarten
  // der Einheiten (utils/zaehlerarten.ts). Bis dahin schaltete hat_* beides, Wasser = KW + WW.
  const getPropertyMeterTypes = (immobilie: any) => hausanschlussZaehlerarten(immobilie);
  const getUnitMeterTypes = (immobilie: any): UnitType[] => einheitZaehlerarten(immobilie);

  const matchesSearch = (value: string | null | undefined) => zaehlernummerEnthaelt(value, searchTerm);

  const filteredImmobilien = immobilien?.filter(i => {
    if (!searchTerm) return true;
    const match = (v: string | null | undefined) => zaehlernummerEnthaelt(v, searchTerm);
    if (match(i.name) || match(i.adresse)) return true;
    if (match(i.allgemein_strom_zaehler) || match(i.allgemein_gas_zaehler) || match(i.allgemein_wasser_zaehler) ||
        match(i.allgemein_strom_zaehler_2) || match(i.allgemein_gas_zaehler_2) || match(i.allgemein_wasser_zaehler_2))
      return true;
    return i.einheiten?.some((e: any) =>
      match(e.kaltwasser_zaehler) || match(e.warmwasser_zaehler) ||
      match(e.strom_zaehler) || match(e.gas_zaehler) || match(String(e.zaehler || ''))
    );
  });

  if (isLoading) {
    return (
      <div className="min-h-screen modern-dashboard-bg flex items-center justify-center">
        <div className="glass-card p-8 rounded-2xl">
          <Loader2 className="h-10 w-10 animate-spin text-primary mx-auto mb-4" />
          <p className="text-gray-700 font-medium">Zähler werden geladen...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen modern-dashboard-bg">
      <div className="mx-auto max-w-[1400px] px-4 pb-12 sm:px-6 lg:px-10">
        <Seitenkopf
          bereich="Verwaltung"
          titel="Zählerverwaltung"
          beschreibung={`${immobilien?.length || 0} Immobilien · ${immobilien?.reduce((sum, i) => sum + (i.einheiten?.length || 0), 0) || 0} Einheiten`}
          onZurueck={onBack}
        >
          <div className="mt-6 flex items-center gap-2">
            <Input
              placeholder="Suche nach Objekt, Adresse oder Zähler-Nr..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="h-8 text-sm flex-1"
            />
            <Button variant="outline" size="sm" onClick={expandAll} className="h-8 text-xs whitespace-nowrap">Alle öffnen</Button>
            <Button variant="outline" size="sm" onClick={collapseAll} className="h-8 text-xs whitespace-nowrap">Alle schließen</Button>
          </div>
        </Seitenkopf>

        {/* Properties List */}
        <div className="mt-8 space-y-3">
          {filteredImmobilien?.map((immobilie) => {
            const propTypes = getPropertyMeterTypes(immobilie);
            // Versorger auch für Zähler, die nur die Einheiten haben (z. B. Gas ohne zentralen Gaszähler)
            const versorgerTypes = versorgerArten(immobilie);
            const isEditingProp = editingPropertyId === immobilie.id;

            return (
              <div key={immobilie.id} className="glass-card rounded-xl overflow-hidden">
                <Collapsible
                  open={expandedImmobilien.has(immobilie.id)}
                  onOpenChange={() => toggleImmobilie(immobilie.id)}
                >
                  <CollapsibleTrigger className="w-full">
                    <div className="flex items-center justify-between p-3 hover:bg-muted/30 transition-colors cursor-pointer">
                      <div className="flex items-center gap-2">
                        {expandedImmobilien.has(immobilie.id)
                          ? <ChevronDown className="h-4 w-4 text-muted-foreground" />
                          : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                        <Building2 className="h-4 w-4 text-primary" />
                        <span className="font-semibold text-sm">{immobilie.name}</span>
                        <span className="text-xs text-muted-foreground hidden sm:inline">· {immobilie.adresse}</span>
                      </div>
                      <Badge variant="secondary" className="text-xs">
                        {immobilie.einheiten?.length || 0} Einheiten
                      </Badge>
                    </div>
                  </CollapsibleTrigger>

                  <CollapsibleContent>
                    <div className="border-t">
                      {/* ── Hausanschlusszähler ──────────────────────────────── */}
                      <div className="bg-muted/30 p-2 sm:p-3 border-b">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                            Hausanschlusszähler
                          </span>
                          <div className="flex items-center gap-2">
                            {/* Welche Zähler Hausanschluss und Einheiten haben (24.11.2026) */}
                            <ZaehlerartenAuswahl immobilie={immobilie} />
                            {/* Bearbeiten / Speichern / Abbrechen */}
                            {isEditingProp ? (
                              <div className="flex items-center gap-1">
                                <Button
                                  size="sm"
                                  onClick={(e) => { e.stopPropagation(); savePropertyDraft(immobilie); }}
                                  disabled={savingProperty}
                                  className="h-6 px-2 text-xs bg-green-600 hover:bg-green-700"
                                >
                                  {savingProperty
                                    ? <Loader2 className="h-3 w-3 animate-spin" />
                                    : <><Save className="h-3 w-3 mr-1" />Speichern</>}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={(e) => { e.stopPropagation(); cancelEditProperty(); }}
                                  className="h-6 px-2 text-xs"
                                >
                                  <X className="h-3 w-3" />
                                </Button>
                              </div>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={(e) => { e.stopPropagation(); startEditProperty(immobilie); }}
                                className="h-6 px-2 text-xs"
                              >
                                <Pencil className="h-3 w-3 mr-1" />
                                Bearbeiten
                              </Button>
                            )}
                          </div>
                        </div>

                        {/* Versorger */}
                        {versorgerTypes.length > 0 && (
                            <div className="grid gap-2 mb-2" style={{ gridTemplateColumns: `repeat(${versorgerTypes.length}, 1fr)` }}>
                              {versorgerTypes.map((type) => (
                                <div key={`versorger-${type}`} className="bg-background rounded p-1.5 sm:p-2">
                                  <div className="flex items-center gap-1 mb-1">
                                    {type === 'strom'  && <Zap      className="h-3 w-3 text-yellow-600" />}
                                    {type === 'gas'    && <Flame    className="h-3 w-3 text-red-500" />}
                                    {type === 'wasser' && <Droplets className="h-3 w-3 text-blue-500" />}
                                    <span className="text-xs font-medium">Versorger {getMeterLabel(type)}</span>
                                  </div>
                                  {isEditingProp ? (
                                    <div className="space-y-0.5">
                                      <Input
                                        placeholder="Versorger-Name"
                                        value={propertyDraft[`versorger_${type}_name`] ?? ''}
                                        onChange={(e) => setPropertyDraft(prev => ({ ...prev, [`versorger_${type}_name`]: e.target.value }))}
                                        className="h-6 text-xs px-1.5"
                                      />
                                      <Input
                                        type="email"
                                        placeholder="E-Mail"
                                        value={propertyDraft[`versorger_${type}_email`] ?? ''}
                                        onChange={(e) => setPropertyDraft(prev => ({ ...prev, [`versorger_${type}_email`]: e.target.value }))}
                                        className="h-6 text-xs px-1.5"
                                      />
                                    </div>
                                  ) : (
                                    <div className="text-xs text-muted-foreground space-y-0.5">
                                      <div>{(immobilie as any)[`versorger_${type}_name`] || <span className="italic">kein Name</span>}</div>
                                      <div>{(immobilie as any)[`versorger_${type}_email`] || <span className="italic">keine E-Mail</span>}</div>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                        )}

                        {propTypes.length > 0 && (
                          <>
                            {/* Zähler (Hauptsatz) */}
                            {/* Zweiter Satz nur für die gewählten Hausanschlüsse; bis zum 24.11.2026 erschien er
                                nur, wenn schon Daten dafür vorlagen, und ließ sich nicht anlegen */}
                            {[
                              { label: 'Hausanschlusszähler', suffix: '' as const, arten: propTypes },
                              { label: 'Hausanschlusszähler 2', suffix: '_2' as const, arten: hausanschlussZweiterZaehler(immobilie) },
                            ].filter(({ arten }) => arten.length > 0).map(({ label, suffix, arten }) => (
                              <div key={suffix || 'main'} className={suffix ? 'mt-2' : ''}>
                                {suffix && <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">{label}</p>}
                                <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${propTypes.length}, 1fr)` }}>
                                  {arten.map((type) => {
                                    const draftKey = suffix ? `${type}_2` : type;
                                    const dbZ = (immobilie as any)[`allgemein_${type}_zaehler${suffix}`] as string | null;
                                    const dbS = (immobilie as any)[`allgemein_${type}_stand${suffix}`]  as number | null;
                                    const dbD = (immobilie as any)[`allgemein_${type}_datum${suffix}`]  as string | null;
                                    return (
                                      // Spalte wie im Hauptsatz, auch wenn nur ein Teil einen zweiten Zähler hat
                                      <div key={draftKey} className="bg-background rounded p-1.5 sm:p-2" style={{ gridColumnStart: propTypes.indexOf(type) + 1 }}>
                                        <div className="flex items-center gap-1 mb-1">
                                          {getPropertyMeterIcon(type, "h-3 w-3")}
                                          <span className="text-xs font-medium">{getMeterLabel(type)}{suffix ? ' (2)' : ''}</span>
                                          {dbD && !isEditingProp && (
                                            <span className="text-xs text-muted-foreground ml-auto">{formatStandDatum(dbD)}</span>
                                          )}
                                        </div>
                                        {isEditingProp ? (
                                          <div className="space-y-0.5">
                                            <ZaehlerNummerFeld
                                              ort={{ immobilieId: immobilie.id }}
                                              typ={draftKey}
                                              nummer={dbZ}
                                              wert={propertyDraft[`${draftKey}_zaehler`] ?? ''}
                                              onChange={(wert) => setPropertyDraft(prev => ({ ...prev, [`${draftKey}_zaehler`]: wert }))}
                                              onGeaendert={() => zaehlerEingabeVerwerfen(setPropertyDraft, draftKey)}
                                              className={`h-6 text-xs px-1.5${matchesSearch(dbZ) ? ' ring-2 ring-red-500' : ''}`}
                                            />
                                            <Input
                                              type="number" step="0.01" placeholder="Stand"
                                              value={propertyDraft[`${draftKey}_stand`] ?? ''}
                                              onChange={(e) => {
                                                const stand = e.target.value;
                                                const original = { stand: dbS?.toString() ?? '', datum: dbD ?? '' };
                                                setPropertyDraft(prev => standImEntwurf(prev, draftKey, stand, original, format(new Date(), 'yyyy-MM-dd')));
                                              }}
                                              className="h-6 text-xs px-1.5"
                                            />
                                            <Input
                                              type="date"
                                              value={propertyDraft[`${draftKey}_datum`] ?? ''}
                                              onChange={(e) => setPropertyDraft(prev => ({ ...prev, [`${draftKey}_datum`]: e.target.value }))}
                                              className="h-6 text-xs px-1.5"
                                            />
                                          </div>
                                        ) : (
                                          <div className="text-xs space-y-0.5">
                                            <div className={`font-mono text-muted-foreground text-xs${matchesSearch(dbZ) ? ' text-red-600 font-bold' : ''}`}>
                                              {dbZ || <span className="italic">kein Zähler</span>}
                                            </div>
                                            <div className="font-medium">
                                              {dbS != null ? zaehlerstandAnzeige(dbS) : <span className="text-muted-foreground">—</span>}
                                            </div>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                          </>
                        )}

                        <div className="mt-2">
                          <ZaehlerHistorie immobilieId={immobilie.id} label="Hausanschluss-Historie" />
                        </div>
                      </div>

                      {/* ── Einheiten-Tabelle ─────────────────────────────────── */}
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow className="text-xs">
                              <TableHead className="w-[80px] py-2">Einheit</TableHead>
                              <TableHead className="w-[120px] py-2 hidden sm:table-cell">Mieter</TableHead>
                              {getUnitMeterTypes(immobilie).map(type => (
                                <TableHead key={type} className="py-2 text-center min-w-[100px]">
                                  <div className="flex items-center justify-center gap-1">
                                    {getMeterIcon(type)}
                                    <span>{getMeterLabel(type)}</span>
                                  </div>
                                </TableHead>
                              ))}
                              <TableHead className="w-[70px] py-2"></TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {immobilie.einheiten?.map((einheit: any) => {
                              const tenantName = einheit.vertrag?.mietvertrag_mieter?.[0]?.mieter
                                ? `${einheit.vertrag.mietvertrag_mieter[0].mieter.vorname} ${einheit.vertrag.mietvertrag_mieter[0].mieter.nachname?.[0] || ''}.`
                                : '-';
                              const isEditingUnit = editingUnitId === einheit.id;

                              return (
                                <React.Fragment key={einheit.id}>
                                  {/* Ohne Trennlinie zur eigenen Historie: Die Linie steht erst darunter. Bis zum 26.11.2026
                                      trennte sie Einheit und Historie, und „Historie“ wirkte wie Teil der nächsten
                                      Einheit (Kundenmeldung 07.11.2026) */}
                                  <TableRow className={`text-xs border-b-0${isEditingUnit ? ' bg-muted/20' : ''}`}>
                                    <TableCell className="py-1.5 font-medium">
                                      {/* Nummer wie in der Objektübersicht, Lage darunter. Bis zum 24.11.2026 stand
                                          hier das leere Feld zaehler und die Lage in Klammern: „(Linkes Erdgeschoss links)“ */}
                                      <div>
                                        <span>Einheit {einheit.einheitNummer}</span>
                                        {einheit.etage && <span className="block font-normal text-muted-foreground">{einheit.etage}</span>}
                                      </div>
                                    </TableCell>
                                    <TableCell className="py-1.5 text-muted-foreground hidden sm:table-cell truncate max-w-[120px]">
                                      {tenantName}
                                    </TableCell>

                                    {getUnitMeterTypes(immobilie).map((type) => {
                                      const currentZaehler = einheit[`${type}_zaehler`] as string | null;
                                      const currentStand   = einheit[`${type}_stand_aktuell`] as number | null;
                                      const standDatum     = einheit[`${type}_stand_datum`] as string | null;

                                      return (
                                        <TableCell key={type} className="py-1.5">
                                          {isEditingUnit ? (
                                            <div className="flex flex-col gap-0.5">
                                              <ZaehlerNummerFeld
                                                ort={{ einheitId: einheit.id }}
                                                typ={type}
                                                nummer={currentZaehler}
                                                wert={unitDraft[`${type}_zaehler`] ?? ''}
                                                onChange={(wert) => setUnitDraft(prev => ({ ...prev, [`${type}_zaehler`]: wert }))}
                                                onGeaendert={() => zaehlerEingabeVerwerfen(setUnitDraft, type)}
                                                className={`h-6 text-xs px-1.5${matchesSearch(currentZaehler) ? ' ring-2 ring-red-500' : ''}`}
                                              />
                                              <Input
                                                type="number" step="0.01" placeholder="Stand"
                                                value={unitDraft[`${type}_stand`] ?? ''}
                                                onChange={(e) => {
                                                  const stand = e.target.value;
                                                  const original = { stand: currentStand?.toString() ?? '', datum: standDatum ?? '' };
                                                  setUnitDraft(prev => standImEntwurf(prev, type, stand, original, format(new Date(), 'yyyy-MM-dd')));
                                                }}
                                                className="h-6 text-xs px-1.5"
                                              />
                                              <Input
                                                type="date"
                                                value={unitDraft[`${type}_datum`] ?? ''}
                                                onChange={(e) => setUnitDraft(prev => ({ ...prev, [`${type}_datum`]: e.target.value }))}
                                                className="h-6 text-xs px-1.5"
                                              />
                                            </div>
                                          ) : (
                                            <div className="text-xs leading-tight">
                                              <div className={`text-xs font-mono text-muted-foreground${matchesSearch(currentZaehler) ? ' text-red-600 font-bold' : ''}`}>
                                                {currentZaehler || <span className="italic">—</span>}
                                              </div>
                                              <div className="font-medium tabular-nums">
                                                {currentStand != null ? zaehlerstandAnzeige(currentStand) : <span className="text-muted-foreground">—</span>}
                                              </div>
                                              {standDatum && (
                                                <div className="text-xs text-muted-foreground">{formatStandDatum(standDatum)}</div>
                                              )}
                                            </div>
                                          )}
                                        </TableCell>
                                      );
                                    })}

                                    <TableCell className="py-1.5">
                                      {isEditingUnit ? (
                                        <div className="flex flex-col gap-1">
                                          <Button
                                            size="sm"
                                            onClick={() => saveUnitDraft(einheit)}
                                            disabled={savingUnit}
                                            className="h-6 px-2 text-xs bg-green-600 hover:bg-green-700"
                                          >
                                            {savingUnit ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                                          </Button>
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={cancelEditUnit}
                                            className="h-6 w-6 p-0"
                                          >
                                            <X className="h-3 w-3" />
                                          </Button>
                                        </div>
                                      ) : (
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          onClick={() => startEditUnit(einheit)}
                                          className="h-6 w-6 p-0 opacity-40 hover:opacity-100"
                                          title="Zählerstände bearbeiten"
                                        >
                                          <Pencil className="h-3 w-3" />
                                        </Button>
                                      )}
                                    </TableCell>
                                  </TableRow>

                                  <TableRow className={`hover:bg-transparent${isEditingUnit ? ' bg-muted/20' : ''}`}>
                                    <TableCell colSpan={getUnitMeterTypes(immobilie).length + 3} className="pt-0 pb-1.5 px-2">
                                      <ZaehlerHistorie einheitId={einheit.id} label={`Historie Einheit ${einheit.einheitNummer}`} />
                                    </TableCell>
                                  </TableRow>
                                </React.Fragment>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </div>

                      {immobilie.einheiten?.length === 0 && (
                        <p className="text-muted-foreground text-center py-4 text-sm">Keine Einheiten vorhanden</p>
                      )}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </div>
            );
          })}
        </div>

        {filteredImmobilien?.length === 0 && (
          <div className="text-center py-12">
            <div className="glass-card p-8 max-w-sm mx-auto rounded-2xl">
              <Gauge className="h-12 w-12 text-gray-300 mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-gray-700 mb-2">
                {searchTerm ? 'Keine Treffer' : 'Keine Immobilien'}
              </h3>
              <p className="text-gray-500 text-sm">
                {searchTerm ? 'Versuchen Sie einen anderen Suchbegriff.' : 'Es sind noch keine Immobilien verfügbar.'}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
