import { useCallback, useRef, useState } from "react";
import { AlertTriangle, Bot, Building2, Euro, FileText, Search, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { format } from "date-fns";
import { AssignPaymentDialog } from "./AssignPaymentDialog";
import { ZahlungAufteilenDialog } from "@/components/dashboard/zahlung-aufteilen/ZahlungAufteilenDialog";
import { PaymentAssignmentResultsModal } from "./PaymentAssignmentResultsModal";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Seitenkopf } from "@/components/dashboard/Seitenkopf";
import { cn } from "@/lib/utils";
import { NebenkostenArbeitsplatz } from "./NebenkostenArbeitsplatz";
import { LastUploadReviewModal } from "./LastUploadReviewModal";
import { ZahlungsAnomalienBanner } from "./ZahlungsAnomalienBanner";
import { PaymentKategorieEditor } from "./PaymentKategorieEditor";
import { SprungZiel, ZahlungenArbeitsplatz } from "./ZahlungenArbeitsplatz";
import { ZahlungZeile, formatEuro, formatIsoDatum } from "@/utils/zahlungenAnsicht";
import { Zuordnungsvorschlag, abgewaehlteVorschlaege } from "@/utils/zuordnungsvorschlaege";
import {
  BestehendeIndex,
  BestehendeZahlung,
  NachtragKontext,
  VertragsKonten,
  bestehendeIndexieren,
  bestehendeAusschliessen,
  bezugPruefen,
  buchungstageVon,
  ibanFuerNachtrag,
  mieterKennungen,
  nimmBestehende,
  normalisiereIban,
  normalisiereWert,
  vertragsIdsMitIban,
} from "@/utils/zahlungenUebernahme";
import { alleSeiten } from "@/utils/supabaseSeiten";
import { zahlungenInvalidieren } from "@/utils/zahlungenInvalidieren";
import { kontoauszugLesen, textAusCsvDatei, type CsvZahlung, type UebersprungeneZeile } from "@/utils/kontoauszugCsv";
import { dateiPruefsumme, zeitraumVon, type BestandsBuchung } from "../../../supabase/functions/_shared/bankabgleich.ts";
import {
  istSchonVorhandenFehler,
  planeUebernahme,
  protokollText,
  protokollZaehlen,
  uebernahmeZeitraum,
  type ProtokollEintrag,
  type UebernahmePlan,
} from "@/utils/bankimportUebernahme";
import type { Json } from "@/integrations/supabase/types";
import { BankabgleichPruefung } from "./BankabgleichPruefung";

interface PaymentManagementProps {
  onBack: () => void;
}

interface AIAssignmentStats {
  total: number;
  neue: number;
  duplikate: number;
  zugeordnet: number;
  nicht_zugeordnet: number;
  nach_kategorie: {
    miete: number;
    mietkaution: number;
    ruecklastschrift: number;
    nichtmiete: number;
    betriebskostenabrechnung: number;
  };
  durchschnittliche_konfidenz: number;
}

interface DuplicatePayment {
  buchungsdatum: string;
  betrag: number;
  iban: string;
  verwendungszweck: string;
  empfaengername?: string;
  existingId: string;
  /** Seit 17.12.2026: sicher oder in abweichender Darstellung vorhanden, mit Grund und Dateiposition */
  abgleich?: "vorhanden" | "vorhanden_abweichend";
  grund?: string;
  zeile?: number;
}

/** Zeile, die vielleicht schon im Bestand steht (process-payments, 17.12.2026): der Mensch entscheidet. */
export interface UnsicherZeile extends CsvZahlung {
  kandidaten: string[];
  stufe: string | null;
  grund: string;
  zeile?: number;
}

/** Abgleich-Zähler aus process-payments (17.12.2026). */
interface AbgleichZaehler {
  vorhanden: number;
  vorhanden_abweichend: number;
  unsicher: number;
  neu: number;
  bestand_ohne_gegenueber: number;
}

/** Was die Übernahme von der eingelesenen Datei für Protokoll und Importschlüssel braucht. */
interface DateiInfo {
  name: string;
  groesse: number;
  sha256: string;
  zeilen: CsvZahlung[];
  uebersprungeneZeilen: UebersprungeneZeile[];
  /** Datenzeile je Eintrag von `zeilen` — dieselbe Zählung wie bei den nicht lesbaren Zeilen. */
  zeilenNummern: number[];
  frueher: { dateiname: string; hochgeladen_am: string | null } | null;
}

/** Rohform der Zahlungsabfrage mit den eingebetteten Bezügen. */
interface ZahlungRoh {
  id: string;
  betrag: number;
  buchungsdatum: string;
  verwendungszweck: string | null;
  empfaengername: string | null;
  iban: string | null;
  zugeordneter_monat: string | null;
  kategorie: string | null;
  mietvertrag_id: string | null;
  immobilie_id: string | null;
  aufteilung_id: string | null;
  notiz: string | null;
  immobilien: { name: string | null; adresse: string | null } | null;
  mietvertrag: {
    einheiten: {
      id: string;
      einheitentyp: string | null;
      etage: string | null;
      immobilien: { name: string | null; adresse: string | null } | null;
    } | null;
    mietvertrag_mieter: Array<{ mieter: { vorname: string | null; nachname: string | null } | null }> | null;
  } | null;
}

/** Bankverbindungen und Mieter eines Vertrags für den IBAN-Nachtrag (Rohform der Abfrage). */
interface VertragKontoRoh {
  id: string;
  bankkonto_mieter: string | null;
  weitere_bankkonten: string | null;
  mietvertrag_mieter: Array<{ mieter_id: string | null; mieter: { vorname: string | null; nachname: string | null } | null }> | null;
}

/** Eine offene Mietzahlung im Reiter „Nicht zugeordnet" — nur die Felder, die dort gezeigt werden. */
interface ZahlungOffen {
  id: string;
  betrag: number;
  buchungsdatum: string;
  verwendungszweck: string | null;
  empfaengername: string | null;
  iban: string | null;
  zugeordneter_monat: string | null;
  kategorie: string | null;
  immobilie_id: string | null;
}

/**
 * Wie lange die Zahlungsdaten als frisch gelten. Mit dem Standard (0) lud jeder
 * Fensterwechsel alle 3505 Zahlungen samt Bezügen neu. Änderungen aus dieser
 * Anwendung invalidieren die Abfragen ausdrücklich; die Realtime-Publikation
 * enthält zahlungen nicht (Stand 07.09.2026), sodass nur diese Invalidierungen
 * und dieser Zeitraum die Aktualität für andere Nutzer bestimmen.
 */
const CACHE_ZEIT = 2 * 60 * 1000;

/** Was der Zuordnungsdialog über eine bestehende Zahlung wissen muss. */
interface ZuordnungsZahlung {
  id: string;
  betrag: number;
  buchungsdatum: string;
  empfaengername?: string;
  iban?: string;
  verwendungszweck?: string;
  kategorie?: string;
}

