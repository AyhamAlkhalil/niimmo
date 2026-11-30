import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Euro,
  Loader2,
  FileText,
  Mail,
  Home,
  Users,
  ArrowUp,
  ArrowDown,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  Download,
  Receipt,
  Calculator,
} from "lucide-react";
import { format, parseISO } from "date-fns";
import { de } from "date-fns/locale";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  generateNebenkostenAbrechnungPdf,
  type NebenkostenAbrechnungPdfData,
  type NebenkostenKostenDetail,
} from "@/utils/nebenkostenAbrechnungPdfGenerator";
import {
  BETRKV_KATEGORIEN,
  findeKategorieNachName,
  istBerechenbarerSchluessel,
  type NebenkostenKategorie,
} from "./nebenkostenKategorien";
import {
  berechneAnteil,
  aufCentVerteilen,
  berechneBezugsgroessen,
  berechneVorauszahlungen,
  vorauszahlungText,
  ohneBetriebskostenabrechnung,
  type BetriebskostenAenderung,
  type VorauszahlungsAbschnitt,
  bezugsgroesseFuerSchluessel,
  istAlleinnutzung,
  personenzahlErforderlich,
  rechnerischePersonen,
  ermittlePerioden,
  istAbrechnungsfristAbgelaufen,
  istAbrechnungsjahrAbgelaufen,
  traegtBetriebskosten,
  kostenAnteilImZeitraum,
  tageInZeitraum,
  objektAdresseEinzeilig,
  objektAdresseZeilen,
  nachsendeAdresseZeilen,
  type Bezugsgroessen,
  type Nutzungsperiode,
  type VerteilerSchluessel,
} from "@/utils/nebenkostenBerechnung";
import { nichtUmgelegteKategorien } from "@/utils/mietvertrag/datenAusDb";
import { useKostenpositionen, useNebenkostenVerbrauch, positionenImZeitraum } from "@/hooks/useNebenkostenDaten";
import {
  verbrauchFuer,
  verbrauchsBezug,
  verbrauchSperrgrund,
  type VerbrauchsBezug,
} from "@/utils/nebenkostenVerbrauch";
import { trenneKostenartenNachSumme } from "@/utils/nebenkostenGutschrift";
import { mailadressenDerMieter } from "@/utils/kuendigungsbestaetigung";
import { edgeFehlertext } from "@/utils/edgeFehler";
import { alleSeiten } from "@/utils/supabaseSeiten";
import {
  ausschlussText,
  eintragbareNachzahlung,
  forderbareNachzahlung,
  fristEndeText,
  istLetzterFristtag,
  mitteilungsstand,
  planeBkaForderungen,
  uebersprungZeile,
  type AbrechnungsMitteilung,
  type BkaKandidat,
  type Mitteilungsstand,
} from "@/utils/nebenkostenFrist";
import {
  einheitlicheVorauszahlung,
  festgestellteJeVertrag,
  monatText,
  monateMitSpaetererErhoehung,
  monatsmietenJeVertrag,
  pruefeVorauszahlungsMonate,
  spaetesteKaltmieteErhoehung,
  ungeklaerteMonate,
  vorauszahlungImMonat,
  type FestgestellteVorauszahlung,
  type MietkontoForderung,
  type VorauszahlungsMonat,
} from "@/utils/nebenkostenVorauszahlungPruefung";
import { NebenkostenVorauszahlungDialog } from "./NebenkostenVorauszahlungDialog";
import { NebenkostenZugangDialog } from "./NebenkostenZugangDialog";
import { festgestellteVorauszahlungKey, speichereFestgestellteVorauszahlung } from "@/hooks/useNebenkostenDaten";

interface NebenkostenStep3AbrechnungProps {
  immobilieId: string;
  selectedYear: number;
}

interface MieterAbrechnung {
  /** Stabile Zeilen-ID, auch für Leerstandszeilen. */
  id: string;
  mietvertragId: string | null;
  mieterNamen: string[];
  mieterEmails: string[];
  empfaengerAdresse: string[];
  einheitName: string;
  periode: Nutzungsperiode;
  anzahlMonate: number;
  monatlicheVorauszahlung: number;
  /** Monate mit gleicher Vorauszahlung (Verlauf seit 30.10.2026) */
  vorauszahlungsAbschnitte: VorauszahlungsAbschnitt[];
  vorauszahlungenGesamt: number;
  kostenDetails: NebenkostenKostenDetail[];
  kostenAnteilGesamt: number;
  saldo: number;
  isLeerstand: boolean;
  /** Pauschal- oder Inklusivmiete: keine Abrechnung, der Anteil bleibt beim Vermieter (30.10.2026) */
  ohneAbrechnung: 'pauschale' | 'inklusiv' | null;
  /** Anteil der Arten, die der Vertrag nicht umlegt — trägt der Vermieter */
  nichtUmgelegt: number;
  /** Jeder Monat der Periode: Mietkonto gegen Kaltmiete + angerechnete Vorauszahlung (30.11.2026, Befund 2.3) */
  vorauszahlungsMonate: VorauszahlungsMonat[];
  /** Volle Monate, die nicht zum Mietkonto passen und weder Verlauf noch Feststellung decken — sperren den Vertrag */
  vorauszahlungUngeklaert: VorauszahlungsMonat[];
}

/** Zeile aus nebenkosten_abrechnungen; die Spalten zur Frist kennt types.ts noch nicht (Migration 20261130150000) */
type VersandZeile = AbrechnungsMitteilung & {
  mietvertrag_id: string;
  versandt_am: string | null;
  pdf_erstellt_am: string | null;
  post_zugestellt_am?: string | null;
  saldo: number | string | null;
};

interface KategorieKosten {
  kategorieId: string;
  name: string;
  betrkvNummer?: string;
  pdfName: string;
  schluessel: VerteilerSchluessel;
  /** Bereits auf den Abrechnungszeitraum heruntergerechnet. */
  total: number;
  /** Darin verrechnete Gutschriften der Versorger (Summe der negativen Positionen, <= 0). */
  gutschriften: number;
}

/** Kostenart einer Position, wie sie Schritt 3 gruppiert — auch für die Anteile. */
function kategorieDerPosition(art: { id: string; name: string; verteilerschluessel_art: string | null }) {
  const kategorie: NebenkostenKategorie | undefined = findeKategorieNachName(art.name);
  return {
    kategorie,
    kategorieId: kategorie?.id ?? `custom_${art.id}`,
    name: kategorie?.name ?? art.name ?? "Sonstige Betriebskosten",
    schluessel: (art.verteilerschluessel_art || kategorie?.schluessel || "qm") as VerteilerSchluessel,
  };
}

function mieterNamenText(namen: string[]): string {
  if (namen.length === 0) return "Unbekannter Mieter";
  if (namen.length === 1) return namen[0];
  return `${namen.slice(0, -1).join(", ")} und ${namen[namen.length - 1]}`;
}

