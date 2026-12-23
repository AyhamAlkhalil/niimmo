import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { formatBetragKompakt } from "@/utils/betragAnzeige";
import type { Database } from "@/integrations/supabase/types";
import { Button } from "@/components/ui/button";
import { EinheitCard } from "./EinheitCard";
import { HausangabenFuerVertraege } from "./HausangabenFuerVertraege";
import { AlertTriangle, ArrowLeft, MapPin, Calendar, Info, Loader2, Pencil, Check, X, Droplets, Zap, Flame, Search, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEffect, useRef, useState } from "react";
import { getCurrentContract, filterActiveAndTerminatedContracts, summiereLaufendeMieten } from "@/utils/contractUtils";
import { einheitenInReihenfolge, einheitenNummern, sucheTrifftEinheitNummer } from "@/utils/einheitenReihenfolge";
import { hausanschlussZaehlerarten, hausanschlussZweiterZaehler } from "@/utils/zaehlerarten";
import { ZaehlerartenAuswahl } from "@/components/dashboard/ZaehlerartenAuswahl";
import { ablesungAktion, ablesungHinweis } from "@/utils/zaehlerAblesung";
import { zaehlerstandAnzeige } from "@/utils/zaehlerstandUtils";
import { ablesungSpeichern, zaehlerAnsichtenAktualisieren } from "@/lib/zaehlerAblesung";
import { zaehlerFehlerText } from "@/lib/zaehler";
import { ZaehlerNummerFeld } from "@/components/dashboard/zaehler/ZaehlerNummerFeld";
import { useEditableField } from "@/hooks/useEditableField";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { format, parseISO } from "date-fns";
import { ImmobilienDocumentsTab } from "./ImmobilienDocumentsTab";
import { ImmobilienNebenkostenTabNew } from "./nebenkosten/ImmobilienNebenkostenTabNew";
import { ImmobilienVersicherungenTab } from "./ImmobilienVersicherungenTab";
import { ObjektFinanzierung } from "./ObjektFinanzierung";
import { Fassade } from "./Fassade";
import { freieEinheiten } from "@/utils/fassadenPlan";
import { standImEntwurf } from "./ZaehlerVerwaltung";
import { flaecheFuerSumme } from "@/utils/einheitFlaeche";

/** Mieterfelder, die der Vertrags-Query nachlaedt (siehe useQuery 'mietvertrag-detail'). */
type MieterKurz = Pick<
  Database['public']['Tables']['mieter']['Row'],
  'id' | 'vorname' | 'nachname' | 'hauptmail' | 'telnr'
>;