export function PaymentManagement({ onBack }: PaymentManagementProps) {
  const [activeTab, setActiveTab] = useState("upload");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedPayment, setSelectedPayment] = useState<ZuordnungsZahlung | null>(null);
  const [assignDialogOpen, setAssignDialogOpen] = useState(false);

  // AI Assignment Results State
  const [aiResults, setAiResults] = useState<Zuordnungsvorschlag[]>([]);
  const [aiDuplicates, setAiDuplicates] = useState<DuplicatePayment[]>([]);
  // IBANs, die process-payments als Sammel- oder Bankkonto erkannt hat; werden nie nachgetragen.
  // null = die Erkennung ist gescheitert, dann wird bei dieser Übernahme gar nichts nachgetragen.
  const [aiSammelkonten, setAiSammelkonten] = useState<string[] | null>([]);
  const [aiStats, setAiStats] = useState<AIAssignmentStats | null>(null);
  const [aiUnsicher, setAiUnsicher] = useState<UnsicherZeile[]>([]);
  const [aiAbgleich, setAiAbgleich] = useState<AbgleichZaehler | null>(null);
  const [dateiInfo, setDateiInfo] = useState<DateiInfo | null>(null);
  const [pruefungOffen, setPruefungOffen] = useState(false);
  const [resultsModalOpen, setResultsModalOpen] = useState(false);
  const [lastUploadReviewOpen, setLastUploadReviewOpen] = useState(false);
  const [sprungZiel, setSprungZiel] = useState<SprungZiel | null>(null);

  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Fetch CSV upload history (last 10)
  const { data: uploadHistory } = useQuery({
    queryKey: ['csv-upload-history'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('csv_uploads')
        .select('*')
        .order('hochgeladen_am', { ascending: false })
        .limit(10);

      if (error) throw error;
      return data ?? [];
    },
  });

  // Jeder Import der Historie lässt sich öffnen (17.12.2026): Ein Reimport ohne neue Buchungen verdrängte sonst
  // den letzten echten Import aus „Ergebnis ansehen“
  const [gewaehlterUploadId, setGewaehlterUploadId] = useState<string | null>(null);
  const lastUpload = uploadHistory?.find((u) => u.id === gewaehlterUploadId) ?? uploadHistory?.[0] ?? null;

  // Fetch unassigned payments (for the "Nicht zugeordnete" tab)
  const { data: unassignedPayments, isLoading: unassignedLoading, isError: unassignedError } = useQuery({
    queryKey: ['unassigned-payments'],
    staleTime: CACHE_ZEIT,
    queryFn: () =>
      alleSeiten<ZahlungOffen>((von, bis, mitZaehlung) =>
        supabase
          .from('zahlungen')
          .select('id, betrag, buchungsdatum, verwendungszweck, empfaengername, iban, zugeordneter_monat, kategorie, immobilie_id', {
            count: mitZaehlung ? 'exact' : undefined,
          })
          .is('mietvertrag_id', null)
          .in('kategorie', ['Miete', 'Mietkaution', 'Rücklastschrift', 'Betriebskostenabrechnung'])
          .order('buchungsdatum', { ascending: false })
          // id als eindeutiger letzter Schlüssel: Gleichstände bei buchungsdatum verschoben sich
          // sonst zwischen den Seiten (27.10.2026: 9 Buchungen doppelt, 9 fehlten)
          .order('id')
          .range(von, bis)
      ),
  });

  // Alle Zahlungen mit Vertrags- und Objektbezug, seitenweise (PostgREST liefert still nur 1000 Zeilen).
  const { data: allPayments, isLoading: allPaymentsLoading, isError: allPaymentsError } = useQuery({
    queryKey: ['zahlungen-overview'],
    staleTime: CACHE_ZEIT,
    queryFn: async (): Promise<ZahlungZeile[]> => {
      const allData = await alleSeiten<ZahlungRoh>((von, bis, mitZaehlung) =>
        supabase
          .from('zahlungen')
          .select(
            `
            id, betrag, buchungsdatum, verwendungszweck, empfaengername, iban, zugeordneter_monat, kategorie, mietvertrag_id, immobilie_id,
            aufteilung_id, notiz,
            immobilien:immobilie_id (name, adresse),
            mietvertrag:mietvertrag_id (
              einheiten:einheit_id (id, einheitentyp, etage, immobilien:immobilie_id (name, adresse)),
              mietvertrag_mieter (mieter:mieter_id (vorname, nachname))
            )
          `,
            { count: mitZaehlung ? 'exact' : undefined }
          )
          .order('buchungsdatum', { ascending: false })
          // id als eindeutiger letzter Schlüssel: Gleichstände bei buchungsdatum verschoben sich
          // sonst zwischen den Seiten (27.10.2026: 9 Buchungen doppelt, 9 fehlten)
          .order('id')
          .range(von, bis)
          .then((antwort) => ({ data: antwort.data as unknown as ZahlungRoh[] | null, error: antwort.error, count: antwort.count }))
      );

      return allData.map((zahlung): ZahlungZeile => {
        const directImmo = zahlung.immobilien;
        const mv = zahlung.mietvertrag;
        const einheit = mv?.einheiten;
        const mvImmo = einheit?.immobilien;
        const mieterName = mv?.mietvertrag_mieter
          ?.map((mm) => `${mm.mieter?.vorname || ''} ${mm.mieter?.nachname || ''}`.trim())
          .filter(Boolean).join(', ') || null;
        return {
          id: zahlung.id,
          betrag: zahlung.betrag,
          buchungsdatum: zahlung.buchungsdatum,
          buchungsdatum_formatted: formatIsoDatum(zahlung.buchungsdatum),
          verwendungszweck: zahlung.verwendungszweck,
          empfaengername: zahlung.empfaengername,
          iban: zahlung.iban,
          zugeordneter_monat: zahlung.zugeordneter_monat,
          kategorie: zahlung.kategorie,
          mietvertrag_id: zahlung.mietvertrag_id,
          immobilie_id: zahlung.immobilie_id,
          immobilie_name: mvImmo?.name || directImmo?.name || null,
          immobilie_adresse: mvImmo?.adresse || directImmo?.adresse || null,
          einheit_id: einheit?.id || null,
          einheit_typ: einheit?.einheitentyp || null,
          einheit_etage: einheit?.etage || null,
          mieter_name: mieterName,
          aufteilung_id: zahlung.aufteilung_id,
          notiz: zahlung.notiz,
        };
      });
    },
  });

  // Filter for unassigned payments (simple table)
  const filteredUnassignedPayments = unassignedPayments?.filter(payment => {
    if (!searchTerm) return true;
    const search = searchTerm.toLowerCase().trim();

    return (
      payment.iban?.toLowerCase().includes(search) ||
      payment.empfaengername?.toLowerCase().includes(search) ||
      payment.verwendungszweck?.toLowerCase().includes(search) ||
      payment.kategorie?.toLowerCase().includes(search) ||
      payment.zugeordneter_monat?.toLowerCase().includes(search) ||
      payment.betrag?.toString().includes(search) ||
      formatIsoDatum(payment.buchungsdatum).includes(search)
    );
  });

  // Springt vom Zahlungs-Anomalien-Banner zur betroffenen Zahlung im Reiter "Alle Zahlungen".
  const handleNavigateToZahlung = useCallback((zahlungId: string, buchungsdatum: string | null) => {
    setActiveTab('alle');
    setSprungZiel({ zahlungId, buchungsdatum, nonce: Date.now() });
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.name.toLowerCase().endsWith('.csv')) {
        toast({ title: "Ungültiger Dateityp", description: "Bitte laden Sie eine CSV-Datei hoch.", variant: "destructive" });
        return;
      }
      setCsvFile(file);
    }
  };

  // Einlesen in utils/kontoauszugCsv.ts (RFC 4180, Kodierung, Betrag, Datum); nicht lesbare Zeilen
  // werden gezählt und gemeldet statt still verworfen oder verschoben übernommen (27.10.2026)
  const uebersprungenRef = useRef(0);
  const parseCsvToPayments = async (file: File): Promise<DateiInfo> => {
    const bytes = await file.arrayBuffer();
    const { zahlungen, uebersprungen, uebersprungeneZeilen, zeilenNummern } = kontoauszugLesen(textAusCsvDatei(bytes));
    uebersprungenRef.current = uebersprungen;
    // Prüfsumme fürs Protokoll; dieselbe Datei schon übernommen? Nur Hinweis — angelegt wird ohnehin nichts doppelt
    const sha256 = await dateiPruefsumme(bytes);
    const { data: frueher } = await supabase
      .from('csv_uploads')
      .select('dateiname, hochgeladen_am')
      .eq('datei_sha256', sha256)
      .neq('status', 'laeuft')
      .order('hochgeladen_am', { ascending: false })
      .limit(1);
    const info: DateiInfo = { name: file.name, groesse: file.size, sha256, zeilen: zahlungen, uebersprungeneZeilen, zeilenNummern, frueher: frueher?.[0] ?? null };
    setDateiInfo(info);
    return info;
  };

  const enrichResults = async (results: Zuordnungsvorschlag[]): Promise<Zuordnungsvorschlag[]> => {
    const contractIds = results.filter(r => r.mietvertrag_id).map(r => r.mietvertrag_id as string);
    if (contractIds.length === 0) return results;

    const { data: contracts } = await supabase
      .from('mietvertrag')
      .select(`id, einheiten!inner (etage, immobilien!inner (name)), mietvertrag_mieter (mieter (vorname, nachname))`)
      .in('id', contractIds);

    const contractMap = new Map<string, { mieter_name: string; immobilie_name: string }>();
    contracts?.forEach((c) => {
      const mieterNames = c.mietvertrag_mieter?.map((mm) =>
        `${mm.mieter?.vorname || ''} ${mm.mieter?.nachname || ''}`.trim()
      ).filter(Boolean).join(', ');

      contractMap.set(c.id, {
        mieter_name: mieterNames || 'Unbekannt',
        immobilie_name: `${c.einheiten?.immobilien?.name || ''} ${c.einheiten?.etage || ''}`.trim()
      });
    });

    return results.map(r => ({
      ...r,
      mieter_name: r.mietvertrag_id ? contractMap.get(r.mietvertrag_id)?.mieter_name : undefined,
      immobilie_name: r.mietvertrag_id ? contractMap.get(r.mietvertrag_id)?.immobilie_name : undefined,
    }));
  };

  const handleProcessCsv = async () => {
    if (!csvFile) {
      toast({ title: "Keine Datei ausgewählt", description: "Bitte wählen Sie eine CSV-Datei aus.", variant: "destructive" });
      return;
    }

    if (isUploading) {
      toast({ title: "Verarbeitung läuft bereits", description: "Bitte warten Sie, bis die aktuelle Verarbeitung abgeschlossen ist.", variant: "destructive" });
      return;
    }

    setIsUploading(true);

    try {
      const datei = await parseCsvToPayments(csvFile);
      const payments = datei.zeilen;

      if (payments.length === 0) {
        throw new Error(
          uebersprungenRef.current > 0
            ? `Keine Zeile der CSV war lesbar (${uebersprungenRef.current} Zeile(n) übersprungen). Bitte Format und Spalten prüfen.`
            : "Keine gültigen Zahlungen in der CSV gefunden"
        );
      }

      toast({
        title: "CSV wird verarbeitet...",
        description: `${payments.length} Zahlungen werden analysiert.${uebersprungenRef.current > 0 ? ` ${uebersprungenRef.current} Zeile(n) der Datei waren nicht lesbar und wurden übersprungen.` : ''}`,
        duration: 60000 // Keep visible during processing
      });

      const { data: result, error } = await supabase.functions.invoke('process-payments', {
        // Position in der Datei: daraus entsteht der Importschlüssel (laufende Nummer gleicher Zeilen)
        body: { payments: payments.map((p, zeile) => ({ ...p, zeile })), dryRun: true }
      });

      if (error) throw error;

      if (!result.success) {
        throw new Error(result.error || "AI-Verarbeitung fehlgeschlagen");
      }

      const enrichedResults = await enrichResults(result.results);

      setAiResults(enrichedResults);
      setAiDuplicates(result.duplicates || []);
      setAiUnsicher(Array.isArray(result.unsicher) ? result.unsicher : []);
      setAiAbgleich(result.abgleich ?? null);
      // Vor dem Deploy vom 28.10.2026 fehlt das Feld (undefined): dann wie bisher ohne Sammelkonten
      setAiSammelkonten(
        result.nicht_identifizierende_ibans === null ? null : Array.isArray(result.nicht_identifizierende_ibans) ? result.nicht_identifizierende_ibans : []
      );
      const warnungen: string[] = Array.isArray(result.warnungen) ? result.warnungen : [];
      setAiStats(result.stats);
      setResultsModalOpen(true);

      // Fehlende Zeilen sind fehlende Buchungen: als Warnung und lange sichtbar, nicht nach 4 s weg.
      // Warnungen von process-payments (z. B. Sammelkonto-Erkennung entfallen) ebenso (28.10.2026).
      const fehlen = uebersprungenRef.current;
      const unsicherAnzahl = Array.isArray(result.unsicher) ? result.unsicher.length : 0;
      if (unsicherAnzahl > 0) {
        warnungen.push(`${unsicherAnzahl} Buchung(en) stehen vielleicht schon im Bestand (gleicher Betrag, anderer Tag oder andere Schreibweise) — sie werden nur übernommen, wenn Sie sie in der Prüfmaske unten auswählen.`);
      }
      const frueherDatei = datei.frueher;
      if (frueherDatei?.hochgeladen_am) {
        warnungen.push(`Diese Datei wurde am ${format(new Date(frueherDatei.hochgeladen_am), 'dd.MM.yyyy HH:mm')} schon einmal übernommen; vorhandene Buchungen werden nicht doppelt angelegt.`);
      }
      const achtung = fehlen > 0 || warnungen.length > 0;
      toast({
        title: fehlen > 0 ? `Achtung: ${fehlen} Zeile(n) der CSV fehlen` : warnungen.length > 0 ? "CSV verarbeitet — bitte prüfen" : "CSV verarbeitet",
        description: `${result.stats.neue} neue Zahlungen, ${result.stats.zugeordnet} zugeordnet.${fehlen > 0 ? ` ${fehlen} Zeile(n) der Datei waren nicht lesbar und sind nicht in der Prüfung — diese Buchungen bitte von Hand nachtragen.` : ''}${warnungen.length > 0 ? ` ${warnungen.join(' ')}` : ''}`,
        variant: achtung ? "destructive" : undefined,
        duration: achtung ? 60000 : 4000
      });

    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Die CSV-Datei konnte nicht verarbeitet werden.";
      toast({ title: "Fehler bei der Verarbeitung", description: message, variant: "destructive" });
    } finally {
      setIsUploading(false);
    }
  };

  const handleApplyAssignments = async (
    selectedResults?: Zuordnungsvorschlag[],
    auswahl?: ReadonlySet<number>,
    unsicherUebernehmen?: ReadonlySet<number>
  ) => {
    // Die Prüfmaske zeigt seit dem 09.10.2026 alle Kategorien, auch Nichtmiete.
    const selectedToApply = selectedResults ?? aiResults;

    // Abgewählte Buchungen werden ebenfalls gespeichert, aber ohne Vertrag. Welche das
    // sind, sagt die Position in der Prüfmaske (27.10.2026).
    const unselected = auswahl ? abgewaehlteVorschlaege(aiResults, auswahl) : [];

    // Vielleicht schon vorhandene Buchungen nur, wenn der Mensch sie ausdrücklich wählt — dann ohne Vertrag und
    // ohne Kategorie, zum Zuordnen unter „Alle Zahlungen“ (17.12.2026)
    const unsicherZuSpeichern: Zuordnungsvorschlag[] = aiUnsicher
      .filter((_, i) => unsicherUebernehmen?.has(i))
      .map((u) => ({
        ...u,
        mietvertrag_id: null,
        immobilie_id: null,
        kategorie: '',
        zuordnungsgrund: `Vielleicht schon vorhanden, trotzdem übernommen: ${u.grund}`,
        confidence: 0,
      }));

    const allResultsToSave = [...selectedToApply, ...unselected, ...unsicherZuSpeichern];

    // Seit 06.09.2026 wird jeder Fehler gelesen und gemeldet; eine fehlende Zahlung macht den Rückstand zu hoch.
    const fehler: Array<{ zeile: string; grund: string }> = [];
    const hinweise: string[] = [];
    const protokoll: ProtokollEintrag[] = [];
    const bezeichne = (r: Zuordnungsvorschlag) =>
      `${r.buchungsdatum ?? '?'} · ${r.betrag ?? '?'} € · ${(r.verwendungszweck ?? '').slice(0, 40) || 'ohne Verwendungszweck'}`;
    // Ganze Datei in ihrer Reihenfolge für die laufende Nummer gleicher Zeilen; ohne sie zählt die Liste selbst
    const dateiZeilen: CsvZahlung[] = dateiInfo?.zeilen ?? [];
    // Protokoll zählt wie der Parser (Datenzeile ab 1), nicht die Position in der Liste (Review 17.12.2026)
    const datenzeile = (pos: number | undefined): number | null =>
      pos == null ? null : dateiInfo?.zeilenNummern[pos] ?? pos + 1;
    const dateiZeitraum = zeitraumVon(dateiZeilen.length > 0 ? dateiZeilen : allResultsToSave);

    // 1. Protokoll zuerst (17.12.2026): Jede Buchung trägt ihren Import, und ein abgebrochener Import bleibt als
    //    „laeuft“ ohne Abschluss sichtbar. Ohne Protokoll wird nichts geschrieben.
    const { data: upload, error: uploadFehler } = await supabase
      .from('csv_uploads')
      .insert({
        dateiname: csvFile?.name ?? dateiInfo?.name ?? 'unbekannt',
        dateigroe_bytes: csvFile?.size ?? dateiInfo?.groesse ?? null,
        anzahl_datensaetze: 0,
        status: 'laeuft',
        zeitraum_von: dateiZeitraum?.von ?? null,
        zeitraum_bis: dateiZeitraum?.bis ?? null,
        datei_sha256: dateiInfo?.sha256 ?? null,
        zeilen_datei: dateiInfo ? dateiInfo.zeilen.length + dateiInfo.uebersprungeneZeilen.length : null,
        zeilen_uebersprungen: dateiInfo?.uebersprungeneZeilen.length ?? null,
        anzahl_vorhanden: aiAbgleich?.vorhanden ?? aiDuplicates.length,
        anzahl_abweichend: aiAbgleich?.vorhanden_abweichend ?? null,
        anzahl_unsicher: aiUnsicher.length,
        anzahl_neu: aiResults.length,
      })
      .select('id')
      .single();
    if (uploadFehler || !upload) {
      const grund = `Importprotokoll nicht angelegt, nichts gespeichert: ${uploadFehler?.message ?? 'unbekannt'}`;
      const alle = allResultsToSave.map((r) => ({ zeile: bezeichne(r), grund }));
      toast({ title: 'Import nicht übernommen', description: grund, variant: 'destructive', duration: 60000 });
      // abgebrochen: Die Prüfmaske bleibt offen, die Durchsicht geht nicht verloren (Review 17.12.2026)
      return { gesamt: allResultsToSave.length, gespeichert: 0, fehler: alle.length > 0 ? alle : [{ zeile: 'Importprotokoll', grund }], hinweise, abgebrochen: true };
    }

    // 2. Nachprüfung unmittelbar vor dem Schreiben, nur in den sicheren Stufen (utils/bankimportUebernahme.ts):
    //    was inzwischen angelegt wurde (zweiter Tab, Doppelklick), nicht noch einmal. Bestandsbuchungen, die
    //    process-payments schon einer anderen Dateizeile gegenübergestellt hat, scheiden aus.
    let plan: UebernahmePlan<Zuordnungsvorschlag> | null = null;
    try {
      const zeitraum = uebernahmeZeitraum(allResultsToSave);
      const bestand = zeitraum
        ? await alleSeiten<BestandsBuchung>((von, bis, mitZaehlung) =>
            supabase
              .from('zahlungen')
              .select('*', { count: mitZaehlung ? 'exact' : undefined })
              .gte('buchungsdatum', zeitraum.von)
              .lte('buchungsdatum', zeitraum.bis)
              // Eindeutige Reihenfolge, sonst verfehlt die Prüfung ab 1000 Zeilen Treffer
              .order('id')
              .range(von, bis)
              .then((antwort) => ({ data: antwort.data as unknown as BestandsBuchung[] | null, error: antwort.error, count: antwort.count }))
          )
        : [];
      plan = await planeUebernahme(dateiZeilen, allResultsToSave, bestand, new Set(aiDuplicates.map((d) => d.existingId).filter(Boolean)));
    } catch (e: unknown) {
      // Ohne belastbare Duplikatprüfung darf nicht geschrieben werden — sonst entstehen Doppelbuchungen
      const grund = e instanceof Error ? e.message : String(e);
      for (const result of allResultsToSave) {
        fehler.push({ zeile: bezeichne(result), grund: `Duplikatprüfung fehlgeschlagen: ${grund}` });
        protokoll.push({ zeile: datenzeile(result.zeile), status: 'fehler', datum: result.buchungsdatum, betrag: result.betrag, grund: `Duplikatprüfung fehlgeschlagen: ${grund}`, text: protokollText(result) });
      }
    }

    // Bankverbindungen aller Vertraege samt Mietern: Seit dem 28.10.2026 prueft der Nachtrag auch,
    // ob die IBAN schon an einem anderen, nicht verbundenen Vertrag steht (ibanFuerNachtrag).
    // Scheitert die Abfrage, unterbleibt der Nachtrag -- wie frueher bei leerer Einzelabfrage.
    const kontenListe: VertragsKonten[] = [];
    // Ohne Sammelkonto-Erkennung (aiSammelkonten null) bleibt kontenListe leer: kein Nachtrag
    if (plan && aiSammelkonten !== null && vertragsIdsMitIban(allResultsToSave).length > 0) {
      try {
        const zeilen = await alleSeiten<VertragKontoRoh>((von, bis, mitZaehlung) =>
          supabase
            .from('mietvertrag')
            .select('id, bankkonto_mieter, weitere_bankkonten, mietvertrag_mieter (mieter_id, mieter:mieter_id (vorname, nachname))', {
              count: mitZaehlung ? 'exact' : undefined,
            })
            .order('id')
            .range(von, bis)
            .then((antwort) => ({ data: antwort.data as unknown as VertragKontoRoh[] | null, error: antwort.error, count: antwort.count }))
        );
        for (const v of zeilen) {
          kontenListe.push({
            id: v.id,
            bankkonto_mieter: v.bankkonto_mieter,
            weitere_bankkonten: v.weitere_bankkonten,
            mieterKennungen: mieterKennungen(v.mietvertrag_mieter),
          });
        }
      } catch (e: unknown) {
        console.error('[CSV-Import] Bankverbindungen nicht geladen, kein IBAN-Nachtrag:', e instanceof Error ? e.message : e);
      }
    }
    const kontoVon = new Map(kontenListe.map((v) => [v.id, v]));
    const nachtragKontext: NachtragKontext = {
      vertraege: kontenListe,
      nichtIdentifizierend: new Set((aiSammelkonten ?? []).map(normalisiereIban)),
    };

    // Entweder Vertrag oder Objekt, nie beides (docs/datenmodell.md): Die Prüfmaske sorgt dafür,
    // abgewählte Zeilen kommen aber roh aus process-payments. Live standen am 27.10.2026 fünf
    // Altbuchungen mit beiden Bezügen, die doppelt zählten.
    const objektBezug = (r: Zuordnungsvorschlag) => (r.mietvertrag_id ? null : r.immobilie_id || null);

    // Auto-fill IBAN on contract if empty — nur aus Mietzahlungen, nie die Jobcenter-IBAN, kein Sammel-
    // konto, keine IBAN eines fremden Vertrags, und als ungeprüft markiert (ibanFuerNachtrag)
    const ibanNachtragen = async (mietvertragId: string, kategorie: string | null | undefined, roheIban: string) => {
      const vertrag = kontoVon.get(mietvertragId);
      if (!vertrag || vertrag.bankkonto_mieter) return;
      const iban = ibanFuerNachtrag(kategorie, roheIban, mietvertragId, nachtragKontext);
      if (!iban) return;
      const { error } = await supabase
        .from('mietvertrag')
        .update({ bankkonto_mieter: iban, bankkonto_mieter_geprueft: false })
        .eq('id', mietvertragId)
        // Nur ins leere Feld: Seit dem Laden der Verträge kann jemand eine IBAN eingetragen haben (Review 17.12.2026)
        .or('bankkonto_mieter.is.null,bankkonto_mieter.eq.');
      // Fortschreiben: Dieselbe IBAN darf im selben Import keinem fremden Vertrag mehr zufallen
      if (!error) vertrag.bankkonto_mieter = iban;
    };

    // Eine Zeile mit kaputtem Bezug (Text "null" aus der KI) geht ohne Bezug in den Bestand und wird gemeldet (28.10.2026)
    const nichtZuordenbar: string[] = [];
    let schonVorhanden = 0;
    for (const { zeile: roh, bestandId } of plan?.schonVorhanden ?? []) {
      schonVorhanden++;
      protokoll.push({ zeile: datenzeile(roh.zeile), status: 'schon_vorhanden', datum: roh.buchungsdatum, betrag: roh.betrag, bestand_id: bestandId, grund: 'inzwischen im Bestand' });
    }
    for (const { zeile: roh, schluessel } of plan?.einfuegen ?? []) {
      // Je Zeile abgesichert: Ein Fehler mitten im Lauf darf weder die übrigen Zeilen noch den Abschluss des
      // Protokolls verhindern (Review 17.12.2026) — sonst bliebe der Import ohne Protokoll auf „laeuft“ stehen.
      const protokollVorher = protokoll.length;
      try {
        const bezug = bezugPruefen(roh);
        const result: Zuordnungsvorschlag = { ...roh, mietvertrag_id: bezug.mietvertrag_id, immobilie_id: bezug.immobilie_id };

        // Eine bestehende Buchung wird nie verändert (17.12.2026): Bis dahin überschrieb die Übernahme Kategorie,
        // Vertrag und Objekt einer gleichen Bestandsbuchung ohne Vertrag. zugeordneter_monat setzt der Trigger.
        const { data: neu, error } = await supabase
          .from('zahlungen')
          .insert({
            buchungsdatum: result.buchungsdatum,
            betrag: result.betrag,
            iban: normalisiereWert(result.iban),
            verwendungszweck: normalisiereWert(result.verwendungszweck),
            empfaengername: result.empfaengername?.trim() || null,
            mietvertrag_id: result.mietvertrag_id || null,
            immobilie_id: objektBezug(result),
            kategorie: (result.kategorie as never) || null,
            csv_upload_id: upload.id,
            import_schluessel: schluessel,
            auftragskonto: normalisiereWert(result.auftragskonto),
            wertstellungsdatum: result.wertstellungsdatum || null,
          })
          .select('id')
          .single();

        if (error) {
          // Gleicher Importschlüssel: dieselbe Buchung kam gleichzeitig oder schon früher aus derselben Datei
          if (istSchonVorhandenFehler(error)) {
            schonVorhanden++;
            protokoll.push({ zeile: datenzeile(result.zeile), status: 'schon_vorhanden', datum: result.buchungsdatum, betrag: result.betrag, grund: 'gleicher Importschlüssel im Bestand' });
            continue;
          }
          fehler.push({ zeile: bezeichne(result), grund: `Speichern fehlgeschlagen: ${error.message}` });
          protokoll.push({ zeile: datenzeile(result.zeile), status: 'fehler', datum: result.buchungsdatum, betrag: result.betrag, grund: error.message, text: protokollText(result) });
          continue;
        }
        protokoll.push({ zeile: datenzeile(result.zeile), status: 'gespeichert', datum: result.buchungsdatum, betrag: result.betrag, zahlung_id: neu?.id ?? null });
        // Gemeldet wird erst nach dem Schreiben und nur, wenn gar kein Bezug übrig blieb (Review 28.10.2026)
        if (bezug.verworfen && !result.mietvertrag_id && !objektBezug(result)) nichtZuordenbar.push(bezeichne(roh));

        if (result.mietvertrag_id && result.iban) {
          await ibanNachtragen(result.mietvertrag_id, result.kategorie, result.iban);
        }
      } catch (e: unknown) {
        const grund = e instanceof Error ? e.message : String(e);
        if (protokoll.length === protokollVorher) {
          fehler.push({ zeile: bezeichne(roh), grund: `Übernahme fehlgeschlagen: ${grund}` });
          protokoll.push({ zeile: datenzeile(roh.zeile), status: 'fehler', datum: roh.buchungsdatum, betrag: roh.betrag, grund, text: protokollText(roh) });
        } else {
          hinweise.push(`Nach dem Speichern einer Buchung vom ${roh.buchungsdatum} schlug ein Folgeschritt fehl: ${grund}`);
        }
      }
    }

    // Was nicht angelegt wurde, steht mit Grund im Protokoll: vorhanden, vielleicht vorhanden, nicht lesbar
    for (const d of aiDuplicates) {
      protokoll.push({
        zeile: datenzeile(d.zeile),
        status: d.abgleich === 'vorhanden_abweichend' ? 'vorhanden_abweichend' : 'vorhanden',
        datum: d.buchungsdatum,
        betrag: d.betrag,
        bestand_id: d.existingId ?? null,
        grund: d.grund,
      });
    }
    aiUnsicher.forEach((u, i) => {
      if (unsicherUebernehmen?.has(i)) return;
      protokoll.push({ zeile: datenzeile(u.zeile), status: 'unsicher_nicht_uebernommen', datum: u.buchungsdatum, betrag: u.betrag, bestand_id: u.kandidaten[0] ?? null, grund: u.grund, text: protokollText(u) });
    });
    for (const u of dateiInfo?.uebersprungeneZeilen ?? []) protokoll.push({ zeile: u.zeile, status: 'nicht_lesbar', grund: u.grund });

    const zaehler = protokollZaehlen(protokoll);
    const gespeichert = zaehler.gespeichert;

    if (nichtZuordenbar.length > 0) {
      hinweise.push(
        `${nichtZuordenbar.length} Zahlung(en) ohne Vertrag gespeichert, weil die Zuordnung keinen gültigen Vertrag nannte: ` +
          nichtZuordenbar.slice(0, 3).join(' · ') +
          (nichtZuordenbar.length > 3 ? ` und ${nichtZuordenbar.length - 3} weitere` : '') +
          '. Bitte unter „Nicht zugeordnet“ zuordnen.'
      );
    }
    if (schonVorhanden > 0) {
      hinweise.push(`${schonVorhanden} Buchung(en) standen inzwischen schon im Bestand und wurden nicht noch einmal angelegt.`);
    }
    if (unsicherZuSpeichern.length > 0) {
      hinweise.push(`${unsicherZuSpeichern.length} vielleicht schon vorhandene Buchung(en) wurden auf Ihren Wunsch ohne Kategorie gespeichert — bitte unter „Alle Zahlungen“ prüfen.`);
    }

    // 3. Protokoll abschließen
    const { error: abschlussFehler } = await supabase
      .from('csv_uploads')
      .update({
        status: fehler.length > 0 ? 'teilweise_fehlgeschlagen' : 'verarbeitet',
        anzahl_datensaetze: gespeichert,
        anzahl_fehler: fehler.length,
        protokoll: protokoll as unknown as Json,
        abgeschlossen_am: new Date().toISOString(),
      })
      .eq('id', upload.id);
    if (abschlussFehler) {
      console.error('[CSV-Import] Upload-Protokoll nicht abgeschlossen:', abschlussFehler.message);
      hinweise.push('Das Importprotokoll konnte nicht abgeschlossen werden (Status „läuft“); die Zahlungen selbst sind gespeichert.');
    }

    if (fehler.length > 0) {
      console.error('[CSV-Import] Nicht gespeicherte Zeilen:', fehler);
      toast({
        title: `${fehler.length} von ${allResultsToSave.length} Zahlungen nicht gespeichert`,
        description:
          `${gespeichert} Zahlungen wurden übernommen. Nicht gespeichert wurden: ` +
          fehler.slice(0, 3).map((f) => f.zeile).join(' · ') +
          (fehler.length > 3 ? ` und ${fehler.length - 3} weitere` : '') +
          '. Diese Zahlungen fehlen im Bestand — der Rückstand der betroffenen Mieter ist dadurch zu hoch.' +
          (hinweise.length > 0 ? ` ${hinweise.join(' ')}` : ''),
        variant: 'destructive',
        duration: 60000,
      });
    }
    // Ohne Fehler meldet die Prüfmaske das Ergebnis in ihrer einen Meldung, mit diesen Hinweisen (TOAST_LIMIT 1).

    setCsvFile(null);
    setAiResults([]);
    setAiDuplicates([]);
    setAiUnsicher([]);
    setAiAbgleich(null);
    setDateiInfo(null);
    setAiSammelkonten([]);
    setAiStats(null);

    // Alle Zahlungsansichten wie nach Zuordnung und Aufteilung (Abnahmeprüfung 30.11.2026, 3.8), dazu Protokoll
    // und Klassifizierungen des Imports
    void zahlungenInvalidieren(queryClient);
    queryClient.invalidateQueries({ queryKey: ['csv-upload-history'] });
    queryClient.invalidateQueries({ queryKey: ['nebenkosten-klassifizierungen-cached'] });

    return { gesamt: allResultsToSave.length, gespeichert, fehler, hinweise };
  };

  const oeffneZuordnung = useCallback((zahlung: ZahlungZeile | ZuordnungsZahlung) => {
    setSelectedPayment({
      id: zahlung.id,
      betrag: zahlung.betrag,
      buchungsdatum: zahlung.buchungsdatum,
      empfaengername: zahlung.empfaengername || undefined,
      iban: zahlung.iban || undefined,
      verwendungszweck: zahlung.verwendungszweck || undefined,
      kategorie: zahlung.kategorie || undefined,
    });
    setAssignDialogOpen(true);
  }, []);

  // Zahlung aufteilen (17.12.2026): direkt aus Übersicht, Detailspalte und „Nicht zugeordnet“
  const [aufteilenId, setAufteilenId] = useState<string | null>(null);
  const oeffneAufteilen = useCallback((zahlung: { id: string }) => setAufteilenId(zahlung.id), []);

  const tabKlasse = "flex items-center gap-1.5 px-2.5 text-xs sm:text-sm";

  return (
    <Tabs value={activeTab} onValueChange={setActiveTab} className="flex h-dvh flex-col bg-background">
      <Seitenkopf
        kompakt
        className="shrink-0 px-4 sm:px-6"
        bereich="Finanzen"
        titel="Zahlungsverwaltung"
        beschreibung="CSV-Import, Zuordnung und Übersicht aller Buchungen"
        onZurueck={onBack}
        aktionen={
          <TabsList className="h-9 max-w-full justify-start overflow-x-auto">
            <TabsTrigger value="upload" className={tabKlasse}>
              <Upload className="h-4 w-4" />
              <span className="hidden sm:inline">CSV-Import</span>
              <span className="sm:hidden">Import</span>
            </TabsTrigger>
            <TabsTrigger value="alle" className={tabKlasse}>
              <Euro className="h-4 w-4" />
              <span className="hidden sm:inline">Alle Zahlungen</span>
              <span className="sm:hidden">Alle</span>
              {allPayments && <Badge variant="secondary" className="hidden px-1.5 tabular-nums sm:inline-flex">{allPayments.length.toLocaleString("de-DE")}</Badge>}
            </TabsTrigger>
            <TabsTrigger value="unzugeordnet" className={tabKlasse}>
              <AlertTriangle className="h-4 w-4" />
              <span className="hidden sm:inline">Nicht zugeordnet</span>
              <span className="sm:hidden">Offen</span>
              {unassignedPayments && unassignedPayments.length > 0 && (
                <Badge variant="destructive" className="px-1.5 tabular-nums">{unassignedPayments.length}</Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="nebenkosten" className={tabKlasse}>
              <Building2 className="h-4 w-4" />
              <span className="hidden sm:inline">Nebenkosten</span>
              <span className="sm:hidden">NK</span>
            </TabsTrigger>
          </TabsList>
        }
      />

      <div className="shrink-0 px-3 pt-3 empty:hidden sm:px-4">
        <ZahlungsAnomalienBanner onNavigateToZahlung={handleNavigateToZahlung} />
      </div>

      {/* Reiter 1: CSV-Import */}
      <TabsContent value="upload" className="mt-0 min-h-0 flex-1 overflow-auto p-3 sm:p-4">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Upload className="h-4 w-4 text-primary" />
                Bankbewegungen importieren
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="csv-file">Kontoumsätze (CSV)</Label>
                <Input
                  id="csv-file"
                  type="file"
                  accept=".csv"
                  onChange={handleFileChange}
                  disabled={isUploading}
                  className="mt-2 cursor-pointer file:cursor-pointer"
                />
                <p className="mt-2 text-xs text-muted-foreground">
                  {csvFile
                    ? `Ausgewählt: ${csvFile.name} (${(csvFile.size / 1024).toFixed(1)} KB)`
                    : "Die Datei wird geprüft und jede Buchung mit einem Zuordnungsvorschlag angezeigt, bevor etwas gespeichert wird."}
                </p>
              </div>

              <Button onClick={handleProcessCsv} disabled={!csvFile || isUploading} className="w-full">
                <Bot className={cn("h-4 w-4", isUploading && "animate-pulse")} />
                {isUploading ? "Zahlungen werden analysiert …" : "Zuordnungsvorschläge erstellen"}
              </Button>

              {/* Prüfmodus (17.12.2026): historische Bankdateien gegen den Bestand abgleichen, ohne zu speichern */}
              <div className="border-t pt-3">
                <Button variant="outline" onClick={() => setPruefungOffen(true)} className="w-full">
                  <FileText className="h-4 w-4" />
                  Bankdateien abgleichen (ohne Speichern)
                </Button>
                <p className="mt-2 text-xs text-muted-foreground">
                  Zeigt für eine oder mehrere CSV-Dateien, welche Buchungen fehlen, vorhanden, vielleicht doppelt oder nicht eindeutig sind.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <FileText className="h-4 w-4 text-muted-foreground" />
                Import-Historie
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {uploadHistory && uploadHistory.length > 0 ? (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="h-9 text-xs">Datei</TableHead>
                        <TableHead className="h-9 text-xs">Zeitraum</TableHead>
                        <TableHead className="h-9 text-right text-xs">Buchungen</TableHead>
                        <TableHead className="h-9 text-xs">Status</TableHead>
                        <TableHead className="h-9 text-right text-xs">Hochgeladen</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {uploadHistory.map((upload, idx) => (
                        <TableRow
                          key={upload.id}
                          className="cursor-pointer text-sm"
                          onClick={() => {
                            setGewaehlterUploadId(upload.id);
                            setLastUploadReviewOpen(true);
                          }}
                          title="Ergebnis und Protokoll dieses Imports anzeigen"
                        >
                          <TableCell className="py-2 font-medium">
                            <span className="flex items-center gap-2">
                              <span className="max-w-[26rem] truncate" title={upload.dateiname}>{upload.dateiname}</span>
                              {idx === 0 && <span className="shrink-0 text-xs font-normal text-primary">Ergebnis ansehen</span>}
                            </span>
                          </TableCell>
                          <TableCell className="whitespace-nowrap py-2 text-muted-foreground tabular-nums">
                            {upload.zeitraum_von && upload.zeitraum_bis
                              ? `${formatIsoDatum(upload.zeitraum_von)} – ${formatIsoDatum(upload.zeitraum_bis)}`
                              : upload.zeitraum_von
                                ? formatIsoDatum(upload.zeitraum_von)
                                : '–'}
                          </TableCell>
                          <TableCell
                            className="py-2 text-right text-muted-foreground tabular-nums"
                            title={
                              upload.abgeschlossen_am
                                ? `gespeichert ${upload.anzahl_datensaetze ?? 0} · schon vorhanden ${(upload.anzahl_vorhanden ?? 0) + (upload.anzahl_abweichend ?? 0)} · vielleicht vorhanden ${upload.anzahl_unsicher ?? 0} · nicht lesbar ${upload.zeilen_uebersprungen ?? 0} · Fehler ${upload.anzahl_fehler ?? 0}`
                                : undefined
                            }
                          >
                            {upload.anzahl_datensaetze ?? '–'}
                            {upload.zeilen_datei != null && (
                              <span className="text-xs"> / {upload.zeilen_datei}</span>
                            )}
                          </TableCell>
                          <TableCell className="py-2">
                            {upload.status === 'laeuft' ? (
                              // Protokoll ohne Abschluss: Übernahme abgebrochen (Fenster geschlossen, Netz weg)
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive" title="Die Übernahme wurde nicht abgeschlossen. Die Datei erneut einlesen: Vorhandenes wird nicht doppelt angelegt.">
                                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                nicht abgeschlossen
                              </span>
                            ) : (upload.anzahl_unsicher ?? 0) > 0 && upload.status === 'verarbeitet' ? (
                              <span className="text-xs text-muted-foreground" title="Buchungen, die vielleicht schon im Bestand standen, wurden nicht übernommen (Protokoll im Ergebnis).">
                                verarbeitet · {upload.anzahl_unsicher} offen
                              </span>
                            ) : upload.status === 'teilweise_fehlgeschlagen' ? (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive">
                                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                teilweise fehlgeschlagen
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">{upload.status ?? '–'}</span>
                            )}
                          </TableCell>
                          <TableCell className="whitespace-nowrap py-2 text-right text-muted-foreground tabular-nums">
                            {upload.hochgeladen_am ? format(new Date(upload.hochgeladen_am), 'dd.MM.yyyy HH:mm') : '–'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <p className="px-6 pb-6 text-sm text-muted-foreground">Noch kein Import durchgeführt.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </TabsContent>

      {/* Reiter 2: Alle Zahlungen */}
      <TabsContent value="alle" className="mt-0 min-h-0 flex-1">
        <ZahlungenArbeitsplatz
          zahlungen={allPayments}
          laedt={allPaymentsLoading}
          fehler={allPaymentsError}
          onZuordnen={oeffneZuordnung}
          onAufteilen={oeffneAufteilen}
          sprungZiel={sprungZiel}
        />
      </TabsContent>

      {/* Reiter 3: Nicht zugeordnete Mietzahlungen */}
      <TabsContent value="unzugeordnet" className="mt-0 min-h-0 flex-1 overflow-auto p-3 sm:p-4">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <CardTitle className="flex items-center gap-2 text-base">
                  <AlertTriangle className="h-4 w-4 text-warning" />
                  Nicht zugeordnete Mietzahlungen
                  {unassignedPayments && (
                    <span className="text-sm font-normal text-muted-foreground tabular-nums">({filteredUnassignedPayments?.length || 0})</span>
                  )}
                </CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  Als Miete, Mietkaution, Rücklastschrift oder BKA erkannt, aber ohne Mietvertrag — der Rückstand der Mieter stimmt erst nach der Zuordnung.
                </p>
              </div>
              <div className="relative w-full shrink-0 sm:w-72">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  placeholder="Suchen …"
                  aria-label="Nicht zugeordnete Zahlungen durchsuchen"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="h-9 pl-8"
                />
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {unassignedLoading ? (
              <p className="p-8 text-center text-sm text-muted-foreground">Lade Zahlungen …</p>
            ) : unassignedError ? (
              <div className="p-8 text-center">
                <AlertTriangle className="mx-auto mb-2 h-8 w-8 text-destructive" aria-hidden="true" />
                <p className="font-medium text-destructive">Zahlungen konnten nicht geladen werden</p>
              </div>
            ) : filteredUnassignedPayments?.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">
                {searchTerm ? "Keine Zahlung entspricht der Suche." : "Alle Mietzahlungen sind zugeordnet."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="h-9 whitespace-nowrap text-xs">Datum</TableHead>
                      <TableHead className="h-9 whitespace-nowrap text-right text-xs">Betrag</TableHead>
                      <TableHead className="hidden h-9 text-xs sm:table-cell">IBAN</TableHead>
                      <TableHead className="h-9 text-xs">Von / An</TableHead>
                      <TableHead className="hidden h-9 text-xs md:table-cell">Verwendungszweck</TableHead>
                      <TableHead className="h-9 text-xs">Kategorie</TableHead>
                      <TableHead className="h-9 text-right text-xs">Aktion</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredUnassignedPayments?.map((payment) => (
                      <TableRow key={payment.id} className="text-sm">
                        <TableCell className="whitespace-nowrap py-2 tabular-nums">{formatIsoDatum(payment.buchungsdatum)}</TableCell>
                        <TableCell className={cn("whitespace-nowrap py-2 text-right font-medium tabular-nums", payment.betrag < 0 ? "text-destructive" : "text-success")}>
                          {formatEuro(payment.betrag)}
                        </TableCell>
                        <TableCell className="hidden py-2 font-mono text-xs sm:table-cell">{payment.iban || '–'}</TableCell>
                        <TableCell className="max-w-[10rem] truncate py-2" title={payment.empfaengername ?? undefined}>{payment.empfaengername || '–'}</TableCell>
                        <TableCell className="hidden max-w-xs truncate py-2 text-muted-foreground md:table-cell" title={payment.verwendungszweck ?? undefined}>{payment.verwendungszweck || '–'}</TableCell>
                        <TableCell className="py-2">
                          <PaymentKategorieEditor
                            paymentId={payment.id}
                            currentKategorie={payment.kategorie}
                            currentImmobilieId={payment.immobilie_id}
                            // Neu geladen wird im Editor selbst (zahlungenInvalidieren, 30.11.2026)
                            compact
                          />
                        </TableCell>
                        <TableCell className="space-x-1.5 whitespace-nowrap py-2 text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8"
                            title="Auf mehrere Verträge, Objekte oder Kostenarten aufteilen"
                            onClick={() => oeffneAufteilen(payment)}
                          >
                            Aufteilen
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8"
                            onClick={() =>
                              oeffneZuordnung({
                                id: payment.id,
                                betrag: payment.betrag,
                                buchungsdatum: payment.buchungsdatum,
                                empfaengername: payment.empfaengername ?? undefined,
                                iban: payment.iban ?? undefined,
                                verwendungszweck: payment.verwendungszweck ?? undefined,
                                kategorie: payment.kategorie ?? undefined,
                              })
                            }
                          >
                            Zuordnen
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      {/* Reiter 4: Nebenkosten (Nichtmiete-Zahlungen) */}
      <TabsContent value="nebenkosten" className="mt-0 min-h-0 flex-1">
        <NebenkostenArbeitsplatz />
      </TabsContent>

      {/* Assign Payment Dialog */}
      <AssignPaymentDialog
        open={assignDialogOpen}
        onOpenChange={(open) => {
          setAssignDialogOpen(open);
          if (!open) {
            queryClient.invalidateQueries({ queryKey: ['unassigned-payments'] });
            queryClient.invalidateQueries({ queryKey: ['zahlungen-overview'] });
          }
        }}
        payment={selectedPayment}
      />

      <ZahlungAufteilenDialog
        open={aufteilenId !== null}
        onOpenChange={(offen) => !offen && setAufteilenId(null)}
        zahlungId={aufteilenId}
      />

      {/* AI Assignment Results Modal */}
      {aiStats && (
        <PaymentAssignmentResultsModal
          open={resultsModalOpen}
          onOpenChange={setResultsModalOpen}
          results={aiResults}
          duplicates={aiDuplicates}
          stats={aiStats}
          dateiname={csvFile?.name}
          unsicher={aiUnsicher}
          onApply={handleApplyAssignments}
        />
      )}

      <BankabgleichPruefung open={pruefungOffen} onOpenChange={setPruefungOffen} />

      {/* Last Upload Review Modal */}
      {lastUpload && (
        <LastUploadReviewModal
          open={lastUploadReviewOpen}
          onOpenChange={setLastUploadReviewOpen}
          upload={lastUpload}
        />
      )}
    </Tabs>
  );
}
