import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Seitenkopf } from "./Seitenkopf";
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
  ChevronRight
} from "lucide-react";
import { format } from "date-fns";
import { de } from "date-fns/locale";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { einheitenInReihenfolge } from "@/utils/einheitenReihenfolge";
import { einheitZaehlerarten, hausanschlussZaehlerarten, hausanschlussZweiterZaehler } from "@/utils/zaehlerarten";
import { parseZaehlerstand } from "@/utils/zaehlerstandUtils";
import { ablesungAktion, ablesungHinweis } from "@/utils/zaehlerAblesung";
import { ablesungSpeichern, zaehlerAnsichtenAktualisieren, zaehlerSpeicherFehler } from "@/lib/zaehlerAblesung";
import { ZaehlerNummerFeld } from "@/components/dashboard/zaehler/ZaehlerNummerFeld";

interface MeterReading {
  einheitId: string;
  type: 'kaltwasser' | 'warmwasser' | 'strom' | 'gas';
  zaehlerNummer: string;
  stand: string;
  datum: string;
}

/** Ergebnis der RPC mieter_kurz_je_einheit (Migration 20261130140000) */
interface MieterKurz {
  einheit_id: string;
  mieter_kurz: string | null;
}

/**
 * Kurzname des Mieters je Einheit. Mieter, Verträge und Vertragsparteien liest der Hausmeister (externe Firma)
 * seit der Abnahmeprüfung 30.11.2026 (Befund 4.2) nicht mehr; die Datenbank gibt nur „Vorname N.“ bzw. den
 * Firmennamen des laufenden Vertrags heraus. types.ts kennt die RPC erst nach dem nächsten Erzeugen der Typen.
 */
const mieterKurzJeEinheit = (einheitIds: string[]) =>
  (supabase as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: MieterKurz[] | null; error: Error | null }>;
  }).rpc('mieter_kurz_je_einheit', { p_einheit_ids: einheitIds });

interface PropertyMeterReading {
  immobilieId: string;
  type: 'wasser' | 'strom' | 'gas';
  zaehlerNummer: string;
  stand: string;
  datum: string;
}