export function NebenkostenStep3Abrechnung({
  immobilieId,
  selectedYear,
}: NebenkostenStep3AbrechnungProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set());
  const [loadingPdf, setLoadingPdf] = useState<Set<string>>(new Set());
  const [loadingEmail, setLoadingEmail] = useState<Set<string>>(new Set());
  const [forderungenDialogOpen, setForderungenDialogOpen] = useState(false);
  // Abrechnung, deren Vorauszahlung gerade festgestellt wird (NebenkostenVorauszahlungDialog)
  const [vorauszahlungFuer, setVorauszahlungFuer] = useState<string | null>(null);
  // Abrechnung, deren Zugang per Post bestätigt wird (NebenkostenZugangDialog)
  const [zugangFuer, setZugangFuer] = useState<string | null>(null);
  const [bestaetigtWird, setBestaetigtWird] = useState<string | null>(null);

  const yearStart = `${selectedYear}-01-01`;
  const yearEnd = `${selectedYear}-12-31`;
  const abrStart = parseISO(yearStart);
  const abrEnde = parseISO(yearEnd);
  const gesamtTage = tageInZeitraum(abrStart, abrEnde);

  const { data: immobilie } = useQuery({
    queryKey: ["immobilie-abrechnung", immobilieId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("immobilien")
        .select("id, adresse, name, strasse, hausnummer, plz, ort")
        .eq("id", immobilieId)
        .single();
      if (error) throw error;
      return data;
    },
  });

  const { data: einheiten, isLoading: einheitenLoading } = useQuery({
    queryKey: ["einheiten-step3", immobilieId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("einheiten")
        .select("id, zaehler, qm, einheitentyp")
        .eq("immobilie_id", immobilieId);
      if (error) throw error;
      // Garagen und Stellplätze tragen keine Betriebskosten des Hauses (traegtBetriebskosten)
      return (data || []).filter((e) => traegtBetriebskosten(e.einheitentyp));
    },
  });

  // Alle Verträge, die den Abrechnungszeitraum berühren — inkl. kuendigungsdatum,
  // vertraglicher Personenzahl und Nachsendeadresse.
  const { data: mietvertraege, isLoading: vertraegeLoading } = useQuery({
    queryKey: ["mietvertraege-step3", immobilieId, selectedYear],
    queryFn: async () => {
      const einheitIds = einheiten?.map((e) => e.id) || [];
      if (einheitIds.length === 0) return [];

      const { data, error } = await supabase
        .from("mietvertrag")
        .select(`
          id,
          einheit_id,
          kaltmiete,
          letzte_mieterhoehung_am,
          betriebskosten,
          start_datum,
          ende_datum,
          kuendigungsdatum,
          anzahl_personen,
          neue_anschrift,
          status,
          betriebskosten_modus,
          betriebskosten_positionen,
          mietvertrag_mieter(
            mieter:mieter_id(id, vorname, nachname, hauptmail, weitere_mails)
          )
        `)
        .in("einheit_id", einheitIds);

      if (error) throw error;
      return data || [];
    },
    enabled: !!einheiten && einheiten.length > 0,
  });

  // Verlauf der Vorauszahlung (seit 30.10.2026): Ein Ladefehler sperrt die Abrechnung, statt still mit dem heutigen
  // Betrag für das ganze Jahr zu rechnen
  const { data: bkVerlauf, isLoading: verlaufLoading, isError: verlaufFehler } = useQuery({
    queryKey: ["betriebskosten-verlauf-step3", immobilieId, mietvertraege?.map((mv) => mv.id).join(",")],
    queryFn: async () => {
      const ids = mietvertraege?.map((mv) => mv.id) || [];
      if (ids.length === 0) return [] as (BetriebskostenAenderung & { mietvertrag_id: string })[];
      return alleSeiten<BetriebskostenAenderung & { mietvertrag_id: string }>((von, bis, mitZaehlung) =>
        supabase
          .from("betriebskosten_verlauf")
          .select("mietvertrag_id, gueltig_ab, betriebskosten_alt, betriebskosten_neu, created_at", mitZaehlung ? { count: "exact" } : undefined)
          .in("mietvertrag_id", ids)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(von, bis)
      );
    },
    enabled: !!mietvertraege,
  });
  const verlaufJeVertrag = useMemo(() => {
    const je = new Map<string, BetriebskostenAenderung[]>();
    for (const a of bkVerlauf ?? []) je.set(a.mietvertrag_id, [...(je.get(a.mietvertrag_id) ?? []), a]);
    return je;
  }, [bkVerlauf]);

  // Monatsmieten des Jahres im Mietkonto (30.11.2026, Befund 2.3): Gegen sie wird die angerechnete Vorauszahlung je
  // Monat geprüft. Seitenweise, die Tabelle wächst. Ein Ladefehler sperrt, statt ungeprüft abzurechnen.
  const vertragIdsSchluessel = mietvertraege?.map((mv) => mv.id).join(",");
  const { data: mietkontoForderungen, isLoading: mietkontoLaedt, isError: mietkontoFehler } = useQuery({
    queryKey: ["mietkonto-step3", immobilieId, selectedYear, vertragIdsSchluessel],
    queryFn: async () => {
      const ids = mietvertraege?.map((mv) => mv.id) || [];
      if (ids.length === 0) return [] as MietkontoForderung[];
      return alleSeiten<MietkontoForderung>((von, bis, mitZaehlung) =>
        supabase
          .from("mietforderungen")
          .select("id, mietvertrag_id, sollmonat, sollbetrag, typ, ruecklastschrift_am", mitZaehlung ? { count: "exact" } : undefined)
          .in("mietvertrag_id", ids)
          .gte("sollmonat", yearStart)
          .lte("sollmonat", `${selectedYear}-12-01`)
          .order("id", { ascending: true })
          .range(von, bis)
      );
    },
    enabled: !!mietvertraege,
  });
  const mietkontoJeVertrag = useMemo(
    () => monatsmietenJeVertrag(mietkontoForderungen ?? []),
    [mietkontoForderungen]
  );

  // Von Hand festgestellte Vorauszahlungen (Tabelle seit 30.11.2026, noch nicht in types.ts)
  const festgestelltKey = [...festgestellteVorauszahlungKey(immobilieId, selectedYear), vertragIdsSchluessel];
  const { data: festgestellteZeilen, isLoading: festgestelltLaedt, isError: festgestelltFehler } = useQuery({
    queryKey: festgestelltKey,
    queryFn: async () => {
      const ids = mietvertraege?.map((mv) => mv.id) || [];
      if (ids.length === 0) return [] as FestgestellteVorauszahlung[];
      return alleSeiten<FestgestellteVorauszahlung>((von, bis, mitZaehlung) =>
        (supabase as unknown as SupabaseClient)
          .from("betriebskosten_vorauszahlung_monate")
          .select("id, mietvertrag_id, monat, betrag", mitZaehlung ? { count: "exact" } : undefined)
          .in("mietvertrag_id", ids)
          .gte("monat", yearStart)
          .lte("monat", `${selectedYear}-12-01`)
          .order("id", { ascending: true })
          .range(von, bis)
      );
    },
    enabled: !!mietvertraege,
  });
  const festgestelltJeVertrag = useMemo(
    () => festgestellteJeVertrag(festgestellteZeilen ?? []),
    [festgestellteZeilen]
  );

  // Wirksame Kaltmieterhöhungen (Review 30.11.2026): Monate davor, deren Mietkonto zur früheren Kaltmiete +
  // Vorauszahlung passt, sperren nicht. Ein Ladefehler lässt sie gesperrt — der sichere Weg.
  const { data: erhoehungen, isLoading: erhoehungenLaedt } = useQuery({
    queryKey: ["mieterhoehungen-step3", immobilieId, vertragIdsSchluessel],
    queryFn: async () => {
      const ids = mietvertraege?.map((mv) => mv.id) || [];
      if (ids.length === 0) return [];
      return alleSeiten<{ id: string; mietvertrag_id: string; wirksam_ab: string; alte_kaltmiete: number }>(
        (von, bis, mitZaehlung) =>
          supabase
            .from("mieterhoehungen")
            .select("id, mietvertrag_id, wirksam_ab, alte_kaltmiete", mitZaehlung ? { count: "exact" } : undefined)
            .in("mietvertrag_id", ids)
            .eq("status", "wirksam")
            .order("id", { ascending: true })
            .range(von, bis)
      );
    },
    enabled: !!mietvertraege,
  });
  const erhoehungenJeVertrag = useMemo(() => {
    const je = new Map<string, { wirksam_ab: string; alte_kaltmiete: number }[]>();
    for (const e of erhoehungen ?? []) je.set(e.mietvertrag_id, [...(je.get(e.mietvertrag_id) ?? []), e]);
    return je;
  }, [erhoehungen]);

  const { data: alleKostenpositionen, isLoading: kostenLoading } =
    useKostenpositionen(immobilieId);

  // Erfasster Verbrauch je Kostenart und Nutzungsperiode (seit 10.11.2026). Ein Ladefehler sperrt unten.
  const {
    data: verbrauchErfassungen,
    isLoading: verbrauchLoading,
    isError: verbrauchFehler,
  } = useNebenkostenVerbrauch(immobilieId, selectedYear);

  // Positionen, die den Abrechnungszeitraum ÜBERLAPPEN. Der frühere Filter
  // (Zeitraum vollständig innerhalb des Jahres) ließ jahresübergreifende
  // Abrechnungen wie Heizperioden komplett unter den Tisch fallen.
  const kostenpositionen = useMemo(
    () =>
      positionenImZeitraum(alleKostenpositionen, abrStart, abrEnde).filter(
        (kp) => kp.ist_umlagefaehig
      ),
    [alleKostenpositionen, abrStart, abrEnde]
  );

  const { data: versandStatus } = useQuery({
    queryKey: ["nebenkosten-abrechnungen-status", immobilieId, selectedYear],
    queryFn: async () => {
      const mietvertragIds = mietvertraege?.map((mv) => mv.id) || [];
      if (mietvertragIds.length === 0) return [];
      const { data, error } = await supabase
        .from("nebenkosten_abrechnungen")
        .select("*")
        .in("mietvertrag_id", mietvertragIds)
        .eq("abrechnungsjahr", selectedYear);
      if (error) throw error;
      return (data || []) as unknown as VersandZeile[];
    },
    enabled: !!mietvertraege && mietvertraege.length > 0,
  });

  // Aus den atomisierten Feldern, nicht aus dem Freitext: der führt PLZ und Ort
  // voran ("29227 Celle, Burger Landstraße 18") und ergäbe zerlegt eine
  // vertauschte Briefanschrift.
  const immobilieAdresse = immobilie ? objektAdresseEinzeilig(immobilie) : "";
  const objektAdressZeilen = immobilie ? objektAdresseZeilen(immobilie) : [];

  // ── Nutzungsperioden je Einheit (Verträge + Leerstand) ─────────────────────
  const { perioden, ueberschneidungen } = useMemo(() => {
    if (!einheiten || !mietvertraege) {
      return { perioden: [], ueberschneidungen: [] as { vertragA: string; vertragB: string }[] };
    }

    const alle: {
      periode: Nutzungsperiode;
      mietvertragId: string | null;
      einheitId: string;
    }[] = [];
    const konflikte: { vertragA: string; vertragB: string }[] = [];

    einheiten.forEach((einheit) => {
      const vertraege = mietvertraege.filter((mv) => mv.einheit_id === einheit.id);
      const ergebnis = ermittlePerioden(einheit, vertraege, abrStart, abrEnde);

      ergebnis.vertragsPerioden.forEach((p) =>
        alle.push({ periode: p, mietvertragId: p.mietvertragId, einheitId: einheit.id })
      );
      ergebnis.leerstandsPerioden.forEach((p) =>
        alle.push({ periode: p, mietvertragId: null, einheitId: einheit.id })
      );
      konflikte.push(...ergebnis.ueberschneidungen);
    });

    return { perioden: alle, ueberschneidungen: konflikte };
  }, [einheiten, mietvertraege, abrStart, abrEnde]);

  const bezugsgroessen: Bezugsgroessen = useMemo(
    () =>
      berechneBezugsgroessen(
        einheiten || [],
        perioden.map((p) => p.periode),
        gesamtTage
      ),
    [einheiten, perioden, gesamtTage]
  );

  // ── Kosten je BetrKV-Kategorie, anteilig auf den Abrechnungszeitraum ───────
  const { kostenProKategorie, negativeKostenarten } = useMemo(() => {
    const map = new Map<string, KategorieKosten>();

    kostenpositionen.forEach((kp) => {
      const art = kp.nebenkostenart;
      // Ohne Kostenart zeigen Schritt 1 und 2 die Position nicht; bis zum 27.10.2026 legte Schritt 3
      // sie trotzdem still als „Sonstige Betriebskosten“ nach Fläche um (live 24 € in Celle 2026).
      // Jetzt wie in den Schritten davor nicht umgelegt, aber unten benannt.
      if (!art) return;
      const { kategorie, kategorieId, name, schluessel } = kategorieDerPosition(art);

      // Gutschriften der Versorger (negative Positionen) zählen seit 28.10.2026 mit und
      // mindern die Kosten ihrer Art. Bis dahin fiel jede Position <= 0 heraus und die
      // vollen Abschläge wurden umgelegt. Geprüft wird unten die Summe je Kostenart.
      const betrag = kostenAnteilImZeitraum(kp, abrStart, abrEnde);
      if (betrag === 0) return;
      const gutschrift = betrag < 0 ? betrag : 0;

      const vorhanden = map.get(kategorieId);
      if (vorhanden) {
        vorhanden.total += betrag;
        vorhanden.gutschriften += gutschrift;
      } else {
        map.set(kategorieId, {
          kategorieId,
          name,
          betrkvNummer: kategorie?.betrkvNummer,
          pdfName: kategorie?.pdfName ?? name,
          schluessel,
          total: betrag,
          gutschriften: gutschrift,
        });
      }
    });

    // Nur eine positive Summe je Kostenart wird umgelegt. Übersteigen die
    // Gutschriften die Kosten, bleibt die Art draußen und wird oben gemeldet.
    const { umzulegen, negativ } = trenneKostenartenNachSumme(map.values());
    return {
      kostenProKategorie: new Map(umzulegen.map((k) => [k.kategorieId, k] as const)),
      negativeKostenarten: negativ,
    };
  }, [kostenpositionen, abrStart, abrEnde]);

  // Je Kostenart mit Schlüssel „verbrauch“ der eingetragene Wert jeder Nutzungsperiode, in der Reihenfolge von
  // `perioden` — Index i gehört zu perioden[i] und abrechnungen[i]
  const verbrauchJeKategorie = useMemo(() => {
    const je = new Map<string, VerbrauchsBezug>();
    const zuordnung = perioden.map(({ periode, mietvertragId }) => ({ ...periode, mietvertragId }));
    kostenProKategorie.forEach((kategorie) => {
      if (kategorie.schluessel !== "verbrauch") return;
      je.set(kategorie.kategorieId, verbrauchsBezug(verbrauchErfassungen ?? [], kategorie.kategorieId, zuordnung));
    });
    return je;
  }, [kostenProKategorie, perioden, verbrauchErfassungen]);

  const ohneKostenart = useMemo(
    () => kostenpositionen.filter((kp) => !kp.nebenkostenart && kostenAnteilImZeitraum(kp, abrStart, abrEnde) !== 0),
    [kostenpositionen, abrStart, abrEnde]
  );
  // Kosten und Gutschriften getrennt nennen (28.10.2026): Eine Gutschrift ohne Kostenart
  // ergäbe sonst „über -45,00 €“. Sie sperrt nichts, sie wird nur nicht umgelegt.
  const ohneKostenartAnteile = ohneKostenart.map((kp) => kostenAnteilImZeitraum(kp, abrStart, abrEnde));
  const ohneKostenartKosten = ohneKostenartAnteile.filter((b) => b > 0).reduce((s, b) => s + b, 0);
  const ohneKostenartGutschriften = ohneKostenartAnteile.filter((b) => b < 0).reduce((s, b) => s + b, 0);
  const euroText = (b: number) => b.toFixed(2).replace(".", ",");

  const gesamtkostenUmlagefaehig = useMemo(
    () => Array.from(kostenProKategorie.values()).reduce((s, k) => s + k.total, 0),
    [kostenProKategorie]
  );

  // Cent-genaue Anteile je Kostenart und Nutzungsperiode: Die Anteile ergeben zusammen genau die
  // Gesamtkosten (aufCentVerteilen), statt einzeln gerundet um Cent abzuweichen
  const anteilCent = useMemo(() => {
    const ergebnis = new Map<string, number[]>();
    kostenProKategorie.forEach((kategorie) => {
      ergebnis.set(
        kategorie.kategorieId,
        aufCentVerteilen(
          perioden.map(
            ({ periode }, i) =>
              kategorie.total *
              berechneAnteil(periode, kategorie.schluessel, bezugsgroessen, verbrauchFuer(verbrauchJeKategorie.get(kategorie.kategorieId), i)) *
              100
          )
        )
      );
    });
    return ergebnis;
  }, [kostenProKategorie, perioden, bezugsgroessen, verbrauchJeKategorie]);

  // ── Abrechnung je Nutzungsperiode ──────────────────────────────────────────
  const abrechnungen: MieterAbrechnung[] = useMemo(() => {
    if (!einheiten || !mietvertraege) return [];

    return perioden.map(({ periode, mietvertragId, einheitId }, periodenIndex) => {
      const einheit = einheiten.find((e) => e.id === einheitId);
      const vertrag = mietvertragId
        ? mietvertraege.find((mv) => mv.id === mietvertragId)
        : undefined;

      const kostenDetails: NebenkostenKostenDetail[] = [];
      let kostenAnteilGesamt = 0;
      let nichtUmgelegt = 0;
      const ohneAbrechnung = vertrag ? ohneBetriebskostenabrechnung(vertrag.betriebskosten_modus) : null;
      const nichtVereinbart = nichtUmgelegteKategorien(vertrag?.betriebskosten_positionen);

      kostenProKategorie.forEach((kategorie) => {
        const verbrauch = verbrauchFuer(verbrauchJeKategorie.get(kategorie.kategorieId), periodenIndex);
        const anteil = berechneAnteil(periode, kategorie.schluessel, bezugsgroessen, verbrauch);
        const anteilBetrag = (anteilCent.get(kategorie.kategorieId)?.[periodenIndex] ?? 0) / 100;
        if (anteilBetrag <= 0) return;
        // Im Vertrag ausdrücklich nicht umgelegt (30.10.2026): Der Anteil bleibt beim Vermieter. Zugeordnet über die
        // Kostenart, nicht die Nummer — Vertrag und BetrKV zählen ab 2.17 verschieden (06.11.2026)
        if (nichtVereinbart.has(kategorie.kategorieId)) {
          nichtUmgelegt += anteilBetrag;
          return;
        }

        kostenAnteilGesamt += anteilBetrag;
        const bezug = bezugsgroesseFuerSchluessel(kategorie.schluessel, periode, bezugsgroessen, verbrauch);

        kostenDetails.push({
          betrkvNummer: kategorie.betrkvNummer,
          kategorieName: kategorie.name,
          gesamtKosten: kategorie.total,
          // Nur die Beschriftung wechselt; gespeichert wird weiter 'personen'.
          verteilerschluessel: istAlleinnutzung(kategorie.schluessel, periode, bezugsgroessen)
            ? "alleinnutzung"
            : kategorie.schluessel,
          anteilProzent: anteil * 100,
          anteilBetrag,
          einheitenGesamt: bezug.gesamt,
          ihreEinheiten: bezug.anteilig,
          nutzungsdauerProzent:
            bezugsgroessen.gesamtTage > 0
              ? (periode.tage / bezugsgroessen.gesamtTage) * 100
              : 0,
        });
      });

      // Je Monat der Betrag, den das Mietkonto verlangt hat: von Hand festgestellt (seit 30.11.2026), sonst aus dem
      // Verlauf (betriebskosten_verlauf), sonst der heutige; ohne Abrechnung keine
      const verlauf = mietvertragId ? verlaufJeVertrag.get(mietvertragId) : undefined;
      const festgestellt = mietvertragId ? festgestelltJeVertrag.get(mietvertragId) : undefined;
      const monatlicheVorauszahlung = ohneAbrechnung ? 0 : Number(vertrag?.betriebskosten) || 0;
      const vorauszahlung = ohneAbrechnung
        ? { betrag: 0, monate: 0, abschnitte: [] as VorauszahlungsAbschnitt[] }
        : berechneVorauszahlungen(
            (monat) => vorauszahlungImMonat(vertrag?.betriebskosten, verlauf, festgestellt, monat),
            periode.von,
            periode.bis
          );
      // Passt die angerechnete Vorauszahlung je vollem Monat zum Mietkonto? (Befund 2.3) Nur für abgerechnete Verträge
      const vorauszahlungsMonate =
        vertrag && !ohneAbrechnung
          ? pruefeVorauszahlungsMonate({
              von: periode.von,
              bis: periode.bis,
              kaltmiete: vertrag.kaltmiete,
              betriebskosten: vertrag.betriebskosten,
              verlauf,
              festgestellt,
              mietkonto: mietkontoJeVertrag.get(vertrag.id),
              kaltmieteErhoehtAm: spaetesteKaltmieteErhoehung(
                vertrag.letzte_mieterhoehung_am,
                (erhoehungenJeVertrag.get(vertrag.id) ?? []).map((e) => e.wirksam_ab)
              ),
              fruehereKaltmieten: (erhoehungenJeVertrag.get(vertrag.id) ?? []).map((e) => Number(e.alte_kaltmiete)),
            })
          : [];

      const mieterListe = ((vertrag?.mietvertrag_mieter as
        | { mieter: { vorname: string | null; nachname: string | null; hauptmail: string | null; weitere_mails?: string | null } | null }[]
        | undefined) || [])
        .map((mm) => mm.mieter)
        .filter((m): m is NonNullable<typeof m> => !!m);

      const mieterNamen = mieterListe
        .map((m) => `${m.vorname || ""} ${m.nachname || ""}`.trim())
        .filter(Boolean);
      const mieterEmails = mailadressenDerMieter(mieterListe);

      // Nach Auszug geht die Abrechnung an die Nachsendeadresse, nicht an das Objekt.
      const nachsende = nachsendeAdresseZeilen(vertrag?.neue_anschrift);
      const empfaengerAdresse = nachsende.length > 0 ? nachsende : objektAdressZeilen;

      const einheitName = einheit?.zaehler
        ? `Einheit ${einheit.zaehler}`
        : `Einheit ${einheitId.slice(-4)}`;

      const isLeerstand = !mietvertragId;

      return {
        id: mietvertragId ?? `leerstand_${einheitId}_${periode.von.getTime()}`,
        mietvertragId,
        mieterNamen: isLeerstand ? ["Leerstand"] : mieterNamen,
        mieterEmails: isLeerstand ? [] : mieterEmails,
        empfaengerAdresse,
        einheitName,
        periode,
        anzahlMonate: vorauszahlung.monate,
        monatlicheVorauszahlung,
        vorauszahlungsAbschnitte: vorauszahlung.abschnitte,
        vorauszahlungenGesamt: vorauszahlung.betrag,
        kostenDetails,
        kostenAnteilGesamt,
        saldo: kostenAnteilGesamt - vorauszahlung.betrag,
        isLeerstand,
        ohneAbrechnung,
        nichtUmgelegt,
        vorauszahlungsMonate,
        vorauszahlungUngeklaert: ungeklaerteMonate(vorauszahlungsMonate),
      };
    });
  }, [
    perioden,
    einheiten,
    mietvertraege,
    kostenProKategorie,
    bezugsgroessen,
    objektAdressZeilen,
    anteilCent,
    verbrauchJeKategorie,
    verlaufJeVertrag,
    festgestelltJeVertrag,
    mietkontoJeVertrag,
    erhoehungenJeVertrag,
  ]);

  // Abgerechnet wird nur mit Vorauszahlung; Pauschal- und Inklusivmieten bleiben wie der Leerstand beim Vermieter
  const mieterAbrechnungen = abrechnungen.filter((a) => !a.isLeerstand && !a.ohneAbrechnung);
  const leerstandAbrechnungen = abrechnungen.filter((a) => a.isLeerstand);
  const ohneAbrechnungAbrechnungen = abrechnungen.filter((a) => !!a.ohneAbrechnung);
  const nachzahlungAbrechnungen = mieterAbrechnungen.filter((a) => a.saldo > 0.01);
  const guthabenAbrechnungen = mieterAbrechnungen.filter((a) => a.saldo < -0.01);
  const gesamtNachzahlungen = nachzahlungAbrechnungen.reduce((s, a) => s + a.saldo, 0);
  const gesamtGuthaben = guthabenAbrechnungen.reduce((s, a) => s + Math.abs(a.saldo), 0);

  // Altdaten kennen 'individuell'. Dafür gibt es keine Datengrundlage — es wird
  // wie Wohnfläche gerechnet und muss sichtbar sein. 'verbrauch' rechnet seit
  // 10.11.2026 mit dem in Schritt 2 erfassten Verbrauch und sperrt, wenn er fehlt.
  const unklareSchluessel = Array.from(kostenProKategorie.values()).filter(
    (k) => !istBerechenbarerSchluessel(k.schluessel)
  );

  // Fehlt eine Bezugsgröße, stimmt der Nenner für die gesamte Immobilie nicht —
  // dann sind ALLE Abrechnungen dieses Objekts betroffen, nicht nur die der
  // lückenhaften Einheit oder des lückenhaften Vertrags. Solange ein Schlüssel
  // auf die fehlende Größe zugreift, wird deshalb nichts erzeugt oder versendet.
  const personenSchluesselAktiv = Array.from(kostenProKategorie.values()).some(
    (k) => k.schluessel === "personen"
  );
  // Nicht berechenbare Altschlüssel ('individuell') werden ersatzweise nach
  // Wohnfläche verteilt und brauchen die Flächen deshalb genauso.
  const qmSchluesselAktiv = Array.from(kostenProKategorie.values()).some(
    (k) => k.schluessel === "qm" || !istBerechenbarerSchluessel(k.schluessel)
  );

  const ohnePersonenzahl = abrechnungen.filter(
    (a) => !a.isLeerstand && !a.periode.personenGepflegt
  );
  const einheitenOhneFlaeche = (einheiten || []).filter((e) => !e.qm || e.qm <= 0);

  // Ab zwei belegten Nutzungsperioden bestimmt die Personenzahl das Verhältnis
  // untereinander; bei einer einzigen trägt sie ohnehin 100 % und die fehlende
  // Angabe ändert nichts (Kundenmeldung 10.09.2026, Einfamilienhaus).
  const personenzahlNoetig =
    personenSchluesselAktiv && personenzahlErforderlich(bezugsgroessen);

  const sperrgruende: string[] = [];
  if (verlaufFehler) {
    sperrgruende.push(
      "Der Verlauf der Betriebskosten-Vorauszahlungen konnte nicht geladen werden. Bitte die Seite neu laden."
    );
  }
  if (verbrauchFehler) {
    sperrgruende.push("Der erfasste Verbrauch konnte nicht geladen werden. Bitte die Seite neu laden.");
  }
  // Ohne Mietkonto und Feststellungen lässt sich die Vorauszahlung nicht prüfen (30.11.2026, Befund 2.3)
  if (mietkontoFehler) {
    sperrgruende.push("Die Monatsmieten im Mietkonto konnten nicht geladen werden. Bitte die Seite neu laden.");
  }
  if (festgestelltFehler) {
    sperrgruende.push("Die festgestellten Vorauszahlungen konnten nicht geladen werden. Bitte die Seite neu laden.");
  }
  // Nach Verbrauch nur mit vollständigen Werten — sonst stimmt die Summe und damit kein Anteil im Haus (10.11.2026)
  verbrauchJeKategorie.forEach((bezug, kategorieId) => {
    const kategorie = kostenProKategorie.get(kategorieId);
    const name = kategorie ? `${kategorie.betrkvNummer ? `${kategorie.betrkvNummer} ` : ""}${kategorie.name}` : kategorieId;
    const grund = verbrauchSperrgrund(name, bezug);
    if (grund) sperrgruende.push(grund);
  });
  if (!istAbrechnungsjahrAbgelaufen(selectedYear)) {
    sperrgruende.push(
      `Das Jahr ${selectedYear} läuft noch. Abgerechnet wird nach dem 31.12.; bis dahin sind Kosten und Vorauszahlungen nicht vollständig.`
    );
  }
  if (personenzahlNoetig && ohnePersonenzahl.length > 0) {
    sperrgruende.push(
      `Personenzahl fehlt bei ${ohnePersonenzahl.length} Vertrag/Verträgen: ` +
        ohnePersonenzahl.map((a) => mieterNamenText(a.mieterNamen)).join(", ")
    );
  }
  // Überschneidende Verträge auf einer Einheit verteilen Kosten zu mehr als 100 % und rechnen die
  // Vorauszahlung doppelt an (live Seelze: 101,09 % der Flächenkosten). Bis zum 27.10.2026 nur Warnung.
  if (ueberschneidungen.length > 0) {
    sperrgruende.push(
      `${ueberschneidungen.length} Überschneidung(en) von Mietverträgen auf derselben Einheit — bitte Vertragsbeginn oder -ende korrigieren.`
    );
  }
  if (qmSchluesselAktiv && einheitenOhneFlaeche.length > 0) {
    sperrgruende.push(
      `Wohnfläche fehlt bei ${einheitenOhneFlaeche.length} Einheit(en): ` +
        einheitenOhneFlaeche
          .map((e) => (e.zaehler ? `Einheit ${e.zaehler}` : `Einheit ${e.id.slice(-4)}`))
          .join(", ")
    );
  }
  const abrechnungGesperrt = sperrgruende.length > 0;

  const fristAbgelaufen = istAbrechnungsfristAbgelaufen(selectedYear);
  const ohneVorauszahlung = mieterAbrechnungen.filter((a) => a.vorauszahlungenGesamt === 0);
  const ohneEmail = mieterAbrechnungen.filter((a) => a.mieterEmails.length === 0);
  // Verträge, deren Vorauszahlung nicht zum Mietkonto passt: PDF, Mail und Forderung gesperrt (Befund 2.3)
  const vorauszahlungOffen = mieterAbrechnungen.filter((a) => a.vorauszahlungUngeklaert.length > 0);
  const vorauszahlungDialogAbrechnung = vorauszahlungFuer
    ? abrechnungen.find((a) => a.id === vorauszahlungFuer && !!a.mietvertragId)
    : undefined;
  const zugangAbrechnung = zugangFuer
    ? abrechnungen.find((a) => a.id === zugangFuer && !!a.mietvertragId)
    : undefined;

  function getVersandInfo(mietvertragId: string | null): VersandZeile | null {
    if (!mietvertragId) return null;
    return versandStatus?.find((v) => v.mietvertrag_id === mietvertragId) ?? null;
  }

  // Ausschlussfrist (§ 556 Abs. 3 S. 3 BGB) am Zeitpunkt der Mitteilung, nicht am Klicktag (30.11.2026, Befund 2.1)
  function mitteilungFuer(mietvertragId: string | null): Mitteilungsstand {
    return mitteilungsstand(selectedYear, getVersandInfo(mietvertragId));
  }
  /** Was das Schreiben, das gerade entsteht (PDF, Mail), als Nachzahlung fordert */
  function forderbarFuer(abrechnung: MieterAbrechnung) {
    return forderbareNachzahlung(selectedYear, abrechnung.saldo, mitteilungFuer(abrechnung.mietvertragId));
  }
  /** Was als BKA-Forderung eingetragen wird: nur Mitgeteiltes, höchstens in der mitgeteilten Höhe (Review 30.11.2026) */
  function eintragbarFuer(abrechnung: MieterAbrechnung) {
    return eintragbareNachzahlung(selectedYear, abrechnung.saldo, mitteilungFuer(abrechnung.mietvertragId));
  }
  const letzterFristtag = istLetzterFristtag(selectedYear);

  /** Ein Klick: alle Monate mit der Vorauszahlung laut Vertrag bzw. Verlauf feststellen (Review 30.11.2026) */
  async function bestaetigeVertraglicheVorauszahlung(abrechnung: MieterAbrechnung) {
    if (!abrechnung.mietvertragId || bestaetigtWird) return;
    setBestaetigtWird(abrechnung.id);
    try {
      await speichereFestgestellteVorauszahlung(
        abrechnung.mietvertragId,
        abrechnung.vorauszahlungsMonate.map((m) => ({ monat: m.monat, betrag: m.vertraglich }))
      );
      toast({
        title: "Vorauszahlung wie im Vertrag bestätigt",
        description: `${mieterNamenText(abrechnung.mieterNamen)}: ${abrechnung.vorauszahlungsMonate.length} Monat(e) ${selectedYear}.`,
      });
      await queryClient.invalidateQueries({ queryKey: festgestellteVorauszahlungKey(immobilieId, selectedYear) });
    } catch (fehler: unknown) {
      toast({
        title: "Nicht bestätigt",
        description: fehler instanceof Error ? fehler.message : "Unbekannter Fehler",
        variant: "destructive",
      });
    } finally {
      setBestaetigtWird(null);
    }
  }
  function vertraglichText(abrechnung: MieterAbrechnung): string {
    const betrag = einheitlicheVorauszahlung(abrechnung.vorauszahlungsMonate);
    return betrag !== null
      ? `Vorauszahlung wie im Vertrag (${betrag.toFixed(2).replace(".", ",")} €) bestätigen`
      : "Vorauszahlung wie im Vertrag bestätigen";
  }
  const bkaKandidaten: BkaKandidat[] = mieterAbrechnungen.map((a) => ({
    id: a.id,
    mietvertragId: a.mietvertragId,
    name: mieterNamenText(a.mieterNamen),
    saldo: Math.round(a.saldo * 100) / 100,
    mitteilung: mitteilungFuer(a.mietvertragId),
    vorauszahlungUngeklaert: a.vorauszahlungUngeklaert.length > 0,
  }));

  // ── Persistenz ─────────────────────────────────────────────────────────────

  async function saveAbrechnungRecord(
    abrechnung: MieterAbrechnung,
    kanal: "pdf" | "email",
    empfaenger?: string[]
  ) {
    if (!abrechnung.mietvertragId) return;

    const { data: userData } = await supabase.auth.getUser();
    const payload: Record<string, unknown> = {
      mietvertrag_id: abrechnung.mietvertragId,
      abrechnungsjahr: selectedYear,
      saldo: Math.round(abrechnung.saldo * 100) / 100,
      vorauszahlungen: Math.round(abrechnung.vorauszahlungenGesamt * 100) / 100,
      kosten_gesamt: Math.round(abrechnung.kostenAnteilGesamt * 100) / 100,
      erstellt_von: userData.user?.id ?? null,
    };

    if (kanal === "email") {
      payload.versandt_am = new Date().toISOString();
      // Nur, wer die Mail angenommen hat (abgelehnte Adressen meldet die Function seit 30.11.2026)
      payload.versandt_an = (empfaenger ?? abrechnung.mieterEmails).join(", ");
    } else {
      payload.pdf_erstellt_am = new Date().toISOString();
    }

    const { error } = await supabase
      .from("nebenkosten_abrechnungen")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .upsert(payload as any, { onConflict: "mietvertrag_id,abrechnungsjahr" });
    if (error) throw error;
  }

  /**
   * Schreibt die Anteile je Kostenposition und Einheit fort. Läuft über eine RPC,
   * damit Löschen und Neuschreiben in einer Transaktion passieren.
   */
  async function saveKostenpositionAnteile() {
    if (kostenpositionen.length === 0 || abrechnungen.length === 0) return;

    const kpIds = kostenpositionen.map((kp) => kp.id);
    const anteile: Record<string, unknown>[] = [];

    for (const kp of kostenpositionen) {
      const art = kp.nebenkostenart;
      // Anteile nur für Positionen, deren Kostenart tatsächlich umgelegt wird — auch
      // für Gutschriften darin, sonst ergäben die Anteile nicht die abgerechnete Summe
      // (28.10.2026). Positionen ohne Kostenart oder in einer Art mit negativer Summe
      // werden nicht umgelegt und bekommen keine Anteile.
      if (!art) continue;
      const { kategorieId } = kategorieDerPosition(art);
      const kategorie = kostenProKategorie.get(kategorieId);
      if (!kategorie) continue;
      // Der Schlüssel der Kostenart, nach dem oben abgerechnet wird — nicht der der einzelnen Art: Hängen zwei Arten
      // mit verschiedenen Schlüsseln an derselben Kostenart, protokollierte das hier bisher einen anderen Schlüssel
      // als den abgerechneten, und beim Verbrauch fehlten die Anteile ganz (Review 10.11.2026)
      const schluessel = kategorie.schluessel;

      const betragImZeitraum = kostenAnteilImZeitraum(kp, abrStart, abrEnde);
      if (betragImZeitraum === 0) continue;

      for (const [periodenIndex, abr] of abrechnungen.entries()) {
        const verbrauch = verbrauchFuer(verbrauchJeKategorie.get(kategorieId), periodenIndex);
        const anteil = berechneAnteil(abr.periode, schluessel, bezugsgroessen, verbrauch);
        if (anteil <= 0) continue;

        const bezug = bezugsgroesseFuerSchluessel(schluessel, abr.periode, bezugsgroessen, verbrauch);

        anteile.push({
          kostenposition_id: kp.id,
          einheit_id: abr.periode.einheitId,
          anteil_prozent: anteil * 100,
          anteil_betrag: betragImZeitraum * anteil,
          verteilerschluessel_art: schluessel,
          bezugsgroesse_einheit: bezug.anteilig,
          bezugsgroesse_gesamt: bezug.gesamt,
          zeitraum_von: format(abr.periode.von, "yyyy-MM-dd"),
          zeitraum_bis: format(abr.periode.bis, "yyyy-MM-dd"),
          zeitanteil_faktor:
            bezugsgroessen.gesamtTage > 0 ? abr.periode.tage / bezugsgroessen.gesamtTage : 0,
        });
      }
    }

    const { error } = await supabase.rpc("replace_kostenposition_anteile", {
      p_kostenposition_ids: kpIds,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      p_anteile: anteile as any,
    });
    if (error) throw error;
  }

  /**
   * Schreibt Audit-Eintrag und Anteile fort. Wird erst nach dem erfolgreichen
   * Versand bzw. Download aufgerufen und meldet Fehler eigenständig — ein
   * fehlgeschlagenes Protokoll darf nicht als fehlgeschlagener Versand erscheinen.
   *
   * Seit 30.11.2026 zuerst der Nachweis der Mitteilung (versandt_am / pdf_erstellt_am), dann die Anteile, jeweils
   * mit eigener Fehlermeldung: An ihm hängt die Ausschlussfrist (§ 556 Abs. 3 BGB). Bis dahin ging er verloren, wenn
   * vorher die RPC der Anteile scheiterte (Abnahmeprüfung, Befund 2.1).
   */
  async function protokolliere(abrechnung: MieterAbrechnung, kanal: "pdf" | "email", empfaenger?: string[]) {
    const vorgang = kanal === "email" ? "Die E-Mail wurde versendet" : "Das PDF wurde erstellt";
    try {
      await saveAbrechnungRecord(abrechnung, kanal, empfaenger);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Unbekannter Fehler";
      toast({
        title: "Versandnachweis nicht gespeichert",
        description: `${vorgang}, der Nachweis (Datum der Mitteilung) konnte aber nicht gespeichert werden: ${message}. Bitte Datum und Empfänger notieren — davon hängt die Abrechnungsfrist ab.`,
        variant: "destructive",
      });
    }
    try {
      await saveKostenpositionAnteile();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Unbekannter Fehler";
      toast({
        title: "Anteile nicht fortgeschrieben",
        description: `${vorgang}; die Anteile je Kostenposition konnten nicht gespeichert werden: ${message}`,
        variant: "destructive",
      });
    }
    queryClient.invalidateQueries({
      queryKey: ["nebenkosten-abrechnungen-status", immobilieId, selectedYear],
    });
  }

  // ── PDF ────────────────────────────────────────────────────────────────────

  function buildPdfData(abrechnung: MieterAbrechnung): NebenkostenAbrechnungPdfData {
    const forderbar = forderbarFuer(abrechnung);
    function einheitenLabelFuer(schluessel: VerteilerSchluessel, kategorieId: string): string {
      const gesamt = bezugsgroesseFuerSchluessel(
        schluessel,
        abrechnung.periode,
        bezugsgroessen,
        // Nur die Summe zählt hier, nicht der Wert einer Periode
        { eigen: null, gesamt: verbrauchJeKategorie.get(kategorieId)?.gesamt ?? 0 }
      ).gesamt;
      // Ohne Bezugsgröße wird nichts behauptet: bei einer einzigen belegten
      // Periode gibt es keine Personentage, der Anteil ist trotzdem eindeutig.
      if (gesamt <= 0) return "—";
      // Verbrauch mit Nachkommastellen (m³), sonst ginge der gedruckte Preis/E nicht auf
      if (schluessel === "verbrauch") return gesamt.toLocaleString("de-DE", { maximumFractionDigits: 3 });
      return schluessel === "qm" ? `${gesamt.toFixed(0)} m²` : `${gesamt.toFixed(0)}`;
    }

    // Seite 2 zeigt alle 17 BetrKV-Positionen, auch die ohne Kosten.
    const immobilieKosten = BETRKV_KATEGORIEN.map((kat) => {
      const entry = kostenProKategorie.get(kat.id);
      const schluessel = (entry?.schluessel ?? kat.schluessel) as VerteilerSchluessel;
      return {
        betrkvNummer: kat.betrkvNummer ?? "",
        name: kat.pdfName ?? kat.name,
        // Nur wo tatsaechlich Kosten gebucht sind; eine leere Zeile mit "—" soll
        // nicht behaupten, jemand nutze etwas allein.
        verteilerschluessel:
          entry && istAlleinnutzung(schluessel, abrechnung.periode, bezugsgroessen)
            ? "alleinnutzung"
            : schluessel,
        betragGesamt: entry?.total ?? 0,
        einheitenLabel: einheitenLabelFuer(schluessel, kat.id),
        gutschriften: entry?.gutschriften ?? 0,
      };
    });

    // Kostenarten ohne BetrKV-Zuordnung (im Bestand frei benannt) anhängen —
    // sonst fehlen sie in der Auflistung, zählen aber in die Gesamtsumme und
    // die Seite ginge rechnerisch nicht auf.
    const betrkvIds = new Set(BETRKV_KATEGORIEN.map((k) => k.id));
    kostenProKategorie.forEach((entry) => {
      if (betrkvIds.has(entry.kategorieId)) return;
      immobilieKosten.push({
        betrkvNummer: "—",
        name: entry.name,
        verteilerschluessel: istAlleinnutzung(entry.schluessel, abrechnung.periode, bezugsgroessen)
          ? "alleinnutzung"
          : entry.schluessel,
        betragGesamt: entry.total,
        einheitenLabel: einheitenLabelFuer(entry.schluessel, entry.kategorieId),
        gutschriften: entry.gutschriften,
      });
    });

    return {
      immobilieAdresse,
      empfaengerName: mieterNamenText(abrechnung.mieterNamen),
      empfaengerAdresse: abrechnung.empfaengerAdresse,
      gesamtFlaeche: bezugsgroessen.qm,
      anzahlWohneinheiten: bezugsgroessen.einheiten,
      // null statt 0: eine nicht gepflegte Personenzahl darf im Schriftstück nicht
      // wie "null Personen" aussehen. Seit 30.11.2026 nur, wenn eine Kostenart nach Personen verteilt wird: Der
      // Leerstand zählt dort mit einer Person je Tag und ist als Vermieteranteil ausgewiesen.
      gesamtPersonentage:
        personenSchluesselAktiv && bezugsgroessen.personentage > 0 ? Math.round(bezugsgroessen.personentage) : null,
      leerstandPersonentage:
        personenSchluesselAktiv && bezugsgroessen.leerstandPersonentage > 0
          ? Math.round(bezugsgroessen.leerstandPersonentage)
          : null,
      immobilieKosten,
      immobilieGesamtkosten: gesamtkostenUmlagefaehig,
      einheitBezeichnung: abrechnung.einheitName,
      qm: abrechnung.periode.qm,
      anzahlPersonen: abrechnung.periode.personen > 0 ? abrechnung.periode.personen : null,
      // Wie in der Kostentabelle gerechnet: der einzige Vertrag ohne Personenzahl zählt wie eine Person
      personentageEinheit: personentageDerPeriode(abrechnung.periode),
      mieterName: mieterNamenText(abrechnung.mieterNamen),
      abrechnungsjahr: selectedYear,
      abrechnungszeitraumVon: format(abrStart, "dd.MM.yyyy", { locale: de }),
      abrechnungszeitraumBis: format(abrEnde, "dd.MM.yyyy", { locale: de }),
      nutzungVon: format(abrechnung.periode.von, "dd.MM.yyyy", { locale: de }),
      nutzungBis: format(abrechnung.periode.bis, "dd.MM.yyyy", { locale: de }),
      kostenDetails: abrechnung.kostenDetails,
      monatlicheVorauszahlung: abrechnung.monatlicheVorauszahlung,
      anzahlMonate: abrechnung.anzahlMonate,
      vorauszahlungsAbschnitte: abrechnung.vorauszahlungsAbschnitte,
      vorauszahlungenGesamt: abrechnung.vorauszahlungenGesamt,
      kostenAnteilGesamt: abrechnung.kostenAnteilGesamt,
      saldo: abrechnung.saldo,
      // Nach Fristablauf nur, was noch gefordert werden darf (§ 556 Abs. 3 S. 3 BGB, 30.11.2026)
      nachzahlungGefordert: abrechnung.saldo > 0.01 ? forderbar.betrag : undefined,
      nachzahlungHinweis: ausschlussText(selectedYear, forderbar),
      abrechnungsDatum: format(new Date(), "dd.MM.yyyy", { locale: de }),
    };
  }

  function personentageDerPeriode(periode: Nutzungsperiode): number | null {
    const tage = rechnerischePersonen(periode, bezugsgroessen.belegtePerioden) * periode.tage;
    return tage > 0 ? tage : null;
  }

  /** Ungeklärte Vorauszahlung sperrt PDF, Mail und Forderung dieses Vertrags (Befund 2.3) — auch ohne Knopf. */
  function vorauszahlungGesperrt(abrechnung: MieterAbrechnung): boolean {
    if (abrechnung.vorauszahlungUngeklaert.length === 0) return false;
    toast({
      title: "Vorauszahlung ungeklärt",
      description: "Bitte zuerst die Vorauszahlung je Monat feststellen.",
      variant: "destructive",
    });
    return true;
  }

  async function handleDownloadPdf(abrechnung: MieterAbrechnung) {
    if (vorauszahlungGesperrt(abrechnung)) return;
    setLoadingPdf((prev) => new Set([...prev, abrechnung.id]));
    try {
      const blob = await generateNebenkostenAbrechnungPdf(buildPdfData(abrechnung));
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Betriebskostenabrechnung_${selectedYear}_${mieterNamenText(
        abrechnung.mieterNamen
      ).replace(/\s+/g, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);

      toast({
        title: "PDF erstellt",
        description: `Abrechnung für ${mieterNamenText(abrechnung.mieterNamen)} wurde heruntergeladen.`,
      });

      // Auch der Download wird protokolliert — Mieter ohne E-Mail werden
      // postalisch bedient und fehlten sonst komplett im Audit-Trail.
      // Schlägt nur die Protokollierung fehl, ist das PDF trotzdem erzeugt:
      // separat melden, damit es nicht wie ein fehlgeschlagener Download aussieht.
      await protokolliere(abrechnung, "pdf");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Unbekannter Fehler";
      toast({ title: "PDF konnte nicht erstellt werden", description: message, variant: "destructive" });
    } finally {
      setLoadingPdf((prev) => {
        const next = new Set(prev);
        next.delete(abrechnung.id);
        return next;
      });
    }
  }

  async function pdfToBase64(pdfData: NebenkostenAbrechnungPdfData): Promise<string> {
    const blob = await generateNebenkostenAbrechnungPdf(pdfData);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve((reader.result as string).split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  async function handleSendEmail(abrechnung: MieterAbrechnung) {
    if (vorauszahlungGesperrt(abrechnung)) return;
    if (abrechnung.mieterEmails.length === 0) {
      toast({
        title: "Keine E-Mail",
        description: "Für diesen Vertrag ist keine E-Mail-Adresse hinterlegt.",
        variant: "destructive",
      });
      return;
    }

    setLoadingEmail((prev) => new Set([...prev, abrechnung.id]));
    try {
      const pdfBase64 = await pdfToBase64(buildPdfData(abrechnung));
      const forderbar = forderbarFuer(abrechnung);

      const { data, error } = await supabase.functions.invoke("send-nebenkostenabrechnung", {
        body: {
          // Alle Vertragspartner müssen die Abrechnung erhalten (§ 556 BGB).
          recipientEmails: abrechnung.mieterEmails,
          recipientName: mieterNamenText(abrechnung.mieterNamen),
          pdfBase64,
          immobilieAdresse,
          einheitBezeichnung: abrechnung.einheitName,
          abrechnungsjahr: selectedYear,
          saldo: abrechnung.saldo,
          // Seit 30.11.2026: was nach der Ausschlussfrist noch gefordert wird; ältere Functions ignorieren es
          geforderteNachzahlung: abrechnung.saldo > 0.01 ? forderbar.betrag : 0,
          nachzahlungHinweis: ausschlussText(selectedYear, forderbar),
        },
      });

      if (error) throw new Error(await edgeFehlertext(error, "E-Mail konnte nicht gesendet werden"));
      if (data?.error) throw new Error(data.error);
      // Gemeldet wird, wohin wirklich versendet wurde (die Function verwirft ungültige Adressen und nennt seit
      // 30.11.2026 die, die der Mailserver abgelehnt hat)
      const empfangen: string[] = Array.isArray(data?.recipients) ? data.recipients : abrechnung.mieterEmails;
      const abgelehnt: string[] = Array.isArray(data?.rejected) ? data.rejected : [];

      toast({
        title: "E-Mail gesendet",
        description: `Abrechnung wurde an ${empfangen.join(", ")} gesendet.`,
      });
      if (abgelehnt.length > 0) {
        toast({
          title: "Nicht zugestellt",
          description: `Der Mailserver hat ${abgelehnt.join(", ")} abgelehnt. Diese Mieter erhalten die Abrechnung nicht per E-Mail — bitte Adresse prüfen oder per Post senden.`,
          variant: "destructive",
        });
      }

      // Erst nach dem bestätigten Versand protokollieren — und Fehler dabei
      // getrennt melden, sonst liest sich ein Audit-Problem wie ein
      // fehlgeschlagener Versand und die Mail wird ein zweites Mal geschickt.
      await protokolliere(abrechnung, "email", empfangen);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Unbekannter Fehler";
      toast({ title: "Fehler beim Senden", description: message, variant: "destructive" });
    } finally {
      setLoadingEmail((prev) => {
        const next = new Set(prev);
        next.delete(abrechnung.id);
        return next;
      });
    }
  }

  // ── Forderungen ────────────────────────────────────────────────────────────

  /**
   * BKA-Salden werden mit typ='BKA' geschrieben. Ohne diese Kennzeichnung würde
   * der Sollmieten-Cron sie für eine Mietforderung halten und überschreiben, und
   * das Mahnwesen würde sie wie ausstehende Miete behandeln.
   */
  function bkaForderung(mietvertragId: string, betrag: number) {
    return {
      mietvertrag_id: mietvertragId,
      sollmonat: `${selectedYear}-12-01`,
      sollbetrag: Math.round(betrag * 100) / 100,
      typ: "BKA",
    };
  }

  /** Verträge, die für das Abrechnungsjahr schon eine BKA-Forderung haben. */
  async function vorhandeneBkaForderungen(vertragIds: string[]): Promise<Set<string>> {
    if (vertragIds.length === 0) return new Set();
    const { data, error } = await supabase
      .from("mietforderungen")
      .select("mietvertrag_id")
      .eq("typ", "BKA")
      .eq("sollmonat", `${selectedYear}-12-01`)
      .in("mietvertrag_id", vertragIds);
    if (error) throw error;
    return new Set((data ?? []).map((z) => z.mietvertrag_id as string));
  }

  const kandidatenIds = bkaKandidaten
    .filter((k) => k.mietvertragId && Math.abs(k.saldo) > 0.01)
    .map((k) => k.mietvertragId as string);

  // Für den Dialog vorher: schon eingetragene, damit er dieselben Mieter nennt wie die Meldung danach
  const {
    data: schonEingetragen,
    isLoading: schonEingetragenLaedt,
    isError: schonEingetragenFehler,
  } = useQuery({
    queryKey: ["bka-forderungen-vorhanden", immobilieId, selectedYear, kandidatenIds.join(",")],
    queryFn: () => vorhandeneBkaForderungen(kandidatenIds),
    enabled: forderungenDialogOpen,
  });
  const dialogPlan = planeBkaForderungen(bkaKandidaten, selectedYear, schonEingetragen ?? new Set());
  const dialogNachzahlungen = dialogPlan.eintragen.filter((e) => e.betrag > 0);
  const dialogGuthaben = dialogPlan.eintragen.filter((e) => e.betrag < 0);

  const createForderungenMutation = useMutation({
    mutationFn: async () => {
      // Nach Ablauf der Abrechnungsfrist ist eine Nachforderung nur ausgeschlossen, wenn die Abrechnung nicht
      // rechtzeitig mitgeteilt wurde (§ 556 Abs. 3 S. 3 BGB); ein Guthaben bleibt geschuldet. Bis zum 30.11.2026 hing
      // das am Klicktag: Eine am 15.12. versandte Abrechnung verlor am 04.01. still alle Nachzahlungen (Befund 2.1).
      // Schon eingetragene nicht noch einmal: Bis zum 27.10.2026 legten „Als Forderung anlegen“ und
      // „Alle BKA-Salden eintragen“ dieselbe Nachzahlung zweimal an, der Rückstand verdoppelte sich
      const vorhanden = await vorhandeneBkaForderungen(kandidatenIds);
      const plan = planeBkaForderungen(bkaKandidaten, selectedYear, vorhanden);
      if (plan.eintragen.length > 0) {
        const { error } = await supabase
          .from("mietforderungen")
          .insert(plan.eintragen.map((e) => bkaForderung(e.kandidat.mietvertragId as string, e.betrag)));
        if (error) throw error;
      }
      return plan;
    },
    onSuccess: (plan) => {
      const nachzahlungen = plan.eintragen.filter((e) => e.betrag > 0);
      const guthaben = plan.eintragen.filter((e) => e.betrag < 0);
      const begrenzt = nachzahlungen.filter((e) => e.begrenzt);
      const parts: string[] = [];
      if (nachzahlungen.length > 0) parts.push(`${nachzahlungen.length} Nachzahlung(en)`);
      if (guthaben.length > 0) parts.push(`${guthaben.length} Guthaben`);
      // Übersprungene ausdrücklich mit Mieter, Betrag und Grund (30.11.2026) — vorher fehlten sie in der Meldung
      const uebersprungenNachzahlung = plan.uebersprungen.some((u) => u.kandidat.saldo > 0);
      toast({
        title: parts.length > 0 ? "BKA-Positionen eingetragen" : "Nichts Neues einzutragen",
        description: (
          <div className="space-y-1">
            {parts.length > 0 && <p>{parts.join(" und ")} wurden in die Forderungsübersicht übernommen.</p>}
            {begrenzt.map((e) => (
              <p key={e.kandidat.id}>
                {e.kandidat.name}: statt {e.kandidat.saldo.toFixed(2).replace(".", ",")} € nur{" "}
                {e.betrag.toFixed(2).replace(".", ",")} € (rechtzeitig mitgeteilter Betrag)
              </p>
            ))}
            {plan.uebersprungen.length > 0 && <p className="font-medium">Nicht eingetragen:</p>}
            {plan.uebersprungen.map((u) => (
              <p key={u.kandidat.id}>{uebersprungZeile(u, selectedYear)}</p>
            ))}
          </div>
        ),
        variant: uebersprungenNachzahlung ? "destructive" : undefined,
      });
      queryClient.invalidateQueries({ queryKey: ["mietforderungen"] });
      queryClient.invalidateQueries({ queryKey: ["bka-forderungen-vorhanden", immobilieId, selectedYear] });
      setForderungenDialogOpen(false);
    },
    onError: (err: Error) => {
      toast({ title: "Fehler", description: err.message, variant: "destructive" });
    },
  });

  const einzelForderungMutation = useMutation({
    mutationFn: async (abrechnung: MieterAbrechnung) => {
      if (!abrechnung.mietvertragId) throw new Error("Kein Mietvertrag.");
      if (abrechnung.vorauszahlungUngeklaert.length > 0) {
        throw new Error("Die Vorauszahlung ist ungeklärt. Bitte zuerst je Monat feststellen.");
      }
      if ((await vorhandeneBkaForderungen([abrechnung.mietvertragId])).size > 0) {
        throw new Error(`Für ${selectedYear} ist bei diesem Vertrag schon eine BKA-Forderung eingetragen. Bitte in der Vertragsansicht anpassen statt eine zweite anzulegen.`);
      }
      // Nur eine mitgeteilte Nachzahlung, höchstens in der mitgeteilten Höhe; nach Fristablauf nur, wenn rechtzeitig
      // mitgeteilt (Befund 2.1, Review 30.11.2026)
      const eintragbar = eintragbarFuer(abrechnung);
      if (eintragbar.betrag <= 0.01) {
        throw new Error(`Keine Nachforderung möglich: ${ausschlussText(selectedYear, eintragbar) ?? "kein Nachzahlungsbetrag"}.`);
      }
      const { error } = await supabase
        .from("mietforderungen")
        .insert(bkaForderung(abrechnung.mietvertragId, eintragbar.betrag));
      if (error) throw error;
      return { abrechnung, betrag: eintragbar.betrag };
    },
    onSuccess: ({ betrag }) => {
      toast({
        title: "Forderung angelegt",
        description: `Nachzahlung von ${betrag.toFixed(2).replace(".", ",")} € erstellt.`,
      });
      queryClient.invalidateQueries({ queryKey: ["mietforderungen"] });
    },
    onError: (err: Error) => {
      toast({ title: "Fehler", description: err.message, variant: "destructive" });
    },
  });

  // ── Rendering ──────────────────────────────────────────────────────────────

  const isLoading =
    einheitenLoading || vertraegeLoading || kostenLoading || verlaufLoading || verbrauchLoading ||
    mietkontoLaedt || festgestelltLaedt || erhoehungenLaedt;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-16">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (kostenpositionen.length === 0) {
    return (
      <Card>
        <CardContent className="text-center py-16">
          <Calculator className="h-14 w-14 mx-auto mb-4 text-muted-foreground opacity-30" />
          <p className="text-lg font-medium">Keine Kostenpositionen vorhanden</p>
          <p className="text-sm text-muted-foreground mt-2">
            Ordnen Sie zuerst in Schritt 1 Zahlungen den Kategorien zu, bevor Sie die Abrechnung
            erstellen.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Abrechnungsfrist § 556 Abs. 3 BGB */}
      {fristAbgelaufen && (
        <Card className="border-red-300 bg-red-50">
          <CardContent className="py-3 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-red-600 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-red-800">Abrechnungsfrist abgelaufen</p>
              <p className="text-xs text-red-700 mt-1">
                Die Frist nach § 556 Abs. 3 BGB endete am {fristEndeText(selectedYear)}. Eine Nachzahlung
                wird nur noch gefordert, wo die Abrechnung vorher mitgeteilt wurde — per E-Mail versandt oder
                mit bestätigtem Zugang per Post —, und höchstens in der damals mitgeteilten Höhe. Ein nur
                erstelltes PDF zählt nicht. Guthaben müssen weiterhin ausgezahlt werden.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Letzter Tag der Frist (Review 30.11.2026): Zugang erst, wenn mit Kenntnisnahme zu rechnen ist */}
      {letzterFristtag && (
        <Card className="border-warning/40 bg-warning/5">
          <CardContent className="py-3 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-warning mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold">Heute endet die Abrechnungsfrist für {selectedYear}</p>
              <p className="text-xs text-muted-foreground mt-1">
                Eine E-Mail geht erst zu, wenn mit ihrer Kenntnisnahme zu rechnen ist. Am späten 31.12. versandt, gilt
                sie unter Umständen erst am 01.01. als zugegangen — dann ist eine Nachforderung ausgeschlossen. Heute
                möglichst früh versenden; für Post und Boten zählt der Tag des Einwurfs.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Überschneidende Verträge auf derselben Einheit */}
      {ueberschneidungen.length > 0 && (
        <Card className="border-red-300 bg-red-50">
          <CardContent className="py-3 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-red-600 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-red-800">
                Überschneidende Mietverträge ({ueberschneidungen.length})
              </p>
              <p className="text-xs text-red-700 mt-1">
                Auf mindestens einer Einheit laufen zwei Verträge zeitgleich. Die Kostenanteile
                summieren sich dadurch auf über 100 %. Bitte die Vertragszeiträume korrigieren.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Gutschriften übersteigen die Kosten einer Art (28.10.2026) */}
      {negativeKostenarten.length > 0 && (
        <Card className="border-warning/40 bg-warning/5">
          <CardContent className="py-4 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-warning mt-0.5 shrink-0" />
            <p className="text-sm">
              <span className="font-semibold text-warning">Nicht umgelegt: </span>
              {negativeKostenarten
                .map((k) => `${k.betrkvNummer ? `${k.betrkvNummer} ` : ""}${k.name} (${k.total.toFixed(2).replace(".", ",")} €)`)
                .join(", ")}
              . Die Gutschriften übersteigen hier die Kosten des Jahres. Bitte in Schritt 1 prüfen, ob
              die Gutschrift in ein anderes Jahr oder zu einer anderen Kostenart gehört.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Fehlende Bezugsgrößen sperren die Abrechnung */}
      {ohneKostenart.length > 0 && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="py-4 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-amber-700 mt-0.5 shrink-0" />
            <p className="text-sm text-amber-900">
              {ohneKostenart.length} Kostenposition(en) ohne Kostenart werden nicht umgelegt
              {" ("}
              {[
                ohneKostenartKosten > 0 ? `Kosten ${euroText(ohneKostenartKosten)} €` : null,
                ohneKostenartGutschriften < 0 ? `Gutschriften ${euroText(ohneKostenartGutschriften)} €` : null,
              ]
                .filter(Boolean)
                .join(", ")}
              {")"}. Die Abrechnung bleibt möglich. Sollen sie abgerechnet werden: in Schritt 1 unter „Alle
              Zahlungen des Objekts“ die Zahlung über „Aufteilen / Zuordnen“ einer Kostenart zuordnen.
            </p>
          </CardContent>
        </Card>
      )}

      {abrechnungGesperrt && (
        <Card className="border-red-400 bg-red-50">
          <CardContent className="py-4 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-red-600 mt-0.5 shrink-0" />
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-red-800">
                Abrechnung gesperrt — Stammdaten unvollständig
              </p>
              <p className="text-xs text-red-700">
                Die fehlenden Angaben sind Bezugsgrößen der Umlage. Ohne sie stimmt der Nenner für
                die gesamte Immobilie nicht — betroffen wären{" "}
                <span className="font-medium">alle</span> Abrechnungen dieses Objekts, nicht nur die
                lückenhaften. Es wird deshalb nichts geschätzt.
              </p>
              <ul className="text-xs text-red-700 list-disc pl-4 space-y-0.5">
                {sperrgruende.map((grund, idx) => (
                  <li key={idx}>{grund}</li>
                ))}
              </ul>
              <p className="text-xs text-red-700">
                Nachtragen in Schritt 2 (Personenzahl, Verbrauch) oder unter „Stammdaten" im Dashboard.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Verteilerschlüssel ohne Berechnungsgrundlage */}
      {unklareSchluessel.length > 0 && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="py-3 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-amber-800">
                Verteilerschlüssel ohne Berechnungsgrundlage
              </p>
              <p className="text-xs text-amber-700 mt-1">
                Für{" "}
                <span className="font-medium">
                  {unklareSchluessel.map((k) => `${k.name} (${k.schluessel})`).join(", ")}
                </span>{" "}
                gibt es keine Berechnungsgrundlage — es wird ersatzweise nach Wohnfläche verteilt.
                Bitte in Schritt 2 einen gültigen Schlüssel wählen.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Vorauszahlung passt nicht zum Mietkonto (30.11.2026, Befund 2.3) */}
      {vorauszahlungOffen.length > 0 && (
        <Card className="border-warning/40 bg-warning/5">
          <CardContent className="py-4 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-warning mt-0.5 shrink-0" />
            <div className="space-y-2">
              <p className="text-sm font-semibold">
                Vorauszahlung ungeklärt bei {vorauszahlungOffen.length} Vertrag/Verträgen
              </p>
              <p className="text-xs text-muted-foreground">
                In diesen Monaten passt die Monatsmiete im Mietkonto nicht zu Kaltmiete + Vorauszahlung des
                Vertrags, und kein erfasster Verlauf deckt den Monat. Monate vor einer späteren Kaltmieterhöhung,
                deren Mietkonto zur früheren Kaltmiete + Vorauszahlung passt, erkennt die Abrechnung selbst und
                sperrt sie nicht. Hier bleibt offen, ob sich die Vorauszahlung geändert hat oder eine Minderung, eine
                als Miete gebuchte Sonderforderung oder eine fehlende Monatsmiete dahintersteht. PDF, E-Mail und
                Forderung dieser Verträge sind gesperrt, bis die Vorauszahlung bestätigt oder je Monat festgestellt
                ist.
              </p>
              <ul className="text-xs space-y-1">
                {vorauszahlungOffen.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{mieterNamenText(a.mieterNamen)}</span>
                    <span className="text-muted-foreground">
                      {a.vorauszahlungUngeklaert.length} Monat(e):{" "}
                      {a.vorauszahlungUngeklaert.map((m) => monatText(m.monat)).join(", ")}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={!!bestaetigtWird}
                      onClick={() => bestaetigeVertraglicheVorauszahlung(a)}
                    >
                      {bestaetigtWird === a.id && <Loader2 className="h-3 w-3 animate-spin" />}
                      {vertraglichText(a)}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() => setVorauszahlungFuer(a.id)}
                    >
                      Je Monat erfassen
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Fehlende BK-Vorauszahlung */}
      {ohneVorauszahlung.length > 0 && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="py-3 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-amber-800">
                Fehlende Betriebskosten-Vorauszahlung
              </p>
              <p className="text-xs text-amber-700 mt-1">
                Kein BK-Betrag im Mietvertrag hinterlegt — Vorauszahlung wird als 0 € gerechnet:{" "}
                <span className="font-medium">
                  {ohneVorauszahlung.map((a) => mieterNamenText(a.mieterNamen)).join(", ")}
                </span>
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Übersichts-Header */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <Card className="rounded-2xl">
          <CardContent className="pt-4 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-lg bg-slate-200 flex items-center justify-center shrink-0">
                <Users className="h-4 w-4 text-slate-600" />
              </div>
              <div>
                <p className="text-xs text-slate-600 font-medium">Mietverträge</p>
                <p className="text-xl font-bold text-slate-800">
                  {mieterAbrechnungen.length}
                  {leerstandAbrechnungen.length > 0 && (
                    <span className="text-sm font-normal text-slate-500 ml-1">
                      + {leerstandAbrechnungen.length} Leerstand
                    </span>
                  )}
                  {ohneAbrechnungAbrechnungen.length > 0 && (
                    <span className="text-sm font-normal text-slate-500 ml-1">
                      + {ohneAbrechnungAbrechnungen.length} ohne Abrechnung
                    </span>
                  )}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl">
          <CardContent className="pt-4 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-lg bg-emerald-200 flex items-center justify-center shrink-0">
                <Euro className="h-4 w-4 text-emerald-700" />
              </div>
              <div>
                <p className="text-xs text-emerald-700 font-medium">Umlagefähig</p>
                <p className="text-lg font-bold text-emerald-800">
                  {gesamtkostenUmlagefaehig.toFixed(0)} €
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl">
          <CardContent className="pt-4 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-lg bg-red-200 flex items-center justify-center shrink-0">
                <ArrowUp className="h-4 w-4 text-red-700" />
              </div>
              <div>
                <p className="text-xs text-red-700 font-medium">Nachzahlungen</p>
                <p className="text-lg font-bold text-red-800">
                  {nachzahlungAbrechnungen.length} × {gesamtNachzahlungen.toFixed(0)} €
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl">
          <CardContent className="pt-4 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-lg bg-green-200 flex items-center justify-center shrink-0">
                <ArrowDown className="h-4 w-4 text-green-700" />
              </div>
              <div>
                <p className="text-xs text-green-700 font-medium">Guthaben</p>
                <p className="text-lg font-bold text-green-800">
                  {guthabenAbrechnungen.length} × {gesamtGuthaben.toFixed(0)} €
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Aktions-Bar */}
      {(nachzahlungAbrechnungen.length > 0 || guthabenAbrechnungen.length > 0) && (
        <Card className="border-blue-200 bg-blue-50">
          <CardContent className="py-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                {nachzahlungAbrechnungen.length > 0 && (
                  <div className="flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                    <p className="text-sm font-medium text-amber-800">
                      {nachzahlungAbrechnungen.length} Nachzahlung(en):{" "}
                      {gesamtNachzahlungen.toFixed(2)} €
                    </p>
                  </div>
                )}
                {guthabenAbrechnungen.length > 0 && (
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
                    <p className="text-sm font-medium text-green-800">
                      {guthabenAbrechnungen.length} Guthaben: {gesamtGuthaben.toFixed(2)} €
                    </p>
                  </div>
                )}
                {ohneEmail.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {ohneEmail.length} Abrechnung(en) ohne E-Mail-Adresse — PDF herunterladen und
                    postalisch versenden.
                  </p>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="border-blue-400 text-blue-800 hover:bg-blue-100 gap-2 shrink-0"
                disabled={abrechnungGesperrt}
                title={
                  abrechnungGesperrt
                    ? "Gesperrt: Stammdaten unvollständig — siehe Hinweis oben"
                    : undefined
                }
                onClick={() => setForderungenDialogOpen(true)}
              >
                <Receipt className="h-4 w-4" />
                Alle BKA-Salden eintragen
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Mieter-Abrechnungsliste */}
      <Card>
        <CardHeader className="pb-3 border-b">
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-primary" />
            Abrechnungen pro Mieter
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Klicken für Details — PDF herunterladen oder per E-Mail versenden
          </p>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="h-[500px] sm:h-[calc(100vh-480px)]">
            <div className="p-4 space-y-3">
              {abrechnungen.length === 0 ? (
                <div className="text-center py-12">
                  <Users className="h-12 w-12 text-muted-foreground mx-auto mb-3 opacity-30" />
                  <p className="text-lg font-medium">Keine Mietverträge im Abrechnungszeitraum</p>
                </div>
              ) : (
                abrechnungen.map((abrechnung) => {
                  const isExpanded = expandedCards.has(abrechnung.id);
                  // Leerstand und Pauschal-/Inklusivmiete: Der Anteil bleibt beim Vermieter, keine Abrechnung
                  const traegtVermieter = abrechnung.isLeerstand || !!abrechnung.ohneAbrechnung;
                  const grundVermieter = abrechnung.ohneAbrechnung === "pauschale"
                    ? "Pauschalmiete"
                    : abrechnung.ohneAbrechnung === "inklusiv"
                    ? "Inklusivmiete"
                    : "Leerstand";
                  const isNachzahlung = !traegtVermieter && abrechnung.saldo > 0.01;
                  const ungeklaert = !traegtVermieter && abrechnung.vorauszahlungUngeklaert.length > 0;
                  const mitteilung = mitteilungFuer(abrechnung.mietvertragId);
                  const forderbar = forderbarFuer(abrechnung);
                  const eintragbar = eintragbarFuer(abrechnung);
                  const spaeterErhoeht = traegtVermieter ? [] : monateMitSpaetererErhoehung(abrechnung.vorauszahlungsMonate);
                  const isPdfLoading = loadingPdf.has(abrechnung.id);
                  const isEmailLoading = loadingEmail.has(abrechnung.id);
                  const versandInfo = getVersandInfo(abrechnung.mietvertragId);
                  const bereitsVersendet = !!versandInfo?.versandt_am;
                  const nutzungsanteil =
                    bezugsgroessen.gesamtTage > 0
                      ? abrechnung.periode.tage / bezugsgroessen.gesamtTage
                      : 0;

                  return (
                    <Collapsible
                      key={abrechnung.id}
                      open={isExpanded}
                      onOpenChange={() => {
                        setExpandedCards((prev) => {
                          const next = new Set(prev);
                          if (next.has(abrechnung.id)) next.delete(abrechnung.id);
                          else next.add(abrechnung.id);
                          return next;
                        });
                      }}
                    >
                      <div
                        className={cn(
                          "border-2 rounded-xl transition-all",
                          traegtVermieter
                            ? "border-slate-200 bg-slate-50/50"
                            : isNachzahlung
                            ? "border-red-200 bg-red-50/30"
                            : "border-green-200 bg-green-50/30"
                        )}
                      >
                        <CollapsibleTrigger className="w-full p-4 text-left hover:bg-white/40 rounded-t-xl transition-colors">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-center gap-3">
                              {isExpanded ? (
                                <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
                              ) : (
                                <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                              )}
                              <div
                                className={cn(
                                  "w-9 h-9 rounded-lg flex items-center justify-center shrink-0",
                                  traegtVermieter
                                    ? "bg-slate-100"
                                    : isNachzahlung
                                    ? "bg-red-100"
                                    : "bg-green-100"
                                )}
                              >
                                <Home
                                  className={cn(
                                    "h-4 w-4",
                                    traegtVermieter
                                      ? "text-slate-500"
                                      : isNachzahlung
                                      ? "text-red-600"
                                      : "text-green-600"
                                  )}
                                />
                              </div>
                              <div>
                                <p className="font-semibold">
                                  {mieterNamenText(abrechnung.mieterNamen)}
                                </p>
                                <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5 flex-wrap">
                                  <span>{abrechnung.einheitName}</span>
                                  <span>•</span>
                                  <span>{abrechnung.periode.qm.toFixed(0)} m²</span>
                                  <span>•</span>
                                  <span>{abrechnung.periode.personen} Pers.</span>
                                  <span>•</span>
                                  <span>
                                    {format(abrechnung.periode.von, "dd.MM.yy", { locale: de })} –{" "}
                                    {format(abrechnung.periode.bis, "dd.MM.yy", { locale: de })}
                                  </span>
                                  {nutzungsanteil < 0.99 && (
                                    <Badge variant="outline" className="text-xs px-1 py-0">
                                      {abrechnung.periode.tage} Tage
                                    </Badge>
                                  )}
                                  {!traegtVermieter &&
                                    abrechnung.mieterEmails.length === 0 && (
                                      <Badge
                                        variant="outline"
                                        className="text-xs px-1 py-0 border-amber-300 text-amber-700"
                                      >
                                        Keine E-Mail
                                      </Badge>
                                    )}
                                  {ungeklaert && (
                                    <Badge variant="outline" className="text-xs px-1 py-0 border-warning/50 text-warning">
                                      Vorauszahlung ungeklärt
                                    </Badge>
                                  )}
                                  {isNachzahlung && forderbar.grund && (
                                    <Badge variant="outline" className="text-xs px-1 py-0 border-destructive/40 text-destructive">
                                      {forderbar.betrag > 0.01 ? "Nachforderung begrenzt" : "Nachforderung ausgeschlossen"}
                                    </Badge>
                                  )}
                                  {!traegtVermieter && (
                                    <Badge variant="outline" className="text-xs px-1 py-0 text-muted-foreground">
                                      {mitteilung.perMailAm
                                        ? `per E-Mail am ${format(mitteilung.perMailAm, "dd.MM.yyyy", { locale: de })}`
                                        : mitteilung.perPostAm
                                        ? `per Post zugestellt am ${mitteilung.perPostAm.split("-").reverse().join(".")}`
                                        : mitteilung.pdfErstelltAm
                                        ? "PDF erstellt, Zugang nicht belegt"
                                        : "noch nicht mitgeteilt"}
                                    </Badge>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-3 ml-10 sm:ml-0">
                              {traegtVermieter ? (
                                <Badge
                                  variant="outline"
                                  className="text-sm px-3 py-1 border-slate-400 text-slate-600"
                                >
                                  {abrechnung.saldo.toFixed(2)} € Eigentümeranteil
                                  {abrechnung.ohneAbrechnung ? ` (${grundVermieter})` : ""}
                                </Badge>
                              ) : (
                                <Badge
                                  variant={isNachzahlung ? "destructive" : "default"}
                                  className={cn("text-sm px-3 py-1", !isNachzahlung && "bg-green-600")}
                                >
                                  {isNachzahlung ? "+" : ""}
                                  {abrechnung.saldo.toFixed(2)} €{" "}
                                  {isNachzahlung ? "Nachzahlung" : "Guthaben"}
                                </Badge>
                              )}
                            </div>
                          </div>
                        </CollapsibleTrigger>

                        <CollapsibleContent>
                          <div className="px-4 pb-4 space-y-4 border-t bg-white/30">
                            <div className="pt-4 space-y-1">
                              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                                Kostenaufschlüsselung
                              </p>
                              {abrechnung.kostenDetails.map((detail, idx) => (
                                <div
                                  key={idx}
                                  className="flex items-center justify-between text-sm py-1.5 border-b border-dashed border-muted last:border-0"
                                >
                                  <span className="text-muted-foreground">
                                    {detail.betrkvNummer ? `${detail.betrkvNummer} ` : ""}
                                    {detail.kategorieName}
                                  </span>
                                  <div className="flex items-center gap-3">
                                    <span className="text-xs text-muted-foreground">
                                      {detail.anteilProzent.toFixed(1)}%
                                    </span>
                                    <span className="font-medium w-20 text-right">
                                      {detail.anteilBetrag.toFixed(2)} €
                                    </span>
                                  </div>
                                </div>
                              ))}
                              <div className="flex items-center justify-between text-sm pt-2 font-semibold">
                                <span>Kosten gesamt</span>
                                <span>{abrechnung.kostenAnteilGesamt.toFixed(2)} €</span>
                              </div>
                              {abrechnung.nichtUmgelegt > 0 && (
                                <div className="flex items-center justify-between text-sm text-muted-foreground">
                                  <span>Im Vertrag nicht umgelegt, trägt der Vermieter</span>
                                  <span>{abrechnung.nichtUmgelegt.toFixed(2)} €</span>
                                </div>
                              )}
                              <div className="flex items-center justify-between text-sm text-muted-foreground">
                                <span>
                                  {abrechnung.ohneAbrechnung
                                    ? `Keine Abrechnung: ${grundVermieter} ohne Vorauszahlung`
                                    : abrechnung.vorauszahlungsAbschnitte.length > 0
                                    ? `Vorauszahlungen (${vorauszahlungText(abrechnung.vorauszahlungsAbschnitte)})`
                                    : "Vorauszahlungen"}
                                </span>
                                <span>– {abrechnung.vorauszahlungenGesamt.toFixed(2)} €</span>
                              </div>
                              <div
                                className={cn(
                                  "flex items-center justify-between text-base font-bold pt-2 border-t",
                                  traegtVermieter
                                    ? "text-slate-600"
                                    : isNachzahlung
                                    ? "text-red-700"
                                    : "text-green-700"
                                )}
                              >
                                <span>
                                  {traegtVermieter
                                    ? `Eigentümeranteil (${grundVermieter})`
                                    : isNachzahlung
                                    ? "Nachzahlung"
                                    : "Guthaben"}
                                </span>
                                <span>
                                  {isNachzahlung ? "+" : ""}
                                  {abrechnung.saldo.toFixed(2)} €
                                </span>
                              </div>
                            </div>

                            {/* Mitteilung und Ausschlussfrist (Befund 2.1, Review 30.11.2026) */}
                            {!traegtVermieter && (
                              <div className="text-xs text-muted-foreground space-y-0.5">
                                {mitteilung.perMailAm && (
                                  <p>Per E-Mail versandt am {format(mitteilung.perMailAm, "dd.MM.yyyy, HH:mm", { locale: de })} Uhr</p>
                                )}
                                {mitteilung.perPostAm && (
                                  <p>Per Post/Bote zugestellt am {mitteilung.perPostAm.split("-").reverse().join(".")}</p>
                                )}
                                {mitteilung.pdfErstelltAm && !mitteilung.perPostAm && (
                                  <p className="flex flex-wrap items-center gap-2">
                                    <span>
                                      PDF erstellt am {format(mitteilung.pdfErstelltAm, "dd.MM.yyyy", { locale: de })}, Zugang
                                      nicht belegt — zählt erst mit bestätigtem Zugang als Mitteilung.
                                    </span>
                                    {abrechnung.mietvertragId && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-6 px-2 text-xs"
                                        onClick={() => setZugangFuer(abrechnung.id)}
                                      >
                                        Zugang per Post bestätigen
                                      </Button>
                                    )}
                                  </p>
                                )}
                                {mitteilung.erstmalsAm && (
                                  <p>
                                    Erstmals mitgeteilt am {format(mitteilung.erstmalsAm, "dd.MM.yyyy", { locale: de })}
                                    {mitteilung.fristgerecht
                                      ? ` — rechtzeitig vor Ablauf des ${fristEndeText(selectedYear)}`
                                      : ` — nach Ablauf des ${fristEndeText(selectedYear)}`}
                                  </p>
                                )}
                              </div>
                            )}
                            {isNachzahlung && forderbar.grund && (
                              <p className="text-xs text-destructive">
                                Das Schreiben fordert {forderbar.betrag.toFixed(2).replace(".", ",")} € statt{" "}
                                {abrechnung.saldo.toFixed(2).replace(".", ",")} €: {ausschlussText(selectedYear, forderbar)}.
                              </p>
                            )}
                            {isNachzahlung && eintragbar.grund && (
                              <p className="text-xs text-muted-foreground">
                                Als Forderung eintragbar: {eintragbar.betrag.toFixed(2).replace(".", ",")} € —{" "}
                                {ausschlussText(selectedYear, eintragbar)}.
                              </p>
                            )}

                            {/* Kaltmiete später erhöht (Review 30.11.2026): Hinweis, keine Sperre */}
                            {spaeterErhoeht.length > 0 && (
                              <p className="text-xs text-muted-foreground">
                                Kaltmiete später erhöht – Vorauszahlung wie im Vertrag:{" "}
                                {spaeterErhoeht.map((m) => monatText(m.monat)).join(", ")} (Mietkonto = frühere Kaltmiete
                                {spaeterErhoeht[0].fruehereKaltmiete !== null &&
                                  ` ${spaeterErhoeht[0].fruehereKaltmiete.toFixed(2).replace(".", ",")} €`}{" "}
                                + Vorauszahlung {spaeterErhoeht[0].vertraglich.toFixed(2).replace(".", ",")} €).
                              </p>
                            )}

                            {/* Vorauszahlung je Monat (30.11.2026, Befund 2.3) */}
                            {!traegtVermieter && ungeklaert && (
                              <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-xs space-y-1">
                                <p className="font-semibold">Vorauszahlung ungeklärt</p>
                                {abrechnung.vorauszahlungUngeklaert.map((m) => (
                                  <p key={m.monat} className="text-muted-foreground">
                                    {monatText(m.monat)}:{" "}
                                    {m.mietkonto === null
                                      ? "keine Monatsmiete im Mietkonto"
                                      : `Mietkonto ${m.mietkonto.toFixed(2).replace(".", ",")} € statt ${(m.kaltmiete + m.vorauszahlung).toFixed(2).replace(".", ",")} € (Kaltmiete ${m.kaltmiete.toFixed(2).replace(".", ",")} € + Vorauszahlung ${m.vorauszahlung.toFixed(2).replace(".", ",")} €)`}
                                  </p>
                                ))}
                                <p>PDF, E-Mail und Forderung sind gesperrt, bis die Vorauszahlung festgestellt ist.</p>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-xs"
                                  disabled={!!bestaetigtWird}
                                  onClick={() => bestaetigeVertraglicheVorauszahlung(abrechnung)}
                                >
                                  {bestaetigtWird === abrechnung.id && <Loader2 className="h-3 w-3 animate-spin" />}
                                  {vertraglichText(abrechnung)}
                                </Button>
                              </div>
                            )}

                            {!traegtVermieter && (
                              <div className="flex flex-wrap gap-2 pt-2">
                                {abrechnung.mietvertragId && (
                                  <Button
                                    size="sm"
                                    variant={ungeklaert ? "default" : "outline"}
                                    className="gap-2"
                                    onClick={() => setVorauszahlungFuer(abrechnung.id)}
                                  >
                                    <Calculator className="h-4 w-4" />
                                    {ungeklaert ? "Vorauszahlung feststellen" : "Vorauszahlung je Monat"}
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="gap-2"
                                  onClick={() => handleDownloadPdf(abrechnung)}
                                  disabled={isPdfLoading || abrechnungGesperrt || ungeklaert}
                                  title={
                                    abrechnungGesperrt
                                      ? "Gesperrt: Stammdaten unvollständig — siehe Hinweis oben"
                                      : ungeklaert
                                      ? "Gesperrt: Vorauszahlung ungeklärt"
                                      : undefined
                                  }
                                >
                                  {isPdfLoading ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Download className="h-4 w-4" />
                                  )}
                                  PDF herunterladen
                                </Button>

                                <div className="flex flex-col gap-1">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className={cn(
                                      "gap-2",
                                      bereitsVersendet &&
                                        "border-blue-300 text-blue-700 hover:bg-blue-50"
                                    )}
                                    onClick={() => handleSendEmail(abrechnung)}
                                    disabled={
                                      isEmailLoading ||
                                      abrechnung.mieterEmails.length === 0 ||
                                      abrechnungGesperrt ||
                                      ungeklaert
                                    }
                                    title={
                                      abrechnungGesperrt
                                        ? "Gesperrt: Stammdaten unvollständig — siehe Hinweis oben"
                                        : ungeklaert
                                        ? "Gesperrt: Vorauszahlung ungeklärt"
                                        : abrechnung.mieterEmails.length === 0
                                        ? "Keine E-Mail-Adresse hinterlegt"
                                        : undefined
                                    }
                                  >
                                    {isEmailLoading ? (
                                      <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : bereitsVersendet ? (
                                      <CheckCircle2 className="h-4 w-4" />
                                    ) : (
                                      <Mail className="h-4 w-4" />
                                    )}
                                    {bereitsVersendet ? "Erneut senden" : "Per E-Mail senden"}
                                    {letzterFristtag && <span className="text-xs text-warning ml-1">(Frist endet heute)</span>}
                                    {abrechnung.mieterEmails.length > 0 && (
                                      <span className="text-xs text-muted-foreground ml-1">
                                        ({abrechnung.mieterEmails.join(", ")})
                                      </span>
                                    )}
                                  </Button>
                                  {/* Versand- und PDF-Datum stehen seit 30.11.2026 im Block „Mitteilung“ darüber */}
                                </div>

                                {isNachzahlung && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="gap-2 border-amber-300 text-amber-700 hover:bg-amber-50"
                                    disabled={
                                      einzelForderungMutation.isPending ||
                                      abrechnungGesperrt ||
                                      ungeklaert ||
                                      eintragbar.betrag <= 0.01
                                    }
                                    title={
                                      eintragbar.betrag <= 0.01
                                        ? `Nicht eintragbar: ${ausschlussText(selectedYear, eintragbar) ?? ""}`
                                        : ungeklaert
                                        ? "Gesperrt: Vorauszahlung ungeklärt"
                                        : undefined
                                    }
                                    onClick={() => einzelForderungMutation.mutate(abrechnung)}
                                  >
                                    <Receipt className="h-4 w-4" />
                                    {eintragbar.grund && eintragbar.betrag > 0.01
                                      ? `${eintragbar.betrag.toFixed(2).replace(".", ",")} € als Forderung anlegen`
                                      : "Als Forderung anlegen"}
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>
                        </CollapsibleContent>
                      </div>
                    </Collapsible>
                  );
                })
              )}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>

      <AlertDialog open={forderungenDialogOpen} onOpenChange={setForderungenDialogOpen}>
        <AlertDialogContent className="max-h-[90vh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>BKA-Salden in Forderungsübersicht eintragen?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              {/* Dieselbe Rechnung wie beim Eintragen (planeBkaForderungen, 30.11.2026): Nachzahlungen, die wegen der
                  Ausschlussfrist, einer ungeklärten Vorauszahlung oder einer schon eingetragenen Forderung nicht
                  eingetragen werden, stehen hier mit Mieter, Betrag und Grund — vorher kündigte der Dialog sie an. */}
              <div className="space-y-2 text-sm text-muted-foreground">
                {schonEingetragenLaedt ? (
                  <p className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> Vorhandene BKA-Forderungen werden geprüft …
                  </p>
                ) : schonEingetragenFehler ? (
                  <p className="text-destructive">
                    Vorhandene BKA-Forderungen konnten nicht geladen werden. Beim Eintragen wird erneut geprüft.
                  </p>
                ) : null}
                {dialogNachzahlungen.length > 0 && (
                  <p>
                    <span className="font-medium text-amber-700">
                      {dialogNachzahlungen.length} Nachzahlung(en)
                    </span>{" "}
                    über insgesamt{" "}
                    {dialogNachzahlungen.reduce((s, e) => s + e.betrag, 0).toFixed(2)} € werden als Forderung
                    eingetragen.
                  </p>
                )}
                {dialogNachzahlungen
                  .filter((e) => e.begrenzt)
                  .map((e) => (
                    <p key={e.kandidat.id} className="text-xs">
                      {e.kandidat.name}: statt {e.kandidat.saldo.toFixed(2)} € nur {e.betrag.toFixed(2)} € —
                      nach Fristablauf höchstens der rechtzeitig mitgeteilte Betrag.
                    </p>
                  ))}
                {dialogGuthaben.length > 0 && (
                  <p>
                    <span className="font-medium text-green-700">
                      {dialogGuthaben.length} Guthaben
                    </span>{" "}
                    über insgesamt{" "}
                    {Math.abs(dialogGuthaben.reduce((s, e) => s + e.betrag, 0)).toFixed(2)} € werden als
                    Guthaben eingetragen (negativer Betrag).
                  </p>
                )}
                {dialogPlan.uebersprungen.length > 0 && (
                  <div className="rounded-md border border-destructive/30 bg-destructive/5 p-2 space-y-1">
                    <p className="font-medium text-destructive">Nicht eingetragen werden:</p>
                    <ul className="list-disc pl-4 text-xs space-y-0.5">
                      {dialogPlan.uebersprungen.map((u) => (
                        <li key={u.kandidat.id}>{uebersprungZeile(u, selectedYear)}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {dialogPlan.eintragen.length === 0 && !schonEingetragenLaedt && (
                  <p>Es gibt nichts einzutragen.</p>
                )}
                <p>
                  Alle Einträge werden mit Typ „BKA" und Sollmonat 12/{selectedYear} gespeichert.
                  Nachzahlungen sind 30 Tage nach Eintrag fällig, Guthaben werden nicht angemahnt.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                // Offen lassen, bis die Meldung mit den übersprungenen Mietern kommt
                e.preventDefault();
                createForderungenMutation.mutate();
              }}
              disabled={createForderungenMutation.isPending || schonEingetragenLaedt || dialogPlan.eintragen.length === 0}
            >
              {createForderungenMutation.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Eintragen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {zugangAbrechnung?.mietvertragId && (
        <NebenkostenZugangDialog
          offen={!!zugangAbrechnung}
          onClose={() => setZugangFuer(null)}
          onGespeichert={() =>
            queryClient.invalidateQueries({ queryKey: ["nebenkosten-abrechnungen-status", immobilieId, selectedYear] })
          }
          mietvertragId={zugangAbrechnung.mietvertragId}
          mieterName={mieterNamenText(zugangAbrechnung.mieterNamen)}
          abrechnungsjahr={selectedYear}
          saldo={(() => {
            const zeile = getVersandInfo(zugangAbrechnung.mietvertragId);
            return zeile && zeile.saldo !== null ? Number(zeile.saldo) : null;
          })()}
          pdfErstelltAm={getVersandInfo(zugangAbrechnung.mietvertragId)?.pdf_erstellt_am ?? null}
        />
      )}

      {vorauszahlungDialogAbrechnung?.mietvertragId && (
        <NebenkostenVorauszahlungDialog
          offen={!!vorauszahlungDialogAbrechnung}
          onClose={() => setVorauszahlungFuer(null)}
          onGespeichert={() => queryClient.invalidateQueries({ queryKey: festgestellteVorauszahlungKey(immobilieId, selectedYear) })}
          mietvertragId={vorauszahlungDialogAbrechnung.mietvertragId}
          mieterName={mieterNamenText(vorauszahlungDialogAbrechnung.mieterNamen)}
          abrechnungsjahr={selectedYear}
          monate={vorauszahlungDialogAbrechnung.vorauszahlungsMonate}
        />
      )}
    </div>
  );
}