interface ImmobilienDetailProps {
  immobilieId: string;
  onBack: () => void;
  filters: {
    mietstatus: string;
    zahlungsstatus: string;
    vertragsart: string;
  };
  scrollToEinheitId?: string | null;
  openMietvertragId?: string | null;
  onContractModalClose?: () => void;
  isHausmeister?: boolean;
  initialTab?: string | null;
}
export const ImmobilienDetail = ({
  immobilieId,
  onBack,
  scrollToEinheitId,
  openMietvertragId,
  onContractModalClose,
  isHausmeister = false,
  initialTab,
}: ImmobilienDetailProps) => {
  const queryClient = useQueryClient();
  const einheitRefs = useRef<{
    [key: string]: HTMLDivElement | null;
  }>({});
  const [activeTab, setActiveTab] = useState(initialTab ?? "einheiten");
  const [searchTerm, setSearchTerm] = useState("");

  // State for editable meter fields
  const [editingMeter, setEditingMeter] = useState<string | null>(null);
  const [meterValues, setMeterValues] = useState<Record<string, string>>({});
  
  const {
    startEditing,
    updateValue,
    cancelEdit,
    getEditingValue,
    isFieldEditing,
    saveSingleField
  } = useEditableField();
  const {
    data: immobilie,
    isLoading: immobilieLoading,
    isError: immobilieFehler,
    refetch: immobilieNeuLaden
  } = useQuery({
    queryKey: ['immobilie', immobilieId],
    queryFn: async () => {
      const {
        data,
        error
      } = await supabase.from('immobilien').select('*').eq('id', immobilieId).maybeSingle();
      if (error) throw error;
      // null: Das Objekt gibt es nicht mehr — kein Ladefehler (30.11.2026; mit single() kam PGRST116 als Fehler)
      return data;
    }
  });
  const {
    data: einheiten,
    isLoading: einheitenLoading,
    isError: einheitenFehler,
    refetch: einheitenNeuLaden
  } = useQuery({
    queryKey: ['einheiten', immobilieId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('einheiten')
        .select('*')
        .eq('immobilie_id', immobilieId);
      
      if (error) throw error;

      // Hier stand bis zum 06.09.2026 eine Gruppierung nach den letzten zwei
      // Zeichen der UUID, die je Gruppe nur die neueste Einheit behielt. Da es
      // nur 256 solcher Gruppen gibt, kollidierten schon bei 20 Einheiten in
      // einem Haus zwei mit rund 50 Prozent Wahrscheinlichkeit -- die aeltere
      // verschwand dann lautlos samt Vertrag aus Detailansicht, Suche und
      // Kuendigung. Ein fachlicher Grund fuer die Gruppierung war nicht
      // erkennbar; die Eindeutigkeit sichert bereits der Primaerschluessel.
      return einheitenInReihenfolge(data || []);
    }
  });
  const {
    data: mietvertraege,
    isError: vertraegeFehler,
    refetch: vertraegeNeuLaden
  } = useQuery({
    queryKey: ['mietvertrag-detail', immobilieId, einheiten?.map(e => e.id).join(',')],
    queryFn: async () => {
      const einheitIds = einheiten?.map(e => e.id) || [];
      if (einheitIds.length === 0) return [];
      
      const { data: vertraege, error: vertraegeError } = await supabase
        .from('mietvertrag')
        .select('*')
        .in('einheit_id', einheitIds);

      if (vertraegeError) throw vertraegeError;
      
      const vertragIds = vertraege?.map(v => v.id) || [];
      // Immer mit mieter-Feld zurueckgeben, sonst ist der Typ je nach Pfad ein anderer
      const ohneMieter = (vertraege || []).map(v => ({ ...v, mieter: [] as MieterKurz[] }));
      if (vertragIds.length === 0) return ohneMieter;
      
      const { data: mietvertragMieter, error: mmError } = await supabase
        .from('mietvertrag_mieter')
        .select(`mietvertrag_id, mieter_id`)
        .in('mietvertrag_id', vertragIds);
      
      if (mmError) throw mmError;
      
      const mieterIds = mietvertragMieter?.map(mm => mm.mieter_id) || [];
      if (mieterIds.length === 0) return ohneMieter;
      
      const { data: mieter, error: mieterError } = await supabase
        .from('mieter')
        .select('id, vorname, nachname, hauptmail, telnr')
        .in('id', mieterIds);
      
      if (mieterError) throw mieterError;
      
      return vertraege?.map(vertrag => {
        const allMieterForVertrag = mietvertragMieter?.filter(mm => mm.mietvertrag_id === vertrag.id) || [];
        const mieterData = allMieterForVertrag
          .map(mvMieter => mieter?.find(m => m.id === mvMieter.mieter_id))
          .filter((m): m is MieterKurz => Boolean(m));
        
        return { ...vertrag, mieter: mieterData };
      }) || [];
    },
    enabled: !!einheiten
  });

  // Vertraege fuer die Mietsummen im Kopf. Der Status ist nur Vorfilter --
  // massgeblich ist der am Stichtag laufende Vertrag je Einheit (summiereLaufendeMieten).
  const {
    data: alleMietvertraege,
    isError: mietenFehler
  } = useQuery({
    queryKey: ['alle-mietvertrag-immobilie', immobilieId],
    queryFn: async () => {
      const einheitIds = einheiten?.map(e => e.id) || [];
      if (einheitIds.length === 0) return [];

      const { data, error } = await supabase
        .from('mietvertrag')
        .select('einheit_id, kaltmiete, betriebskosten, status, start_datum, ende_datum, kuendigungsdatum')
        .in('einheit_id', einheitIds)
        .in('status', ['aktiv', 'gekuendigt']);
      
      if (error) throw error;
      return data || [];
    },
    enabled: !!einheiten
  });

  // Query für Dokumente dieser Immobilie
  const { data: immobilienDokumente } = useQuery({
    queryKey: ['immobilien-dokumente', immobilieId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('dokumente')
        .select('*')
        .eq('immobilie_id', immobilieId)
        .eq('geloescht', false)
        .order('hochgeladen_am', { ascending: false });
      
      if (error) throw error;
      return data || [];
    },
  });

  const { kaltmiete: gesamtKaltmiete, betriebskosten: gesamtBetriebskosten } = summiereLaufendeMieten(alleMietvertraege);
  const gesamtWarmmiete = gesamtKaltmiete + gesamtBetriebskosten;
  // Beim Laden und bei einem Fehler „—“ statt 0 € (bis 27.10.2026 standen dort 0 €)
  const mietenBekannt = !!alleMietvertraege && !mietenFehler;
  // Fläche ohne Garagen und Stellplätze wie Mietaufstellung und Mietübersicht (einheitFlaeche, 29.10.2026)
  const gesamtQm = (einheiten || []).reduce((sum, einheit) => sum + flaecheFuerSumme(einheit), 0);

  // Scroll to specific unit if scrollToEinheitId is provided with enhanced highlighting
  useEffect(() => {
    if (scrollToEinheitId && einheiten && !einheitenLoading) {
      const timer = setTimeout(() => {
        const targetElement = einheitRefs.current[scrollToEinheitId];
        if (targetElement) {
          targetElement.scrollIntoView({
            behavior: 'smooth',
            block: 'center'
          });
          
          // Apply search highlight animation class
          targetElement.classList.add('animate-search-highlight');
          targetElement.style.border = '2px solid #be2637'; // Markenrot (26.10.2026)
          targetElement.style.borderRadius = '12px';
          targetElement.style.zIndex = '10';
          targetElement.style.position = 'relative';
          
          // Reset after enhanced duration
          setTimeout(() => {
            targetElement.classList.remove('animate-search-highlight');
            targetElement.style.border = '';
            targetElement.style.borderRadius = '';
            targetElement.style.zIndex = '';
            targetElement.style.position = '';
          }, 4000);
        }
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [scrollToEinheitId, einheiten, einheitenLoading]);
  const handleBackClick = () => {
    onBack();
  };
  if (immobilieLoading || einheitenLoading) {
    return <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>;
  }
  // Abnahmeprüfung 30.11.2026: Ein Ladefehler sah aus wie ein leeres Objekt („Keine Einheiten … gefunden“, 0 m²).
  // Ohne das Objekt selbst gibt es nichts anzuzeigen — dann nur Fehler und Weg zurück. Aber nur, solange noch keine
  // Daten da sind: Scheitert bloß das Nachladen im Hintergrund (Fensterfokus), bliebe sonst von der Seite nichts übrig,
  // und offene Dialoge (Vertragsdetails, Direkterfassung, Entwurf) gingen samt Eingaben zu (Review 30.11.2026).
  if (!immobilie) {
    return <div className="min-h-screen flex items-center justify-center p-4">
        <div role="alert" className="w-full max-w-md rounded-md border border-destructive/40 bg-destructive/10 p-6 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-destructive" aria-hidden="true" />
          <p className="mt-3 text-sm text-foreground">
            {immobilieFehler ? 'Das Objekt konnte nicht geladen werden. Bitte die Verbindung prüfen und erneut laden.' : 'Dieses Objekt gibt es nicht mehr.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button variant="outline" onClick={handleBackClick}>
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Zurück zur Übersicht
            </Button>
            {immobilieFehler && (
              <Button onClick={() => { void immobilieNeuLaden(); void einheitenNeuLaden(); }}>
                <RotateCcw className="mr-1.5 h-4 w-4" />
                Erneut laden
              </Button>
            )}
          </div>
        </div>
      </div>;
  }
  // Ein späterer Ladefehler lässt die zuletzt geladenen Daten stehen — dann gelten sie weiter, mit Hinweis
  const einheitenBekannt = !!einheiten;
  const nachladenFehlgeschlagen = immobilieFehler || (einheitenFehler && !!einheiten) || (vertraegeFehler && !!mietvertraege);
  const allesNeuLaden = () => {
    void immobilieNeuLaden();
    void einheitenNeuLaden();
    void vertraegeNeuLaden();
  };
  const freiImObjekt = einheiten && alleMietvertraege ? freieEinheiten(einheiten.map((e) => e.id), alleMietvertraege) : 0;
  const ueberzeile = [immobilie?.ort, immobilie?.objekttyp].filter(Boolean).join(" · ") || "Objekt";

  // Objektkopf wie die erste Seite eines Exposés (27.10.2026): Name groß und leicht, daneben
  // die Fassadenzeichnung, darunter die vier Summen auf einer Anthrazitlinie
  return <div className="min-h-screen modern-dashboard-bg">
      <div className="mx-auto max-w-[1400px] px-4 pb-16 sm:px-6 lg:px-10">
        <div className="mb-10">
          <div className="flex items-center gap-2.5 pt-6 sm:pt-8">
            <button
              type="button"
              onClick={handleBackClick}
              className="-ml-1 inline-flex items-center gap-1.5 rounded-sm px-1 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Zurück zur Übersicht
            </button>
            <span className="h-3 w-px bg-border" aria-hidden="true" />
            <span className="eyebrow">Portfolio</span>
          </div>
          {nachladenFehlgeschlagen && (
            <div role="status" className="mt-4 flex flex-wrap items-center gap-3 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
              <span className="flex-1 text-foreground">Aktualisieren fehlgeschlagen — angezeigt wird der zuletzt geladene Stand.</span>
              <Button variant="outline" size="sm" onClick={allesNeuLaden}>
                <RotateCcw className="mr-1.5 h-4 w-4" />
                Erneut laden
              </Button>
            </div>
          )}

          <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:items-end lg:gap-14">
            <div className="min-w-0">
              <p className="eyebrow">{ueberzeile}</p>
              <h1 className="mt-3 text-[2.25rem] font-light leading-[1.04] tracking-[-0.025em] text-foreground sm:text-5xl lg:text-[3.25rem]">
                {immobilie?.name}
              </h1>
              <p className="mt-3 flex items-start gap-1.5 text-base text-muted-foreground">
                <MapPin className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{immobilie?.adresse}</span>
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
                <Badge variant="outline" className="px-2.5 py-1 text-sm tabular-nums">
                  {einheitenBekannt ? einheiten.length : '—'} von {immobilie?.einheiten_anzahl} Einheiten
                </Badge>
                  <div
                    className="flex items-center gap-2 cursor-pointer group"
                    title="Kappungsgrenze: 15% in 36 Monaten (angespannt) vs. 20% (normal)"
                    onClick={async () => {
                      const neuerWert = !(immobilie as any)?.ist_angespannt;
                      const { error } = await (supabase as any).from('immobilien').update({ ist_angespannt: neuerWert }).eq('id', immobilieId);
                      // Bis zum 28.10.2026 ungeprüft: Scheiterte das Speichern, sah der Klick
                      // wirkungslos aus — und die Kappungsgrenze der Mieterhöhung hängt daran.
                      if (error) {
                        toast.error('„Angespannter Markt“ wurde nicht gespeichert. Bitte erneut versuchen.');
                        return;
                      }
                      queryClient.invalidateQueries({ queryKey: ['immobilie', immobilieId] });
                    }}
                  >
                    <span className={`text-xs font-medium ${(immobilie as any)?.ist_angespannt ? 'text-orange-600' : 'text-muted-foreground'}`}>
                      Angespannter Markt
                    </span>
                    <div className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${(immobilie as any)?.ist_angespannt ? 'bg-orange-500 border-orange-500' : 'border-gray-300 group-hover:border-orange-400'}`}>
                      {(immobilie as any)?.ist_angespannt && <Check className="h-3 w-3 text-white" />}
                    </div>
                  </div>
              </div>
            </div>

            <div className="relative aspect-[16/10] overflow-hidden bg-muted">
              {immobilie && (
                <Fassade id={immobilie.id} objekttyp={immobilie.objekttyp} einheiten={immobilie.einheiten_anzahl} frei={freiImObjekt} />
              )}
              {einheiten && einheiten.length > 0 && alleMietvertraege && (
                <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 bg-card/95 px-2.5 py-1 text-[0.6875rem] font-medium uppercase tracking-[0.12em] text-foreground">
                  {freiImObjekt > 0 && <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />}
                  {freiImObjekt === 0 ? "Voll vermietet" : `${freiImObjekt} ${freiImObjekt === 1 ? "Einheit" : "Einheiten"} frei`}
                </span>
              )}
            </div>
          </div>

          {/* Summen */}
          <dl className="mt-10 grid grid-cols-2 border-t border-foreground sm:grid-cols-4 [&>div]:min-w-0 [&>div]:pb-1 [&>div]:pr-4 [&>div]:pt-4 [&>div:nth-child(even)]:border-l [&>div:nth-child(even)]:border-border [&>div:nth-child(even)]:pl-4 sm:[&>div+div]:border-l sm:[&>div+div]:border-border sm:[&>div+div]:pl-5">
            <div>
              <dt className="eyebrow">Fläche</dt>
              <dd className="mt-2 whitespace-nowrap text-2xl font-light leading-none tabular-nums text-foreground sm:text-3xl">{einheitenBekannt ? gesamtQm.toLocaleString('de-DE') : '—'} <span className="text-sm font-normal text-muted-foreground">m²</span></dd>
            </div>
            <div>
              <dt className="eyebrow">Kaltmiete</dt>
              <dd className="mt-2 whitespace-nowrap text-2xl font-light leading-none tabular-nums text-foreground sm:text-3xl">{mietenBekannt ? formatBetragKompakt(gesamtKaltmiete) : '—'} <span className="text-sm font-normal text-muted-foreground">€</span></dd>
            </div>
            <div className="mt-4 sm:mt-0">
              <dt className="eyebrow">Betriebskosten</dt>
              <dd className="mt-2 whitespace-nowrap text-2xl font-light leading-none tabular-nums text-foreground sm:text-3xl">{mietenBekannt ? formatBetragKompakt(gesamtBetriebskosten) : '—'} <span className="text-sm font-normal text-muted-foreground">€</span></dd>
            </div>
            <div className="mt-4 sm:mt-0">
              <dt className="eyebrow">Warmmiete</dt>
              <dd className="mt-2 whitespace-nowrap text-2xl font-light leading-none tabular-nums text-foreground sm:text-3xl">{mietenBekannt ? formatBetragKompakt(gesamtWarmmiete) : '—'} <span className="text-sm font-normal text-muted-foreground">€</span></dd>
            </div>
          </dl>

            <div className="mt-8 space-y-4">
              {immobilie && <HausangabenFuerVertraege immobilie={immobilie} summeEinheitenQm={gesamtQm} />}

              <ObjektFinanzierung
                immobilieId={immobilieId}
                kaltmiete={alleMietvertraege ? gesamtKaltmiete : null}
                betriebskosten={alleMietvertraege ? gesamtBetriebskosten : null}
                mietenFehler={mietenFehler}
              />

              {/* Allgemeine Zähler (Hausanschluss) - editable */}
              {(() => {
                // Nur die am Objekt gewählten Zähler; bis zum 24.11.2026 immer alle drei, der zweite Satz
                // nur, wenn schon Daten vorlagen (utils/zaehlerarten.ts)
                const gewaehlt = hausanschlussZaehlerarten(immobilie);
                const gewaehlt2 = hausanschlussZweiterZaehler(immobilie);
                const meterTypes = [
                  { key: 'wasser', label: 'Wasser', icon: Droplets, zaehlerField: 'allgemein_wasser_zaehler' as const, standField: 'allgemein_wasser_stand' as const, datumField: 'allgemein_wasser_datum' as const },
                  { key: 'strom', label: 'Strom', icon: Zap, zaehlerField: 'allgemein_strom_zaehler' as const, standField: 'allgemein_strom_stand' as const, datumField: 'allgemein_strom_datum' as const },
                  { key: 'gas', label: 'Gas', icon: Flame, zaehlerField: 'allgemein_gas_zaehler' as const, standField: 'allgemein_gas_stand' as const, datumField: 'allgemein_gas_datum' as const },
                ].filter(({ key }) => (gewaehlt as string[]).includes(key));
                
                // Also check for second set (_2)
                const meterTypes2 = [
                  { key: 'wasser_2', label: 'Wasser 2', icon: Droplets, zaehlerField: 'allgemein_wasser_zaehler_2' as const, standField: 'allgemein_wasser_stand_2' as const, datumField: 'allgemein_wasser_datum_2' as const },
                  { key: 'strom_2', label: 'Strom 2', icon: Zap, zaehlerField: 'allgemein_strom_zaehler_2' as const, standField: 'allgemein_strom_stand_2' as const, datumField: 'allgemein_strom_datum_2' as const },
                  { key: 'gas_2', label: 'Gas 2', icon: Flame, zaehlerField: 'allgemein_gas_zaehler_2' as const, standField: 'allgemein_gas_stand_2' as const, datumField: 'allgemein_gas_datum_2' as const },
                ].filter(({ key }) => (gewaehlt2 as string[]).includes(key.replace('_2', '')));
                
                const hasSecondSet = meterTypes2.length > 0;
                
                const renderMeterRow = (meters: Array<{ key: string; label: string; icon: any; zaehlerField: string; standField: string; datumField: string }>, title?: string) => (
                  <>
                    {title && <p className="text-xs font-semibold text-muted-foreground mb-2">{title}</p>}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {meters.map(({ key, label, icon: Icon, zaehlerField, standField, datumField }) => {
                        const zaehlerVal = (immobilie as any)?.[zaehlerField] || '';
                        const standVal = (immobilie as any)?.[standField];
                        const datumVal = (immobilie as any)?.[datumField] || '';
                        const isEditing = editingMeter === key;
                        
                        return (
                          <div key={key} className="flex items-center gap-2 bg-background rounded-lg p-2 border border-border/50">
                            <Icon className="h-4 w-4 text-muted-foreground shrink-0" />
                            {isEditing ? (
                              <div className="flex-1 flex flex-col gap-1">
                                <ZaehlerNummerFeld
                                  ort={{ immobilieId }}
                                  typ={key}
                                  nummer={zaehlerVal}
                                  wert={meterValues[`${key}_zaehler`] ?? ''}
                                  onChange={(wert) => setMeterValues(prev => ({ ...prev, [`${key}_zaehler`]: wert }))}
                                  onGeaendert={() => setEditingMeter(null)}
                                  className="h-7 px-2 text-xs"
                                />
                                <div className="flex gap-1">
                                  <Input
                                    type="number"
                                    placeholder="Stand"
                                    defaultValue={meterValues[`${key}_stand`] ?? (standVal ?? '')}
                                    // Neuer Stand → Datum auf heute, solange noch das alte im Feld steht
                                    // (28.10.2026, wie in der Zählerverwaltung)
                                    onChange={(e) => {
                                      const stand = e.target.value;
                                      setMeterValues(prev => standImEntwurf(prev, key, stand, { stand: String(standVal ?? ''), datum: datumVal }, format(new Date(), 'yyyy-MM-dd')));
                                    }}
                                    className="h-7 text-xs flex-1"
                                  />
                                  <Input
                                    type="date"
                                    value={meterValues[`${key}_datum`] ?? datumVal}
                                    onChange={(e) => setMeterValues(prev => ({ ...prev, [`${key}_datum`]: e.target.value }))}
                                    className="h-7 text-xs flex-1"
                                  />
                                </div>
                                <div className="flex gap-1 justify-end">
                                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0" onClick={async () => {
                                    // Seit 26.11.2026 wie Zählerverwaltung und Hausmeister-Ansicht (utils/zaehlerAblesung.ts):
                                    // Bis dahin überschrieb ein älteres Datum hier den neueren Stand, und der alte Wert war weg.
                                    const zVal = String(meterValues[`${key}_zaehler`] ?? zaehlerVal ?? '').trim();
                                    const aktuell = { stand: standVal, datum: datumVal || null };
                                    const aktion = ablesungAktion(
                                      { stand: meterValues[`${key}_stand`] ?? String(standVal ?? ''), datum: meterValues[`${key}_datum`] ?? datumVal },
                                      aktuell,
                                      format(new Date(), 'yyyy-MM-dd')
                                    );
                                    if (aktion.art === 'ungueltig') {
                                      toast.error(aktion.grund);
                                      return;
                                    }
                                    try {
                                      if (zVal !== String(zaehlerVal ?? '').trim()) {
                                        const { data, error } = await supabase.from('immobilien').update({ [zaehlerField]: zVal || null }).eq('id', immobilieId).select('id');
                                        if (error) throw error;
                                        if (!data || data.length === 0) throw new Error('Nicht gespeichert');
                                      }
                                      const hinweis = (await ablesungSpeichern({ immobilieId }, key, aktion, zVal || null)) ?? ablesungHinweis(aktion, aktuell);
                                      await zaehlerAnsichtenAktualisieren(queryClient);
                                      if (hinweis) toast.info('Gespeichert', { description: hinweis });
                                      else toast.success('Gespeichert');
                                      setEditingMeter(null);
                                    } catch (fehler) {
                                      toast.error(zaehlerFehlerText(fehler, 'Fehler beim Speichern'));
                                    }
                                  }}>
                                    <Check className="h-3 w-3 text-green-600" />
                                  </Button>
                                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0" onClick={() => setEditingMeter(null)}>
                                    <X className="h-3 w-3 text-destructive" />
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex-1 min-w-0 cursor-pointer group" onClick={() => {
                                setMeterValues({
                                  [`${key}_zaehler`]: zaehlerVal,
                                  [`${key}_stand`]: String(standVal ?? ''),
                                  [`${key}_datum`]: datumVal,
                                });
                                setEditingMeter(key);
                              }}>
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-medium text-foreground">{label}</span>
                                  <Pencil className="h-3 w-3 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                                </div>
                                <p className="text-xs text-muted-foreground truncate">
                                  {zaehlerVal ? `Nr. ${zaehlerVal}` : 'Kein Zähler'} 
                                  {standVal != null && standVal !== '' ? ` · ${zaehlerstandAnzeige(standVal)}` : ''}
                                  {datumVal ? ` · ${format(parseISO(String(datumVal).slice(0, 10)), 'dd.MM.yyyy')}` : ''}
                                </p>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
                
                return (
                  <div className="bg-muted/30 rounded-lg p-3 border border-border/30">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                        <Info className="h-4 w-4 text-muted-foreground" />
                        Hausanschlusszähler
                      </h4>
                      {/* Welche Zähler das Objekt hat, bei den Objektdaten (Kundenmeldung 07.11.2026) */}
                      {immobilie && <ZaehlerartenAuswahl immobilie={immobilie} />}
                    </div>
                    {meterTypes.length > 0 ? (
                      renderMeterRow(meterTypes)
                    ) : (
                      <p className="text-xs text-muted-foreground">Kein Hausanschlusszähler gewählt.</p>
                    )}
                    {hasSecondSet && (
                      <div className="mt-3">
                        {renderMeterRow(meterTypes2, 'Hausanschlusszähler 2')}
                      </div>
                    )}
                    {immobilie?.baujahr && (
                      <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                        <Calendar className="h-3.5 w-3.5" />
                        <span>Baujahr: <strong className="text-foreground">{immobilie.baujahr}</strong></span>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
        </div>

        {/* Tabs für Einheiten, Dokumente und Zahlungen */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="grid w-full grid-cols-4">
            <TabsTrigger value="einheiten" className="text-xs sm:text-sm">Einheiten</TabsTrigger>
            <TabsTrigger value="dokumente" className="text-xs sm:text-sm">Dokumente</TabsTrigger>
            <TabsTrigger value="versicherungen" className="text-xs sm:text-sm">
              <span className="hidden sm:inline">Versicherungen</span>
              <span className="sm:hidden">Versich.</span>
            </TabsTrigger>
            <TabsTrigger value="zahlungen" className="text-xs sm:text-sm">
              <span className="hidden sm:inline">Nebenkosten</span>
              <span className="sm:hidden">NK</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="einheiten">
            {/* Mieter-Suche */}
            <div className="mb-4 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <Input
                type="text"
                placeholder="Mieter suchen (Name, Einheit, Etage)…"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="pl-9"
              />
            </div>

            {/* Ohne Verträge stünde jede Einheit ohne Mieter da — das darf nicht wie Leerstand aussehen (30.11.2026) */}
            {vertraegeFehler && !mietvertraege && (
              <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
                <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                <span className="flex-1 text-foreground">
                  Die Mietverträge konnten nicht geladen werden. Die Einheiten erscheinen deshalb ohne Mieter — das heißt nicht, dass sie frei sind.
                </span>
                <Button variant="outline" size="sm" onClick={() => void vertraegeNeuLaden()}>
                  <RotateCcw className="mr-1.5 h-4 w-4" />
                  Erneut laden
                </Button>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {(() => {
                // Nummer aus allen Einheiten, nicht aus dem Suchergebnis: Bis zum 24.11.2026 hieß
                // der einzige Treffer einer Suche immer „Einheit 1“ (utils/einheitenReihenfolge.ts)
                const nummern = einheitenNummern(einheiten ?? []);
                const searchLower = searchTerm.trim().toLowerCase();
                const filtered = searchLower
                  ? einheiten?.filter(einheit => {
                      if (
                        // Die Spalte nummer gibt es nicht; gesucht wird genau nach der angezeigten Nummer (24.11.2026)
                        sucheTrifftEinheitNummer(searchLower, nummern.get(einheit.id)) ||
                        einheit.etage?.toLowerCase().includes(searchLower) ||
                        einheit.einheitentyp?.toLowerCase().includes(searchLower)
                      ) return true;
                      const vertraegeForEinheit = mietvertraege?.filter(v => v.einheit_id === einheit.id) || [];
                      return vertraegeForEinheit.some(v =>
                        v.mieter?.some(m =>
                          `${m.vorname} ${m.nachname}`.toLowerCase().includes(searchLower)
                        )
                      );
                    })
                  : einheiten;
                return filtered?.map((einheit) => ({ einheit, nummer: nummern.get(einheit.id) }));
              })()?.map(({ einheit, nummer }, index) => {
                // Find all rental contracts for this unit
                const vertraegeForEinheit = mietvertraege?.filter(v => v.einheit_id === einheit.id) || [];
                
                // Default to the most current contract
                let vertrag = getCurrentContract(vertraegeForEinheit);
                
                // If a specific contract is requested (e.g., via search), prefer that one
                if (openMietvertragId) {
                  const targeted = vertraegeForEinheit.find(v => v.id === openMietvertragId);
                  if (targeted) {
                    vertrag = targeted;
                  }
                }
                
                return (
                  <div 
                    key={einheit.id} 
                    ref={el => einheitRefs.current[einheit.id] = el} 
                    className="transition-transform duration-300"
                  >
                    <EinheitCard 
                      einheit={einheit} 
                      vertrag={vertrag} 
                      immobilie={immobilie} 
                      openMietvertragId={openMietvertragId}
                      vertraegeOhneUnterschrift={vertraegeForEinheit.filter(v => v.unterschrift_ausstehend && v.status !== 'beendet')}
                      einheitIndex={nummer ?? index + 1}
                      onContractModalClose={onContractModalClose}
                    />
                  </div>
                );
              })}
            </div>
            
            {einheitenFehler && !einheiten && (
              <div role="alert" className="mx-auto max-w-md rounded-md border border-destructive/40 bg-destructive/10 p-6 text-center">
                <p className="text-sm text-foreground">Die Einheiten konnten nicht geladen werden. Bitte die Verbindung prüfen und erneut laden.</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={() => void einheitenNeuLaden()}>
                  <RotateCcw className="mr-1.5 h-4 w-4" />
                  Erneut laden
                </Button>
              </div>
            )}
            {(einheiten ? einheiten.length === 0 : !einheitenFehler) && (
              <div className="text-center py-12">
                <div className="glass-card p-8 max-w-md mx-auto rounded-2xl">
                  <p className="text-gray-500">
                    Keine Einheiten für diese Immobilie gefunden
                  </p>
                </div>
              </div>
            )}
            {einheiten && einheiten.length > 0 && searchTerm.trim() && (() => {
              const searchLower = searchTerm.trim().toLowerCase();
              const nummern = einheitenNummern(einheiten);
              const matchCount = einheiten.filter(einheit => {
                if (
                  sucheTrifftEinheitNummer(searchLower, nummern.get(einheit.id)) ||
                  einheit.etage?.toLowerCase().includes(searchLower) ||
                  einheit.einheitentyp?.toLowerCase().includes(searchLower)
                ) return true;
                const vertraegeForEinheit = mietvertraege?.filter(v => v.einheit_id === einheit.id) || [];
                return vertraegeForEinheit.some(v =>
                  v.mieter?.some(m =>
                    `${m.vorname} ${m.nachname}`.toLowerCase().includes(searchLower)
                  )
                );
              }).length;
              return matchCount === 0 ? (
                <div className="text-center py-12">
                  <div className="glass-card p-8 max-w-md mx-auto rounded-2xl">
                    <Search className="h-8 w-8 text-muted-foreground mx-auto mb-3" />
                    <p className="text-gray-500">Kein Mieter für „{searchTerm}" gefunden</p>
                  </div>
                </div>
              ) : null;
            })()}
          </TabsContent>

          <TabsContent value="dokumente">
            <ImmobilienDocumentsTab 
              immobilieId={immobilieId}
              dokumente={immobilienDokumente || []}
            />
          </TabsContent>

          <TabsContent value="versicherungen">
            <ImmobilienVersicherungenTab immobilieId={immobilieId} />
          </TabsContent>

          <TabsContent value="zahlungen">
            <ImmobilienNebenkostenTabNew immobilieId={immobilieId} />
          </TabsContent>
        </Tabs>
      </div>
    </div>;
};