export const HausmeisterDashboard = () => {
  const queryClient = useQueryClient();
  const [expandedImmobilien, setExpandedImmobilien] = useState<Set<string>>(new Set());
  const [editedReadings, setEditedReadings] = useState<Record<string, MeterReading>>({});
  const [editedPropertyReadings, setEditedPropertyReadings] = useState<Record<string, PropertyMeterReading>>({});
  const [savingUnits, setSavingUnits] = useState<Set<string>>(new Set());
  const [savingProperties, setSavingProperties] = useState<Set<string>>(new Set());

  // Fetch all properties with their units
  const { data: immobilien, isLoading, isError, refetch } = useQuery({
    queryKey: ['hausmeister-immobilien'],
    queryFn: async () => {
      const { data: props, error: propsError } = await supabase
        .from('immobilien')
        .select(`
          id, name, adresse,
          hat_wasser, hat_strom, hat_gas, zaehlerarten_einheiten, hausanschluss_zweiter_zaehler,
          allgemein_wasser_zaehler, allgemein_wasser_stand, allgemein_wasser_datum,
          allgemein_strom_zaehler, allgemein_strom_stand, allgemein_strom_datum,
          allgemein_gas_zaehler, allgemein_gas_stand, allgemein_gas_datum,
          allgemein_strom_zaehler_2, allgemein_strom_stand_2, allgemein_strom_datum_2,
          allgemein_gas_zaehler_2, allgemein_gas_stand_2, allgemein_gas_datum_2,
          allgemein_wasser_zaehler_2, allgemein_wasser_stand_2, allgemein_wasser_datum_2
        `);
      
      if (propsError) throw propsError;

      // Natural sort: "Objekt 01" comes before "Objekt 10"
      const sortedProps = [...(props || [])].sort((a, b) => {
        return a.name.localeCompare(b.name, 'de', { numeric: true });
      });
      
      const propsWithUnits = await Promise.all(
        sortedProps.map(async (prop) => {
          const { data: units, error: unitsError } = await supabase
            .from('einheiten')
            .select(`
              id, 
              zaehler,
              etage,
              erstellt_am,
              qm,
              einheitentyp,
              kaltwasser_zaehler,
              warmwasser_zaehler,
              strom_zaehler,
              gas_zaehler,
              kaltwasser_stand_aktuell,
              kaltwasser_stand_datum,
              warmwasser_stand_aktuell,
              warmwasser_stand_datum,
              strom_stand_aktuell,
              strom_stand_datum,
              gas_stand_aktuell,
              gas_stand_datum
            `)
            .eq('immobilie_id', prop.id);
          
          if (unitsError) throw unitsError;

          const unitIds = units?.map(u => u.id) || [];
          // Die Namen sind nur Orientierung: Scheitert die RPC, bleibt die Zählererfassung möglich (Review 30.11.2026)
          const { data: kurznamen, error: kurznamenFehler } = await mieterKurzJeEinheit(unitIds);
          const mieterJeEinheit = new Map((kurznamen ?? []).map((k) => [k.einheit_id, k.mieter_kurz]));

          return {
            ...prop,
            mieterNamenFehlen: !!kurznamenFehler,
            // Reihenfolge und Nummer wie in der Objektübersicht (utils/einheitenReihenfolge.ts)
            einheiten: einheitenInReihenfolge(units ?? []).map((u, index) => ({
              ...u,
              einheitNummer: index + 1,
              mieterKurz: mieterJeEinheit.get(u.id) ?? null
            }))
          };
        })
      );
      
      return propsWithUnits;
    }
  });

  const updateMeterMutation = useMutation({
    mutationFn: async ({ einheitId, updates }: { einheitId: string; updates: Record<string, unknown> }) => {
      const { data, error } = await supabase
        .from('einheiten')
        .update(updates)
        .eq('id', einheitId)
        .select('id');
      if (error) throw error;
      // RLS lässt einen verweigerten Schreibzugriff still ins Leere laufen
      if (!data || data.length === 0) throw new Error('Nicht gespeichert');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['hausmeister-immobilien'] });
    }
  });

  const updatePropertyMeterMutation = useMutation({
    mutationFn: async ({ immobilieId, updates }: { immobilieId: string; updates: Record<string, unknown> }) => {
      const { data, error } = await supabase
        .from('immobilien')
        .update(updates)
        .eq('id', immobilieId)
        .select('id');
      if (error) throw error;
      // RLS lässt einen verweigerten Schreibzugriff still ins Leere laufen
      if (!data || data.length === 0) throw new Error('Nicht gespeichert');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['hausmeister-immobilien'] });
    }
  });

  const toggleImmobilie = (id: string) => {
    setExpandedImmobilien(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleInputChange = (einheitId: string, type: string, field: 'zaehler' | 'stand' | 'datum', value: string) => {
    const key = `${einheitId}-${type}`;
    const fieldMap = { zaehler: 'zaehlerNummer', stand: 'stand', datum: 'datum' };
    setEditedReadings(prev => ({
      ...prev,
      [key]: {
        ...prev[key],
        einheitId,
        type: type as MeterReading['type'],
        [fieldMap[field]]: value
      }
    }));
  };

  const getEditedValue = (einheitId: string, type: string, field: 'zaehler' | 'stand' | 'datum') => {
    const key = `${einheitId}-${type}`;
    const edited = editedReadings[key];
    if (!edited) return undefined;
    if (field === 'zaehler') return edited.zaehlerNummer;
    if (field === 'stand') return edited.stand;
    return edited.datum;
  };

  const handlePropertyInputChange = (immobilieId: string, type: string, field: 'zaehler' | 'stand' | 'datum', value: string) => {
    const key = `${immobilieId}-${type}`;
    const fieldMap = { zaehler: 'zaehlerNummer', stand: 'stand', datum: 'datum' };
    setEditedPropertyReadings(prev => ({
      ...prev,
      [key]: {
        ...prev[key],
        immobilieId,
        type: type as PropertyMeterReading['type'],
        [fieldMap[field]]: value
      }
    }));
  };

  const getEditedPropertyValue = (immobilieId: string, type: string, field: 'zaehler' | 'stand' | 'datum') => {
    const key = `${immobilieId}-${type}`;
    const edited = editedPropertyReadings[key];
    if (!edited) return undefined;
    if (field === 'zaehler') return edited.zaehlerNummer;
    if (field === 'stand') return edited.stand;
    return edited.datum;
  };

  const hasUnsavedPropertyChanges = (immobilieId: string) => {
    return Object.keys(editedPropertyReadings).some(key => key.startsWith(`${immobilieId}-`));
  };

  /**
   * Eine Feldänderung als Ablesung (utils/zaehlerAblesung.ts). Bis zum 26.11.2026 schrieb diese Ansicht
   * den Stand direkt an Einheit bzw. Objekt — ohne Historie und ohne Datumssperre, ein älteres Datum
   * überschrieb den neueren Stand. Ein neuer Stand ohne eigenes Datum gilt wie bisher für heute;
   * derselbe Stand noch einmal eingetippt verschiebt nichts.
   */
  const ablesungAusAenderung = (
    change: { stand?: string; datum?: string; zaehlerNummer?: string },
    aktuell: { stand: unknown; datum: unknown },
    nummerAlt: unknown,
    heute: string
  ) => {
    const altStand = aktuell.stand == null ? null : Number(aktuell.stand);
    const altDatum = typeof aktuell.datum === 'string' ? aktuell.datum : '';
    const standGeaendert = change.stand !== undefined && parseZaehlerstand(change.stand) !== altStand;
    const aktion = ablesungAktion(
      {
        stand: change.stand ?? (altStand == null ? '' : String(altStand)),
        datum: change.datum ?? (standGeaendert ? heute : altDatum),
      },
      { stand: altStand, datum: altDatum || null },
      heute
    );
    const alt = String(nummerAlt ?? '').trim();
    const nummerNeu = change.zaehlerNummer !== undefined ? change.zaehlerNummer.trim() : alt;
    return { aktion, aktuellFuerHinweis: { stand: altStand, datum: altDatum || null }, nummerNeu, nummerGeaendert: nummerNeu !== alt };
  };

  const savePropertyChanges = async (immobilieId: string) => {
    const immobilie = immobilien?.find((i) => i.id === immobilieId) as Record<string, unknown> | undefined;
    const propChanges = Object.entries(editedPropertyReadings)
      .filter(([key]) => key.startsWith(`${immobilieId}-`))
      .map(([, reading]) => reading);

    if (propChanges.length === 0 || !immobilie) return;

    const heute = format(new Date(), 'yyyy-MM-dd');
    const plan = propChanges.map((change) => {
      const baseType = change.type.replace('_2', '');
      const suffix = change.type.endsWith('_2') ? '_2' : '';
      return {
        typ: change.type as string,
        label: `${getMeterLabel(baseType)}${suffix ? ' (2)' : ''}`,
        nummerSpalte: `allgemein_${baseType}_zaehler${suffix}`,
        ...ablesungAusAenderung(
          change,
          { stand: immobilie[`allgemein_${baseType}_stand${suffix}`], datum: immobilie[`allgemein_${baseType}_datum${suffix}`] },
          immobilie[`allgemein_${baseType}_zaehler${suffix}`],
          heute
        ),
      };
    });
    const fehler = plan.find((p) => p.aktion.art === 'ungueltig');
    if (fehler && fehler.aktion.art === 'ungueltig') {
      toast.error(`${fehler.label}: ${fehler.aktion.grund}`);
      return;
    }

    setSavingProperties(prev => new Set(prev).add(immobilieId));

    // Was schon gespeichert ist, falls ein späterer Schritt scheitert (es gibt keine gemeinsame Transaktion)
    const gespeichert: string[] = [];
    const erledigt: string[] = [];
    let schritt: string | null = null;
    try {
      const nummern = Object.fromEntries(plan.filter((p) => p.nummerGeaendert).map((p) => [p.nummerSpalte, p.nummerNeu || null]));
      if (Object.keys(nummern).length > 0) {
        schritt = "Zählernummer";
        await updatePropertyMeterMutation.mutateAsync({ immobilieId, updates: nummern });
        gespeichert.push(...plan.filter((p) => p.nummerGeaendert).map((p) => `Zählernummer ${p.label}`));
      }
      const hinweise: string[] = [];
      for (const p of plan) {
        schritt = p.label;
        const hinweis = (await ablesungSpeichern({ immobilieId }, p.typ, p.aktion, p.nummerNeu || null)) ?? ablesungHinweis(p.aktion, p.aktuellFuerHinweis);
        if (p.aktion.art !== 'keine') gespeichert.push(`Stand ${p.label}`);
        erledigt.push(p.typ);
        if (hinweis) hinweise.push(`${p.label}: ${hinweis}`);
      }
      await zaehlerAnsichtenAktualisieren(queryClient);

      setEditedPropertyReadings(prev => {
        const next = { ...prev };
        Object.keys(next)
          .filter(key => key.startsWith(`${immobilieId}-`))
          .forEach(key => delete next[key]);
        return next;
      });

      if (hinweise.length > 0) toast.info("Hausanschlusszähler gespeichert", { description: hinweise.join(" ") });
      else toast.success("Hausanschlusszähler gespeichert");
    } catch (fehler) {
      const meldung = zaehlerSpeicherFehler(fehler, schritt, gespeichert);
      toast.error(meldung.titel, { description: meldung.beschreibung });
      // Fertige Zähler aus den Eingaben nehmen und das Gespeicherte anzeigen; der gescheiterte bleibt stehen
      setEditedPropertyReadings(prev => {
        const next = { ...prev };
        erledigt.forEach(typ => delete next[`${immobilieId}-${typ}`]);
        return next;
      });
      if (gespeichert.length > 0) void zaehlerAnsichtenAktualisieren(queryClient);
    } finally {
      setSavingProperties(prev => {
        const next = new Set(prev);
        next.delete(immobilieId);
        return next;
      });
    }
  };

  const hasUnsavedChanges = (einheitId: string) => {
    return Object.keys(editedReadings).some(key => key.startsWith(`${einheitId}-`));
  };

  const saveUnitChanges = async (einheitId: string) => {
    const einheit = immobilien?.flatMap((i) => i.einheiten ?? []).find((e) => e.id === einheitId) as Record<string, unknown> | undefined;
    const unitChanges = Object.entries(editedReadings)
      .filter(([key]) => key.startsWith(`${einheitId}-`))
      .map(([, reading]) => reading);

    if (unitChanges.length === 0 || !einheit) return;

    const heute = format(new Date(), 'yyyy-MM-dd');
    const plan = unitChanges.map((change) => ({
      typ: change.type,
      ...ablesungAusAenderung(
        change,
        { stand: einheit[`${change.type}_stand_aktuell`], datum: einheit[`${change.type}_stand_datum`] },
        einheit[`${change.type}_zaehler`],
        heute
      ),
    }));
    const fehler = plan.find((p) => p.aktion.art === 'ungueltig');
    if (fehler && fehler.aktion.art === 'ungueltig') {
      toast.error(`${getMeterLabel(fehler.typ)}: ${fehler.aktion.grund}`);
      return;
    }

    setSavingUnits(prev => new Set(prev).add(einheitId));

    // Was schon gespeichert ist, falls ein späterer Schritt scheitert (es gibt keine gemeinsame Transaktion)
    const gespeichert: string[] = [];
    const erledigt: string[] = [];
    let schritt: string | null = null;
    try {
      const nummern = Object.fromEntries(plan.filter((p) => p.nummerGeaendert).map((p) => [`${p.typ}_zaehler`, p.nummerNeu || null]));
      if (Object.keys(nummern).length > 0) {
        schritt = "Zählernummer";
        await updateMeterMutation.mutateAsync({ einheitId, updates: nummern });
        gespeichert.push(...plan.filter((p) => p.nummerGeaendert).map((p) => `Zählernummer ${getMeterLabel(p.typ)}`));
      }
      const hinweise: string[] = [];
      for (const p of plan) {
        schritt = getMeterLabel(p.typ);
        const hinweis = (await ablesungSpeichern({ einheitId }, p.typ, p.aktion, p.nummerNeu || null)) ?? ablesungHinweis(p.aktion, p.aktuellFuerHinweis);
        if (p.aktion.art !== 'keine') gespeichert.push(`Stand ${getMeterLabel(p.typ)}`);
        erledigt.push(p.typ);
        if (hinweis) hinweise.push(`${getMeterLabel(p.typ)}: ${hinweis}`);
      }
      await zaehlerAnsichtenAktualisieren(queryClient);

      setEditedReadings(prev => {
        const next = { ...prev };
        Object.keys(next)
          .filter(key => key.startsWith(`${einheitId}-`))
          .forEach(key => delete next[key]);
        return next;
      });

      if (hinweise.length > 0) toast.info("Zählerstände gespeichert", { description: hinweise.join(" ") });
      else toast.success("Zählerstände gespeichert");
    } catch (fehler) {
      const meldung = zaehlerSpeicherFehler(fehler, schritt, gespeichert);
      toast.error(meldung.titel, { description: meldung.beschreibung });
      // Fertige Zähler aus den Eingaben nehmen und das Gespeicherte anzeigen; der gescheiterte bleibt stehen
      setEditedReadings(prev => {
        const next = { ...prev };
        erledigt.forEach(typ => delete next[`${einheitId}-${typ}`]);
        return next;
      });
      if (gespeichert.length > 0) void zaehlerAnsichtenAktualisieren(queryClient);
    } finally {
      setSavingUnits(prev => {
        const next = new Set(prev);
        next.delete(einheitId);
        return next;
      });
    }
  };

  const getMeterIcon = (type: string, className = "h-3.5 w-3.5") => {
    switch (type) {
      case 'kaltwasser': return <Droplets className={`${className} text-blue-500`} />;
      case 'warmwasser': return <ThermometerSun className={`${className} text-orange-500`} />;
      case 'strom': return <Zap className={`${className} text-yellow-600`} />;
      case 'gas': return <Flame className={`${className} text-red-500`} />;
      default: return null;
    }
  };

  const getMeterLabel = (type: string) => {
    switch (type) {
      case 'kaltwasser': return 'KW';
      case 'warmwasser': return 'WW';
      case 'strom': return 'Strom';
      case 'gas': return 'Gas';
      case 'wasser': return 'Wasser';
      default: return type;
    }
  };

  const getPropertyMeterIcon = (type: string, className = "h-3.5 w-3.5") => {
    switch (type) {
      case 'wasser': return <Droplets className={`${className} text-blue-600`} />;
      case 'strom': return <Zap className={`${className} text-yellow-600`} />;
      case 'gas': return <Flame className={`${className} text-red-500`} />;
      default: return null;
    }
  };

  const formatStandDatum = (datum: string | null) => {
    if (!datum) return '-';
    return format(new Date(datum), 'dd.MM.yy', { locale: de });
  };

  if (isLoading) {
    return (
      <div className="min-h-screen modern-dashboard-bg flex items-center justify-center">
        <div className="glass-card p-8 rounded-2xl">
          <Loader2 className="h-10 w-10 animate-spin text-amber-500 mx-auto mb-4" />
          <p className="text-gray-700 font-medium">Laden...</p>
        </div>
      </div>
    );
  }

  // Ein Ladefehler (Objekte, Einheiten) darf nicht wie „keine Objekte“ aussehen (Abnahmeprüfung 30.11.2026);
  // fehlende Mieternamen sperren die Ansicht dagegen nicht (Hinweis unter dem Seitenkopf)
  if (isError) {
    return (
      <div className="min-h-screen modern-dashboard-bg flex items-center justify-center">
        <div className="glass-card p-8 rounded-2xl text-center max-w-sm">
          <p className="font-medium text-destructive">Die Objekte konnten nicht geladen werden.</p>
          <Button variant="outline" size="sm" className="mt-4" onClick={() => refetch()}>
            Erneut versuchen
          </Button>
        </div>
      </div>
    );
  }

  const mieterNamenFehlen = immobilien?.some((i) => i.mieterNamenFehlen) ?? false;

  return (
    <div className="min-h-screen modern-dashboard-bg">
      <div className="mx-auto max-w-[1400px] px-4 pb-12 sm:px-6 lg:px-10">
        {/* Logo, Version und Benutzer stehen seit 27.10.2026 in der Menüleiste */}
        <Seitenkopf bereich="Zähler & Einheiten" titel="Ihre Objekte" beschreibung="Zählerstände erfassen und Einheiten ansehen" className="mb-6" />
        {mieterNamenFehlen && (
          <p className="-mt-3 mb-4 text-xs text-muted-foreground" role="status">
            Die Mieternamen konnten nicht geladen werden. Zählerstände lassen sich trotzdem erfassen.
          </p>
        )}

        {/* Properties List */}
        <div className="space-y-3">
          {immobilien?.map((immobilie) => (
            <div key={immobilie.id} className="glass-card rounded-xl overflow-hidden">
              <Collapsible 
                open={expandedImmobilien.has(immobilie.id)}
                onOpenChange={() => toggleImmobilie(immobilie.id)}
              >
                <CollapsibleTrigger className="w-full">
                  <div className="flex items-center justify-between p-3 hover:bg-muted/30 transition-colors cursor-pointer">
                    <div className="flex items-center gap-2">
                      {expandedImmobilien.has(immobilie.id) ? (
                        <ChevronDown className="h-4 w-4 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      )}
                      <Building2 className="h-4 w-4 text-primary" />
                      <span className="font-semibold text-sm">{immobilie.name}</span>
                      <span className="text-xs text-muted-foreground hidden sm:inline">· {immobilie.adresse}</span>
                    </div>
                    <Badge variant="secondary" className="text-xs">
                      {immobilie.einheiten?.length || 0}
                    </Badge>
                  </div>
                </CollapsibleTrigger>

                <CollapsibleContent>
                  <div className="border-t">
                    {/* Hausanschlusszähler Section */}
                    <div className="bg-muted/30 p-2 border-b">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Hausanschlusszähler</span>
                        {hasUnsavedPropertyChanges(immobilie.id) && (
                          <Button
                            size="sm"
                            onClick={() => savePropertyChanges(immobilie.id)}
                            disabled={savingProperties.has(immobilie.id)}
                            className="h-5 px-2 text-xs bg-green-600 hover:bg-green-700"
                          >
                            {savingProperties.has(immobilie.id) ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <>
                                <Save className="h-3 w-3 mr-1" />
                                Speichern
                              </>
                            )}
                          </Button>
                        )}
                      </div>
                      {/* Nur die am Objekt gewählten Zähler (utils/zaehlerarten.ts, 24.11.2026) */}
                      <div className="grid grid-cols-3 gap-2">
                        {hausanschlussZaehlerarten(immobilie).map((type) => {
                          const zaehlerKey = `allgemein_${type}_zaehler` as keyof typeof immobilie;
                          const standKey = `allgemein_${type}_stand` as keyof typeof immobilie;
                          const datumKey = `allgemein_${type}_datum` as keyof typeof immobilie;
                          
                          const currentZaehler = immobilie[zaehlerKey] as string | null;
                          const currentStand = immobilie[standKey] as number | null;
                          const standDatum = immobilie[datumKey] as string | null;

                          const editedZaehler = getEditedPropertyValue(immobilie.id, type, 'zaehler');
                          const editedStand = getEditedPropertyValue(immobilie.id, type, 'stand');

                          return (
                            <div key={type} className="bg-background rounded p-1.5">
                              <div className="flex items-center gap-1 mb-1">
                                {getPropertyMeterIcon(type, "h-3 w-3")}
                                <span className="text-xs font-medium">{getMeterLabel(type)}</span>
                              </div>
                              <div className="space-y-0.5">
                                <ZaehlerNummerFeld
                                  ort={{ immobilieId: immobilie.id }}
                                  typ={type}
                                  nummer={currentZaehler}
                                  wert={editedZaehler ?? ''}
                                  onChange={(wert) => handlePropertyInputChange(immobilie.id, type, 'zaehler', wert)}
                                  // Nach Berichtigung oder Wechsel gelten eingetippte Stände dieses Zählers nicht mehr
                                  onGeaendert={() => setEditedPropertyReadings(prev => { const next = { ...prev }; delete next[`${immobilie.id}-${type}`]; return next; })}
                                  className="h-5 text-xs px-1.5"
                                />
                                <Input
                                  type="number"
                                  step="0.01"
                                  placeholder="Stand"
                                  value={editedStand ?? currentStand ?? ''}
                                  onChange={(e) => handlePropertyInputChange(immobilie.id, type, 'stand', e.target.value)}
                                  className="h-5 text-xs px-1.5"
                                />
                                <Input
                                  type="date"
                                  placeholder="Datum"
                                  value={getEditedPropertyValue(immobilie.id, type, 'datum') ?? standDatum ?? ''}
                                  onChange={(e) => handlePropertyInputChange(immobilie.id, type, 'datum', e.target.value)}
                                  className="h-5 text-xs px-1.5"
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Zweiter Satz Hausanschlusszähler: nur für die am Objekt gewählten Arten */}
                      {hausanschlussZweiterZaehler(immobilie).length > 0 && (
                        <>
                          <div className="mt-2 mb-1">
                            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Hausanschlusszähler 2</span>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            {hausanschlussZweiterZaehler(immobilie).map((art) => `${art}_2` as const).map((type) => {
                              const baseType = type.replace('_2', '');
                              const zaehlerKey = `allgemein_${baseType}_zaehler_2` as keyof typeof immobilie;
                              const standKey = `allgemein_${baseType}_stand_2` as keyof typeof immobilie;
                              const datumKey = `allgemein_${baseType}_datum_2` as keyof typeof immobilie;

                              const currentZaehler = immobilie[zaehlerKey] as string | null;
                              const currentStand = immobilie[standKey] as number | null;
                              const standDatum = immobilie[datumKey] as string | null;

                              const editedZaehler = getEditedPropertyValue(immobilie.id, type, 'zaehler');
                              const editedStand = getEditedPropertyValue(immobilie.id, type, 'stand');

                              return (
                                <div key={type} className="bg-background rounded p-1.5">
                                  <div className="flex items-center gap-1 mb-1">
                                    {getPropertyMeterIcon(baseType, "h-3 w-3")}
                                    <span className="text-xs font-medium">{getMeterLabel(baseType)} (2)</span>
                                  </div>
                                  <div className="space-y-0.5">
                                    <ZaehlerNummerFeld
                                      ort={{ immobilieId: immobilie.id }}
                                      typ={type}
                                      nummer={currentZaehler}
                                      wert={editedZaehler ?? ''}
                                      onChange={(wert) => handlePropertyInputChange(immobilie.id, type, 'zaehler', wert)}
                                      // Nach Berichtigung oder Wechsel gelten eingetippte Stände dieses Zählers nicht mehr
                                      onGeaendert={() => setEditedPropertyReadings(prev => { const next = { ...prev }; delete next[`${immobilie.id}-${type}`]; return next; })}
                                      className="h-5 text-xs px-1.5"
                                    />
                                    <Input
                                      type="number"
                                      step="0.01"
                                      placeholder="Stand"
                                      value={editedStand ?? currentStand ?? ''}
                                      onChange={(e) => handlePropertyInputChange(immobilie.id, type, 'stand', e.target.value)}
                                      className="h-5 text-xs px-1.5"
                                    />
                                    <Input
                                      type="date"
                                      placeholder="Datum"
                                      value={getEditedPropertyValue(immobilie.id, type, 'datum') ?? standDatum ?? ''}
                                      onChange={(e) => handlePropertyInputChange(immobilie.id, type, 'datum', e.target.value)}
                                      className="h-5 text-xs px-1.5"
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Einheiten Table */}
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow className="text-xs">
                            <TableHead className="w-[80px] py-2">Einheit</TableHead>
                            <TableHead className="w-[120px] py-2 hidden sm:table-cell">Mieter</TableHead>
                            {einheitZaehlerarten(immobilie).map(type => (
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
                          {immobilie.einheiten?.map((einheit) => {
                            const tenantName = einheit.mieterKurz || (immobilie.mieterNamenFehlen ? '–' : '-');

                            return (
                              <TableRow key={einheit.id} className="text-xs">
                                <TableCell className="py-1.5 font-medium">
                                  {/* Nummer wie in der Objektübersicht, Lage darunter (24.11.2026) */}
                                  <div>
                                    <span>Einheit {einheit.einheitNummer}</span>
                                    {einheit.etage && (
                                      <span className="block font-normal text-muted-foreground">{einheit.etage}</span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="py-1.5 text-muted-foreground hidden sm:table-cell truncate max-w-[120px]">
                                  {tenantName}
                                </TableCell>
                                {einheitZaehlerarten(immobilie).map((type) => {
                                  const zaehlerKey = `${type}_zaehler` as keyof typeof einheit;
                                  const standKey = `${type}_stand_aktuell` as keyof typeof einheit;
                                  const datumKey = `${type}_stand_datum` as keyof typeof einheit;
                                  
                                  const currentZaehler = einheit[zaehlerKey] as string | null;
                                  const currentStand = einheit[standKey] as number | null;
                                  const standDatum = einheit[datumKey] as string | null;

                                  const editedZaehler = getEditedValue(einheit.id, type, 'zaehler');
                                  const editedStand = getEditedValue(einheit.id, type, 'stand');

                                  return (
                                    <TableCell key={type} className="py-1.5">
                                      <div className="flex flex-col gap-0.5">
                                        <ZaehlerNummerFeld
                                          ort={{ einheitId: einheit.id }}
                                          typ={type}
                                          nummer={currentZaehler}
                                          wert={editedZaehler ?? ''}
                                          onChange={(wert) => handleInputChange(einheit.id, type, 'zaehler', wert)}
                                          // Nach Berichtigung oder Wechsel gelten eingetippte Stände dieses Zählers nicht mehr
                                          onGeaendert={() => setEditedReadings(prev => { const next = { ...prev }; delete next[`${einheit.id}-${type}`]; return next; })}
                                          className="h-6 text-xs px-1.5"
                                        />
                                        <Input
                                          type="number"
                                          step="0.01"
                                          placeholder="Stand"
                                          value={editedStand ?? currentStand ?? ''}
                                          onChange={(e) => handleInputChange(einheit.id, type, 'stand', e.target.value)}
                                          className="h-6 text-xs px-1.5"
                                        />
                                        <Input
                                          type="date"
                                          placeholder="Datum"
                                          value={getEditedValue(einheit.id, type, 'datum') ?? standDatum ?? ''}
                                          onChange={(e) => handleInputChange(einheit.id, type, 'datum', e.target.value)}
                                          className="h-6 text-xs px-1.5"
                                        />
                                      </div>
                                    </TableCell>
                                  );
                                })}
                                <TableCell className="py-1.5">
                                  {hasUnsavedChanges(einheit.id) && (
                                    <Button
                                      size="sm"
                                      aria-label="Zählerstände speichern"
                                      onClick={() => saveUnitChanges(einheit.id)}
                                      disabled={savingUnits.has(einheit.id)}
                                      className="h-6 px-2 text-xs bg-green-600 hover:bg-green-700"
                                    >
                                      {savingUnits.has(einheit.id) ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Save className="h-3 w-3" />
                                      )}
                                    </Button>
                                  )}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                    {immobilie.einheiten?.length === 0 && (
                      <p className="text-muted-foreground text-center py-4 text-sm">
                        Keine Einheiten vorhanden
                      </p>
                    )}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </div>
          ))}
        </div>

        {immobilien?.length === 0 && (
          <div className="text-center py-12">
            <div className="glass-card p-8 max-w-sm mx-auto rounded-2xl">
              <Building2 className="h-12 w-12 text-amber-300 mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-gray-700 mb-2">
                Keine Immobilien
              </h3>
              <p className="text-gray-500 text-sm">
                Es sind noch keine Immobilien verfügbar.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};