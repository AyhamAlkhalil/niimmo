import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { format, parseISO } from "date-fns";
import { de } from "date-fns/locale";
import {
  Plus, Pencil, Trash2, Building2, CreditCard,
  X, Percent, ChevronDown, ChevronUp, AlertCircle,
} from "lucide-react";
import { Seitenkopf } from "@/components/dashboard/Seitenkopf";
import { darlehenStand, summiereDarlehen, type DarlehenStand } from "@/utils/darlehenBerechnung";
import { formatIsoDatum } from "@/utils/zahlungenAnsicht";
import { EURO_BETRAG_HINWEIS, istUngueltigerEuroBetrag, leseEuroBetrag } from "@/utils/euroBetrag";

// ─── Types ───────────────────────────────────────────────────────────────────

interface DarlehenVerwaltungProps {
  onBack: () => void;
}

interface Darlehen {
  id: string;
  bezeichnung: string;
  bank: string | null;
  kontonummer: string | null;
  darlehensbetrag: number;
  restschuld: number | null;
  restschuld_stichtag: string | null;
  zinssatz_prozent: number | null;
  tilgungssatz_prozent: number | null;
  monatliche_rate: number | null;
  start_datum: string | null;
  ende_datum: string | null;
  notizen: string | null;
  erstellt_am: string | null;
}

interface Immobilie {
  id: string;
  name: string;
}

interface Zahlung {
  id: string;
  betrag: number;
  buchungsdatum: string;
  empfaengername: string | null;
  iban: string | null;
  verwendungszweck: string | null;
  kategorie: string | null;
}

interface DarlehenImmobilie {
  id: string;
  darlehen_id: string;
  immobilie_id: string;
}

interface DarlehenForm {
  bezeichnung: string;
  bank: string;
  kontonummer: string;
  darlehensbetrag: string;
  restschuld: string;
  restschuld_stichtag: string;
  zinssatz_prozent: string;
  tilgungssatz_prozent: string;
  monatliche_rate: string;
  start_datum: string;
  ende_datum: string;
  notizen: string;
  immobilien_ids: string[];
}

const FORM_EMPTY: DarlehenForm = {
  bezeichnung: "",
  bank: "",
  kontonummer: "",
  darlehensbetrag: "",
  restschuld: "",
  restschuld_stichtag: "",
  zinssatz_prozent: "",
  tilgungssatz_prozent: "",
  monatliche_rate: "",
  start_datum: "",
  ende_datum: "",
  notizen: "",
  immobilien_ids: [],
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatEuro(value: number | null | undefined): string {
  if (value === null || value === undefined) return "–";
  return new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value);
}

function formatProzent(value: number | null | undefined): string {
  if (value === null || value === undefined) return "–";
  // Variable Sätze haben drei oder vier Nachkommastellen (3,839 %)
  return value.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + " %";
}

function formatIBAN(raw: string | null | undefined): string {
  if (!raw) return "–";
  const clean = raw.replace(/\s/g, "");
  return clean.replace(/(.{4})/g, "$1 ").trim();
}

/** Nur für Prozentsätze: Variable Sätze haben drei oder vier Nachkommastellen („3.839"), dort ist der Punkt Dezimaltrenner. */
function parseNum(s: string): number {
  const v = parseFloat(s.replace(",", "."));
  return isNaN(v) ? 0 : v;
}

/** Leeres Feld heißt „nicht gepflegt", nicht 0 — eine Restschuld 0 sähe sonst wie getilgt aus. */
function zahlOderNull(s: string): number | null {
  return s.trim() === "" ? null : parseNum(s);
}

// Abnahmeprüfung 30.11.2026 (3.4): Darlehensbetrag, Restschuld und Rate liefen über parseNum, „1.200" wurde
// still zu 1,20 €. Euro-Felder lesen jetzt über leseEuroBetrag; ein mehrdeutiger Betrag sperrt das Speichern.
const EURO_FELDER = ["darlehensbetrag", "restschuld", "monatliche_rate"] as const;

/** Euro-Feld für Anzeige und Vorschau: leer oder unlesbar zählt als 0. */
function euroVorschau(s: string): number {
  return leseEuroBetrag(s) ?? 0;
}

/** Euro-Feld zum Speichern: leer → null; ein unlesbarer Wert ist vorher in handleSave abgefangen. */
function euroZumSpeichern(s: string): number | null {
  const betrag = leseEuroBetrag(s);
  if (betrag === undefined) throw new Error(EURO_BETRAG_HINWEIS);
  return betrag;
}

// Der Tilgungsplan stand bis zum 22.10.2026 hier und begann jeden Monat neu mit der gespeicherten
// Restschuld. Zins, Tilgung und Restschuld heute rechnet jetzt utils/darlehenBerechnung.ts — dieselbe
// Rechnung wie in der Objektansicht.

/** Markierung eines abgelehnten Euro-Felds, wie in der Direkterfassung. */
function euroFeldPruefung(wert: string) {
  const ungueltig = istUngueltigerEuroBetrag(wert);
  return {
    "aria-invalid": ungueltig || undefined,
    className: ungueltig ? "border-destructive focus-visible:border-destructive" : undefined,
  };
}

function EuroFeldHinweis({ wert }: { wert: string }) {
  if (!istUngueltigerEuroBetrag(wert)) return null;
  return <p className="text-xs text-destructive">{EURO_BETRAG_HINWEIS}</p>;
}

function berechneAutoRate(darlehensbetrag: number, zinssatz: number, tilgungssatz: number): number {
  return (darlehensbetrag * (zinssatz + tilgungssatz)) / 100 / 12;
}

// ─── Component ───────────────────────────────────────────────────────────────

export function DarlehenVerwaltung({ onBack }: DarlehenVerwaltungProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState("tilgungsplan");
  const [showAllMonate, setShowAllMonate] = useState(false);
  const [showDialog, setShowDialog] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<DarlehenForm>(FORM_EMPTY);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const queryClient = useQueryClient();

  // ── Queries ────────────────────────────────────────────────────────────────

  const { data: darlehen = [], isLoading, isError: darlehenFehler, refetch: darlehenNeuLaden } = useQuery<Darlehen[]>({
    queryKey: ["darlehen"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("darlehen")
        .select("*")
        .order("bezeichnung");
      if (error) throw error;
      return data ?? [];
    },
  });

  const {
    data: darlehenImmobilien = [],
    isError: zuordnungFehler,
    isSuccess: zuordnungGeladen,
    refetch: zuordnungNeuLaden,
  } = useQuery<DarlehenImmobilie[]>({
    queryKey: ["darlehen_immobilien"],
    queryFn: async () => {
      const { data, error } = await supabase.from("darlehen_immobilien").select("*");
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: immobilien = [] } = useQuery<Immobilie[]>({
    queryKey: ["immobilien_mini"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("immobilien")
        .select("id, name")
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const selectedDarlehen = darlehen.find((d) => d.id === selectedId) ?? null;

  const { data: zahlungen = [], isError: buchungenFehler, refetch: buchungenNeuLaden } = useQuery<Zahlung[]>({
    queryKey: ["darlehen_zahlungen_iban", selectedDarlehen?.kontonummer],
    queryFn: async () => {
      if (!selectedDarlehen?.kontonummer) return [];
      const clean = selectedDarlehen.kontonummer.replace(/\s/g, "");
      const { data, error } = await supabase
        .from("zahlungen")
        .select("id, betrag, buchungsdatum, empfaengername, iban, verwendungszweck, kategorie")
        .ilike("iban", `%${clean}%`)
        .order("buchungsdatum", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!selectedDarlehen?.kontonummer,
  });

  // ── Mutations ──────────────────────────────────────────────────────────────

  const saveMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string | null; data: DarlehenForm }) => {
      const payload = {
        bezeichnung: data.bezeichnung.trim(),
        bank: data.bank.trim() || null,
        kontonummer: data.kontonummer.trim().replace(/\s/g, "") || null,
        // Spalte ist NOT NULL DEFAULT 0 — leer bleibt wie bisher 0
        darlehensbetrag: euroZumSpeichern(data.darlehensbetrag) ?? 0,
        restschuld: euroZumSpeichern(data.restschuld),
        restschuld_stichtag: data.restschuld.trim() ? data.restschuld_stichtag || null : null,
        zinssatz_prozent: zahlOderNull(data.zinssatz_prozent),
        tilgungssatz_prozent: zahlOderNull(data.tilgungssatz_prozent),
        monatliche_rate: euroZumSpeichern(data.monatliche_rate),
        start_datum: data.start_datum || null,
        ende_datum: data.ende_datum || null,
        notizen: data.notizen.trim() || null,
      };

      let darlehenId = id;

      if (id) {
        const { error } = await supabase.from("darlehen").update(payload).eq("id", id);
        if (error) throw error;
      } else {
        const { data: created, error } = await supabase
          .from("darlehen")
          .insert(payload)
          .select("id")
          .single();
        if (error) throw error;
        darlehenId = created.id;
      }

      // Objektzuordnung: nur den Unterschied schreiben, beide Schritte prüfen (28.10.2026).
      // Vorher wurde alles gelöscht und neu eingefügt, ohne Fehlerprüfung — scheiterte das
      // Einfügen, meldete die App „aktualisiert“ und das Darlehen hing an keinem Objekt mehr.
      // Verglichen wird mit dem Stand der Datenbank, nicht mit dem Cache; erst einfügen,
      // dann entfernen, damit ein Fehler höchstens eine Zuordnung zu viel hinterlässt.
      const zuordnungFehlertext = (schritt: string) =>
        `${id ? "Konto gespeichert" : "Konto angelegt"}, aber die Objektzuordnung konnte nicht ${schritt} werden. Bitte erneut bearbeiten.`;
      let vorher: string[] = [];
      if (id) {
        const { data: bestehend, error: ladeFehler } = await supabase
          .from("darlehen_immobilien")
          .select("immobilie_id")
          .eq("darlehen_id", darlehenId!);
        if (ladeFehler) throw new Error(zuordnungFehlertext("gelesen"));
        vorher = (bestehend ?? []).map((z) => z.immobilie_id);
      }
      const nachher = [...new Set(data.immobilien_ids)];
      const einfuegen = nachher.filter((immoId) => !vorher.includes(immoId));
      const entfernen = vorher.filter((immoId) => !nachher.includes(immoId));

      if (einfuegen.length > 0) {
        const { error } = await supabase.from("darlehen_immobilien").insert(
          einfuegen.map((immoId) => ({ darlehen_id: darlehenId!, immobilie_id: immoId })),
        );
        if (error) throw new Error(zuordnungFehlertext("ergänzt"));
      }
      if (entfernen.length > 0) {
        const { error } = await supabase
          .from("darlehen_immobilien")
          .delete()
          .eq("darlehen_id", darlehenId!)
          .in("immobilie_id", entfernen);
        if (error) throw new Error(zuordnungFehlertext("entfernt"));
      }
    },
    // Auch nach einem Fehler neu laden: Das Konto selbst kann schon gespeichert sein.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["darlehen"] });
      queryClient.invalidateQueries({ queryKey: ["darlehen_immobilien"] });
      queryClient.invalidateQueries({ queryKey: ["objekt-darlehen"] });
      queryClient.invalidateQueries({ queryKey: ["darlehen-buchungen"] });
    },
    onSuccess: () => {
      closeDialog();
      toast.success(editId ? "Konto aktualisiert" : "Konto erstellt");
    },
    onError: (err: Error) => toast.error("Fehler: " + err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("darlehen").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ["darlehen"] });
      queryClient.invalidateQueries({ queryKey: ["darlehen_immobilien"] });
      queryClient.invalidateQueries({ queryKey: ["objekt-darlehen"] });
      if (selectedId === id) setSelectedId(null);
      setDeleteConfirmId(null);
      toast.success("Konto gelöscht");
    },
    onError: (err: Error) => toast.error("Fehler: " + err.message),
  });

  // ── Handlers ───────────────────────────────────────────────────────────────

  function openCreate() {
    setEditId(null);
    setForm({ ...FORM_EMPTY, restschuld_stichtag: format(new Date(), "yyyy-MM-dd") });
    setShowDialog(true);
  }

  // Bearbeiten erst, wenn die Objektzuordnungen geladen sind (28.10.2026). Vorher öffnete der
  // Dialog mit leerer Objektliste, und Speichern löschte alle Zuordnungen des Darlehens.
  const bearbeitenMoeglich = zuordnungGeladen && !zuordnungFehler;
  const bearbeitenHinweis = bearbeitenMoeglich
    ? undefined
    : zuordnungFehler
      ? "Objektzuordnungen konnten nicht geladen werden"
      : "Objektzuordnungen werden geladen …";

  function openEdit(d: Darlehen) {
    if (!bearbeitenMoeglich) {
      toast.error(bearbeitenHinweis ?? "Objektzuordnungen fehlen");
      return;
    }
    const immoIds = darlehenImmobilien
      .filter((di) => di.darlehen_id === d.id)
      .map((di) => di.immobilie_id);
    setEditId(d.id);
    setForm({
      bezeichnung: d.bezeichnung,
      bank: d.bank ?? "",
      kontonummer: d.kontonummer ? formatIBAN(d.kontonummer) : "",
      darlehensbetrag: d.darlehensbetrag ? String(d.darlehensbetrag) : "",
      restschuld: d.restschuld != null ? String(d.restschuld) : "",
      restschuld_stichtag: d.restschuld_stichtag ?? "",
      zinssatz_prozent: d.zinssatz_prozent != null ? String(d.zinssatz_prozent) : "",
      tilgungssatz_prozent: d.tilgungssatz_prozent ? String(d.tilgungssatz_prozent) : "",
      monatliche_rate: d.monatliche_rate != null ? String(d.monatliche_rate) : "",
      start_datum: d.start_datum ?? "",
      ende_datum: d.ende_datum ?? "",
      notizen: d.notizen ?? "",
      immobilien_ids: immoIds,
    });
    setShowDialog(true);
  }

  function closeDialog() {
    setShowDialog(false);
    setEditId(null);
    setForm(FORM_EMPTY);
  }

  function handleSave() {
    if (!form.bezeichnung.trim()) {
      toast.error("Bitte Bezeichnung angeben");
      return;
    }
    if (EURO_FELDER.some((feld) => istUngueltigerEuroBetrag(form[feld]))) {
      toast.error("Betrag prüfen", { description: EURO_BETRAG_HINWEIS });
      return;
    }
    if (form.restschuld.trim() && !form.restschuld_stichtag) {
      toast.error("Bitte angeben, zu welchem Tag die Restschuld gilt");
      return;
    }
    if (form.restschuld_stichtag > format(new Date(), "yyyy-MM-dd")) {
      toast.error("Der Stichtag der Restschuld darf nicht in der Zukunft liegen");
      return;
    }
    if (form.restschuld.trim() && form.ende_datum && form.ende_datum < form.restschuld_stichtag) {
      toast.error("„Laufzeit bis“ liegt vor dem Stichtag der Restschuld");
      return;
    }
    saveMutation.mutate({ id: editId, data: form });
  }

  function handleAutoRate() {
    const db = euroVorschau(form.darlehensbetrag);
    const zins = parseNum(form.zinssatz_prozent);
    const tilg = parseNum(form.tilgungssatz_prozent);
    if (!db || !zins || !tilg) {
      toast.error("Darlehensbetrag, Zinssatz und Tilgungssatz erforderlich");
      return;
    }
    const rate = berechneAutoRate(db, zins, tilg);
    setForm((f) => ({ ...f, monatliche_rate: rate.toFixed(2) }));
  }

  function toggleImmo(id: string, checked: boolean) {
    setForm((f) => ({
      ...f,
      immobilien_ids: checked
        ? [...f.immobilien_ids, id]
        : f.immobilien_ids.filter((x) => x !== id),
    }));
  }

  // ── Derived data ───────────────────────────────────────────────────────────

  function getLinkedImmobilien(darlehenId: string): Immobilie[] {
    const ids = darlehenImmobilien
      .filter((di) => di.darlehen_id === darlehenId)
      .map((di) => di.immobilie_id);
    return immobilien.filter((i) => ids.includes(i.id));
  }

  const heute = format(new Date(), "yyyy-MM-dd");
  const staende = useMemo(
    () => new Map<string, DarlehenStand>(darlehen.map((d) => [d.id, darlehenStand(d, heute)])),
    [darlehen, heute],
  );
  const summe = summiereDarlehen(
    darlehen.map((d) => ({ stand: staende.get(d.id)!, monatliche_rate: d.monatliche_rate })),
  );
  const gesamtschuld = summe.restschuld;
  const gesamtrate = summe.rate;
  const gesamtzins = summe.zins;

  const selectedStand = selectedDarlehen ? staende.get(selectedDarlehen.id) ?? null : null;
  const tilgungsplan = selectedStand?.kommendeRaten ?? [];
  const angezeigterPlan = showAllMonate ? tilgungsplan : tilgungsplan.slice(0, 24);

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen modern-dashboard-bg">
      <div className="mx-auto max-w-[1400px] px-4 pb-12 sm:px-6 lg:px-10">

        <Seitenkopf
          bereich="Finanzen"
          titel="Darlehenskonten"
          beschreibung={`${darlehen.length} Konten · ${formatEuro(gesamtschuld)} Gesamtschuld`}
          onZurueck={onBack}
          aktionen={
            <Button
              size="sm"
              onClick={openCreate}
              className="h-9"
            >
              <Plus className="h-3.5 w-3.5 mr-1" />
              Neues Konto
            </Button>
          }
        />

        {/* Summary KPIs */}
        <div className="mt-8 grid grid-cols-1 border-t border-foreground sm:grid-cols-3">
          <div className="min-w-0 border-b border-border py-4 sm:border-b-0 sm:pb-0 sm:pr-4">
            <p className="eyebrow">Gesamtschuld</p>
            <p className="mt-2 whitespace-nowrap text-2xl font-light leading-none tabular-nums text-foreground sm:text-3xl">
              {formatEuro(gesamtschuld)}
            </p>
            <p className="mt-1.5 text-xs text-muted-foreground">{darlehen.length} Konten</p>
          </div>
          <div className="min-w-0 border-b border-border py-4 last:border-b-0 sm:border-b-0 sm:border-l sm:px-4 sm:pb-0">
            <p className="eyebrow">Rate / Monat</p>
            <p className="mt-2 whitespace-nowrap text-2xl font-light leading-none tabular-nums text-foreground sm:text-3xl">
              {formatEuro(gesamtrate)}
            </p>
            <p className="mt-1.5 text-xs text-muted-foreground">Annuität gesamt</p>
          </div>
          <div className="min-w-0 border-b border-border py-4 last:border-b-0 sm:border-b-0 sm:border-l sm:px-4 sm:pb-0">
            <p className="eyebrow">Zinsen / Monat</p>
            <p className="mt-2 whitespace-nowrap text-2xl font-light leading-none tabular-nums text-warning sm:text-3xl">
              {formatEuro(gesamtzins)}
            </p>
            <p className="mt-1.5 text-xs text-muted-foreground">aktuell</p>
          </div>
        </div>

        {/* Main content */}
        <div className={`mt-8 flex flex-col md:flex-row gap-4 ${selectedId ? "md:items-start" : ""}`}>

          {/* Account list */}
          <div className={`${selectedId ? "w-full md:w-80 md:shrink-0" : "w-full"} space-y-2`}>
            {isLoading ? (
              <div className="glass-card rounded-xl p-8 text-center text-gray-400 text-sm">
                Lädt…
              </div>
            ) : darlehenFehler || zuordnungFehler || buchungenFehler ? (
              // Bis zum 27.10.2026: „Noch keine Darlehenskonten“ und Gesamtschuld 0 € bei einem Ladefehler
              <div role="alert" className="glass-card rounded-xl p-8 text-center text-sm text-destructive space-y-2">
                <div>Darlehen, Zuordnungen oder Buchungen konnten nicht geladen werden. Restschuld und Summen werden deshalb nicht angezeigt.</div>
                <button type="button" onClick={() => { darlehenNeuLaden(); zuordnungNeuLaden(); buchungenNeuLaden(); }} className="font-medium text-primary underline-offset-4 hover:underline">Erneut versuchen</button>
              </div>
            ) : darlehen.length === 0 ? (
              <div className="glass-card rounded-xl p-10 flex flex-col items-center gap-3 text-gray-400">
                <CreditCard className="h-10 w-10 opacity-30" />
                <div className="text-sm">Noch keine Darlehenskonten</div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={openCreate}
                >
                  Erstes Konto anlegen
                </Button>
              </div>
            ) : (
              darlehen.map((d) => {
                const linked = getLinkedImmobilien(d.id);
                const isSelected = selectedId === d.id;
                const stand = staende.get(d.id);
                const zinsProMonat = stand?.naechsteRate?.zins ?? null;
                const tilgungProMonat = stand?.naechsteRate?.tilgung ?? null;

                return (
                  <div
                    key={d.id}
                    onClick={() => {
                      setSelectedId(isSelected ? null : d.id);
                      setShowAllMonate(false);
                    }}
                    className={`glass-card rounded-xl p-3 sm:p-4 cursor-pointer transition-all border-l-4 ${
                      isSelected
                        ? "border-l-primary shadow-md"
                        : "border-l-transparent hover:shadow-sm"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        {/* Name */}
                        <div className="font-semibold text-sm text-gray-800 truncate mb-0.5">
                          {d.bezeichnung}
                        </div>

                        {/* Bank */}
                        {d.bank && (
                          <div className="text-xs text-gray-500 mb-1">{d.bank}</div>
                        )}

                        {/* Linked Immobilien */}
                        {linked.length > 0 && (
                          <div className="flex items-center gap-1 mb-1.5">
                            <Building2 className="h-3 w-3 text-gray-400 shrink-0" />
                            <span className="text-xs text-gray-500 truncate">
                              {linked.map((i) => i.name).join(", ")}
                            </span>
                          </div>
                        )}

                        {/* IBAN */}
                        {d.kontonummer && (
                          <div className="mb-2 text-xs tabular-nums tracking-[0.06em] text-muted-foreground">
                            {formatIBAN(d.kontonummer)}
                          </div>
                        )}

                        {/* Restschuld + Rate */}
                        <div className="flex items-baseline gap-2 mb-2">
                          <span className="font-display text-2xl leading-none tabular-nums text-foreground">
                            {formatEuro(stand?.restschuld)}
                          </span>
                          {d.monatliche_rate && (
                            <>
                              <span className="text-gray-300 text-xs">·</span>
                              <span className="text-xs tabular-nums text-muted-foreground">
                                {formatEuro(d.monatliche_rate)}/Mon.
                              </span>
                            </>
                          )}
                        </div>

                        {/* Badges */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {d.zinssatz_prozent !== null && (
                            <Badge variant="secondary" className="text-xs px-1.5 py-0 h-4">
                              {formatProzent(d.zinssatz_prozent)} Zins
                            </Badge>
                          )}
                          {!!d.tilgungssatz_prozent && (
                            <Badge variant="secondary" className="text-xs px-1.5 py-0 h-4">
                              {formatProzent(d.tilgungssatz_prozent)} Tilgung
                            </Badge>
                          )}
                          {zinsProMonat !== null && (
                            <Badge
                              variant="outline"
                              className="text-xs px-1.5 py-0 h-4 border-yellow-200 text-yellow-700 bg-yellow-50"
                            >
                              {formatEuro(zinsProMonat)} Zinsen
                            </Badge>
                          )}
                          {tilgungProMonat !== null && tilgungProMonat > 0 && (
                            <Badge
                              variant="outline"
                              className="text-xs px-1.5 py-0 h-4 border-green-200 text-green-700 bg-green-50"
                            >
                              {formatEuro(tilgungProMonat)} Tilgung
                            </Badge>
                          )}
                        </div>
                      </div>

                      {/* Actions */}
                      <div
                        className="flex items-center gap-0.5 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-gray-400 hover:text-gray-700"
                          onClick={() => openEdit(d)}
                          disabled={!bearbeitenMoeglich}
                          title={bearbeitenHinweis}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-gray-400 hover:text-red-500"
                          onClick={() => setDeleteConfirmId(d.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Detail panel */}
          {selectedDarlehen && (
            <div className="flex-1 min-w-0">
              <div className="glass-card rounded-xl overflow-hidden">
                {/* Detail header */}
                <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
                  <div>
                    <div className="font-semibold text-sm text-gray-800">
                      {selectedDarlehen.bezeichnung}
                    </div>
                    {selectedDarlehen.bank && (
                      <div className="text-xs text-gray-500">{selectedDarlehen.bank}</div>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-gray-400 hover:text-gray-700"
                    onClick={() => setSelectedId(null)}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>

                <Tabs
                  value={detailTab}
                  onValueChange={setDetailTab}
                  className="w-full"
                >
                  <div className="px-4 pt-3">
                    <TabsList className="h-9">
                      <TabsTrigger value="tilgungsplan" className="text-xs h-7">
                        Tilgungsplan
                      </TabsTrigger>
                      <TabsTrigger value="zahlungen" className="text-xs h-7">
                        Zahlungen
                      </TabsTrigger>
                      <TabsTrigger value="details" className="text-xs h-7">
                        Details
                      </TabsTrigger>
                    </TabsList>
                  </div>

                  {/* ── Tilgungsplan ── */}
                  <TabsContent value="tilgungsplan" className="px-4 pb-4 mt-3">
                    {selectedStand?.status === "unvollstaendig" ? (
                      <div className="flex flex-col items-center gap-2 py-10 text-gray-400">
                        <AlertCircle className="h-8 w-8 opacity-40" />
                        <div className="text-sm text-center">
                          Zinssatz, Rate und Restschuld hinterlegen,
                          <br />
                          um den Tilgungsplan zu berechnen.
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="mt-1"
                          onClick={() => openEdit(selectedDarlehen)}
                          disabled={!bearbeitenMoeglich}
                          title={bearbeitenHinweis}
                        >
                          Jetzt bearbeiten
                        </Button>
                      </div>
                    ) : selectedStand?.status === "getilgt" ? (
                      <div className="py-10 text-center text-sm text-muted-foreground">
                        Getilgt{selectedStand.getilgtAm ? ` mit der Rate am ${formatIsoDatum(selectedStand.getilgtAm)}` : ""}.
                      </div>
                    ) : selectedStand?.status === "zu_lang" ||
                      (selectedStand?.status === "nur_zins" && !selectedDarlehen.ende_datum) ? (
                      <div className="flex flex-col items-center gap-2 py-10 text-center">
                        <AlertCircle className="h-8 w-8 text-muted-foreground opacity-60" />
                        <div className="max-w-sm text-sm text-muted-foreground">
                          {selectedStand.status === "nur_zins"
                            ? `Endfällig: Die Rate von ${formatEuro(selectedDarlehen.monatliche_rate)} ist reiner Zins. Die Restschuld von ${formatEuro(selectedStand.restschuld)} bleibt bis zum Laufzeitende stehen, das nicht hinterlegt ist.`
                            : "Die Rate tilgt so wenig, dass das Darlehen in 50 Jahren nicht abbezahlt ist. Zinssatz und Rate prüfen."}
                        </div>
                      </div>
                    ) : selectedStand?.status !== "zins_nicht_gedeckt" && tilgungsplan.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 py-10 text-center">
                        <AlertCircle className="h-8 w-8 text-warning opacity-70" />
                        <div className="max-w-sm text-sm text-muted-foreground">
                          Die Laufzeit endete am {formatIsoDatum(selectedDarlehen.ende_datum)}
                          {selectedStand?.restschuldAmLaufzeitende != null &&
                            ` — damals noch offen: ${formatEuro(selectedStand.restschuldAmLaufzeitende)}`}
                          . Anschlussfinanzierung oder neue Konditionen eintragen.
                        </div>
                        <Button variant="outline" size="sm" className="mt-1" onClick={() => openEdit(selectedDarlehen)} disabled={!bearbeitenMoeglich} title={bearbeitenHinweis}>
                          Jetzt bearbeiten
                        </Button>
                      </div>
                    ) : selectedStand?.status === "zins_nicht_gedeckt" ? (
                      <div className="flex flex-col items-center gap-2 py-10 text-amber-600">
                        <AlertCircle className="h-8 w-8 opacity-70" />
                        <div className="text-sm text-center font-medium">
                          Rate deckt die Zinsen nicht
                        </div>
                        <div className="text-xs text-gray-500 text-center max-w-xs">
                          Die monatliche Rate ({selectedDarlehen.monatliche_rate?.toLocaleString("de-DE", { minimumFractionDigits: 2 })} €) ist niedriger als die monatlichen Zinsen. Das Darlehen kann so nicht getilgt werden. Bitte Rate erhöhen.
                        </div>
                        <Button variant="outline" size="sm" className="mt-1" onClick={() => openEdit(selectedDarlehen)} disabled={!bearbeitenMoeglich} title={bearbeitenHinweis}>
                          Rate anpassen
                        </Button>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between mb-3">
                          <div className="text-xs text-gray-500">
                            Ab {format(parseISO(tilgungsplan[0].faellig), "MMMM yyyy", { locale: de })} ·{" "}
                            {tilgungsplan.length} Raten
                            {selectedStand?.getilgtAm &&
                              ` · schuldenfrei ${format(parseISO(selectedStand.getilgtAm), "MMMM yyyy", { locale: de })}`}
                            {selectedStand?.restschuldAmLaufzeitende != null &&
                              ` · am ${formatIsoDatum(selectedDarlehen.ende_datum)} noch offen: ${formatEuro(selectedStand.restschuldAmLaufzeitende)}`}
                          </div>
                          {tilgungsplan.length > 24 && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 text-xs px-2 text-gray-500"
                              onClick={() => setShowAllMonate((v) => !v)}
                            >
                              {showAllMonate ? (
                                <>
                                  <ChevronUp className="h-3 w-3 mr-1" />
                                  Weniger
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="h-3 w-3 mr-1" />
                                  Alle {tilgungsplan.length}
                                </>
                              )}
                            </Button>
                          )}
                        </div>

                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow className="border-gray-100 hover:bg-transparent">
                                <TableHead className="text-xs text-gray-500 py-2 font-medium whitespace-nowrap">Monat</TableHead>
                                <TableHead className="text-xs text-gray-500 py-2 text-right font-medium whitespace-nowrap">Rate</TableHead>
                                <TableHead className="text-xs text-gray-500 py-2 text-right font-medium whitespace-nowrap">Zinsen</TableHead>
                                <TableHead className="text-xs text-gray-500 py-2 text-right font-medium whitespace-nowrap">Tilgung</TableHead>
                                <TableHead className="text-xs text-gray-500 py-2 text-right font-medium whitespace-nowrap">Restschuld</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {angezeigterPlan.map((e) => (
                                <TableRow
                                  key={e.faellig}
                                  className="border-gray-50 hover:bg-gray-50/50"
                                >
                                  <TableCell className="text-xs text-gray-700 py-1.5 whitespace-nowrap">
                                    {format(parseISO(e.faellig), "MMM yyyy", { locale: de })}
                                  </TableCell>
                                  <TableCell className="text-xs tabular-nums text-foreground py-1.5 text-right whitespace-nowrap">
                                    {formatEuro(e.rate)}
                                  </TableCell>
                                  <TableCell className="text-xs tabular-nums text-warning py-1.5 text-right whitespace-nowrap">
                                    {formatEuro(e.zins)}
                                  </TableCell>
                                  <TableCell className="text-xs tabular-nums text-success py-1.5 text-right whitespace-nowrap">
                                    {formatEuro(e.tilgung)}
                                  </TableCell>
                                  <TableCell className="text-xs tabular-nums text-brand py-1.5 text-right whitespace-nowrap">
                                    {formatEuro(e.restschuld)}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>

                        {!showAllMonate && tilgungsplan.length > 24 && (
                          <div className="text-center text-xs text-gray-400 py-3">
                            + {tilgungsplan.length - 24} weitere Monate
                          </div>
                        )}
                      </>
                    )}
                  </TabsContent>

                  {/* ── Zahlungen ── */}
                  <TabsContent value="zahlungen" className="px-4 pb-4 mt-3">
                    {!selectedDarlehen.kontonummer ? (
                      <div className="flex flex-col items-center gap-2 py-10 text-gray-400">
                        <AlertCircle className="h-8 w-8 opacity-40" />
                        <div className="text-sm">Keine IBAN hinterlegt.</div>
                      </div>
                    ) : zahlungen.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 py-10 text-gray-400">
                        <CreditCard className="h-8 w-8 opacity-40" />
                        <div className="text-sm text-center">
                          Keine Zahlungen mit IBAN
                          <br />
                          <span className="font-mono text-xs tracking-wider">
                            {formatIBAN(selectedDarlehen.kontonummer)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="text-xs text-gray-500 mb-3">
                          {zahlungen.length} Zahlungen ·{" "}
                          <span className="font-mono tracking-wider">
                            {formatIBAN(selectedDarlehen.kontonummer)}
                          </span>
                        </div>
                        <Table>
                          <TableHeader>
                            <TableRow className="border-gray-100 hover:bg-transparent">
                              <TableHead className="text-xs text-gray-500 py-2 font-medium">Datum</TableHead>
                              <TableHead className="text-xs text-gray-500 py-2 font-medium">Empfänger</TableHead>
                              <TableHead className="text-xs text-gray-500 py-2 font-medium">Verwendungszweck</TableHead>
                              <TableHead className="text-xs text-gray-500 py-2 text-right font-medium">Betrag</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {zahlungen.map((z) => (
                              <TableRow key={z.id} className="border-gray-50 hover:bg-gray-50/50">
                                <TableCell className="text-xs text-gray-700 py-1.5 whitespace-nowrap">
                                  {z.buchungsdatum}
                                </TableCell>
                                <TableCell className="text-xs text-gray-700 py-1.5 max-w-32 truncate">
                                  {z.empfaengername || "–"}
                                </TableCell>
                                <TableCell className="text-xs text-gray-400 py-1.5 max-w-48 truncate">
                                  {z.verwendungszweck || "–"}
                                </TableCell>
                                <TableCell
                                  className={`text-xs tabular-nums py-1.5 text-right ${
                                    z.betrag < 0 ? "text-red-600" : "text-green-700"
                                  }`}
                                >
                                  {formatEuro(z.betrag)}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </>
                    )}
                  </TabsContent>

                  {/* ── Details ── */}
                  <TabsContent value="details" className="px-4 pb-4 mt-3">
                    <div className="max-w-sm divide-y divide-gray-100">
                      {(
                        [
                          ["Darlehensbetrag", formatEuro(selectedDarlehen.darlehensbetrag)],
                          [
                            selectedDarlehen.restschuld_stichtag
                              ? `Restschuld per ${formatIsoDatum(selectedDarlehen.restschuld_stichtag)}`
                              : "Restschuld (ohne Stichtag)",
                            formatEuro(selectedDarlehen.restschuld),
                          ],
                          ["Restschuld heute", formatEuro(selectedStand?.restschuld)],
                          ["Monatliche Rate", formatEuro(selectedDarlehen.monatliche_rate)],
                          ["Zinssatz p.a.", formatProzent(selectedDarlehen.zinssatz_prozent)],
                          ["Tilgungssatz p.a.", formatProzent(selectedDarlehen.tilgungssatz_prozent)],
                          ["Zinsanteil nächste Rate", formatEuro(selectedStand?.naechsteRate?.zins)],
                          ["Tilgungsanteil nächste Rate", formatEuro(selectedStand?.naechsteRate?.tilgung)],
                          [
                            "Schuldenfrei voraussichtlich",
                            selectedStand?.getilgtAm
                              ? format(parseISO(selectedStand.getilgtAm), "MMMM yyyy", { locale: de })
                              : "–",
                          ],
                          ["IBAN", formatIBAN(selectedDarlehen.kontonummer)],
                          ["Bank", selectedDarlehen.bank || "–"],
                          ["Laufzeit ab", selectedDarlehen.start_datum || "–"],
                          ["Laufzeit bis", selectedDarlehen.ende_datum || "–"],
                        ] as [string, string][]
                      ).map(([label, value]) => (
                        <div key={label} className="flex items-center justify-between py-2.5">
                          <span className="text-xs text-gray-500">{label}</span>
                          <span className="text-xs tabular-nums text-foreground">{value}</span>
                        </div>
                      ))}
                      {selectedDarlehen.notizen && (
                        <div className="py-2.5">
                          <div className="text-xs text-gray-500 mb-1">Notizen</div>
                          <div className="text-xs text-gray-700 leading-relaxed">
                            {selectedDarlehen.notizen}
                          </div>
                        </div>
                      )}
                    </div>

                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-4"
                      onClick={() => openEdit(selectedDarlehen)}
                      disabled={!bearbeitenMoeglich}
                      title={bearbeitenHinweis}
                    >
                      <Pencil className="h-3.5 w-3.5 mr-1.5" />
                      Bearbeiten
                    </Button>
                  </TabsContent>
                </Tabs>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Create / Edit Dialog ──────────────────────────────────────────── */}
      <Dialog open={showDialog} onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editId ? "Darlehenskonto bearbeiten" : "Neues Darlehenskonto"}
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-1">
            {/* Bezeichnung */}
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Bezeichnung *</Label>
              <Input
                value={form.bezeichnung}
                onChange={(e) => setForm((f) => ({ ...f, bezeichnung: e.target.value }))}
                placeholder="z. B. Obj. 01 AV MFH Saarstr."
              />
            </div>

            {/* Bank + IBAN */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Bank</Label>
                <Input
                  value={form.bank}
                  onChange={(e) => setForm((f) => ({ ...f, bank: e.target.value }))}
                  placeholder="z. B. Sparkasse"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">IBAN</Label>
                <Input
                  value={form.kontonummer}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, kontonummer: e.target.value.toUpperCase() }))
                  }
                  placeholder="DE81 2559 …"
                  className="font-mono text-sm tracking-wider"
                />
              </div>
            </div>

            {/* Immobilien */}
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Zugehörige Immobilie(n)</Label>
              <div className="max-h-28 overflow-y-auto space-y-1 rounded-md border p-2 bg-gray-50">
                {immobilien.map((immo) => (
                  <label
                    key={immo.id}
                    className="flex items-center gap-2 cursor-pointer px-1 py-0.5 rounded hover:bg-white text-xs text-gray-700"
                  >
                    <input
                      type="checkbox"
                      checked={form.immobilien_ids.includes(immo.id)}
                      onChange={(e) => toggleImmo(immo.id, e.target.checked)}
                      className="accent-red-500"
                    />
                    {immo.name}
                  </label>
                ))}
              </div>
            </div>

            {/* Konditionen */}
            <div className="border-t pt-3">
              <div className="text-xs text-gray-500 font-semibold mb-3 flex items-center gap-1.5 uppercase tracking-wide">
                <Percent className="h-3.5 w-3.5" />
                Konditionen
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-gray-600">Darlehensbetrag (€)</Label>
                  <Input
                    type="number"
                    value={form.darlehensbetrag}
                    onChange={(e) => setForm((f) => ({ ...f, darlehensbetrag: e.target.value }))}
                    {...euroFeldPruefung(form.darlehensbetrag)}
                  />
                  <EuroFeldHinweis wert={form.darlehensbetrag} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-gray-600">Restschuld (€)</Label>
                  <Input
                    type="number"
                    value={form.restschuld}
                    // Eine neue Restschuld ist fast immer der heutige Stand. Bliebe der alte Stichtag
                    // stehen, würden die Raten seitdem ein zweites Mal abgezogen.
                    onChange={(e) =>
                      setForm((f) => ({ ...f, restschuld: e.target.value, restschuld_stichtag: format(new Date(), "yyyy-MM-dd") }))
                    }
                    {...euroFeldPruefung(form.restschuld)}
                  />
                  <EuroFeldHinweis wert={form.restschuld} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-gray-600">Zinssatz (% p.a.)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={form.zinssatz_prozent}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, zinssatz_prozent: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-gray-600">Tilgungssatz (% p.a.)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={form.tilgungssatz_prozent}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, tilgungssatz_prozent: e.target.value }))
                    }
                  />
                </div>
              </div>

              {/* Stichtag der Restschuld */}
              <div className="space-y-1.5 mt-3">
                <Label className="text-xs text-gray-600">Restschuld gilt per</Label>
                <Input
                  type="date"
                  value={form.restschuld_stichtag}
                  onChange={(e) => setForm((f) => ({ ...f, restschuld_stichtag: e.target.value }))}
                />
                <p className="text-xs text-muted-foreground">
                  Stand nach allen bis zu diesem Tag fälligen Raten, z. B. laut Kontoauszug. Ab hier rechnet die
                  Anwendung Zins und Tilgung Monat für Monat fort.
                </p>
              </div>

              {/* Rate */}
              <div className="space-y-1.5 mt-3">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-gray-600">Monatliche Rate (€)</Label>
                  <button
                    type="button"
                    onClick={handleAutoRate}
                    className="text-xs text-primary hover:underline"
                  >
                    Auto-berechnen
                  </button>
                </div>
                <Input
                  type="number"
                  step="0.01"
                  value={form.monatliche_rate}
                  onChange={(e) => setForm((f) => ({ ...f, monatliche_rate: e.target.value }))}
                  {...euroFeldPruefung(form.monatliche_rate)}
                />
                <EuroFeldHinweis wert={form.monatliche_rate} />
                {euroVorschau(form.darlehensbetrag) > 0 &&
                  parseNum(form.zinssatz_prozent) > 0 &&
                  parseNum(form.tilgungssatz_prozent) > 0 && (
                    <div className="text-xs text-gray-400">
                      Berechnet:{" "}
                      {formatEuro(
                        berechneAutoRate(
                          euroVorschau(form.darlehensbetrag),
                          parseNum(form.zinssatz_prozent),
                          parseNum(form.tilgungssatz_prozent),
                        ),
                      )}
                    </div>
                  )}
              </div>
            </div>

            {/* Laufzeit */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Laufzeit ab</Label>
                <Input
                  type="date"
                  value={form.start_datum}
                  onChange={(e) => setForm((f) => ({ ...f, start_datum: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-gray-600">Laufzeit bis</Label>
                <Input
                  type="date"
                  value={form.ende_datum}
                  onChange={(e) => setForm((f) => ({ ...f, ende_datum: e.target.value }))}
                />
              </div>
            </div>

            {/* Notizen */}
            <div className="space-y-1.5">
              <Label className="text-xs text-gray-600">Notizen</Label>
              <Textarea
                value={form.notizen}
                onChange={(e) => setForm((f) => ({ ...f, notizen: e.target.value }))}
                className="resize-none"
                rows={2}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button variant="outline" onClick={closeDialog}>
              Abbrechen
            </Button>
            <Button
              onClick={handleSave}
              disabled={saveMutation.isPending}
            >
              {saveMutation.isPending ? "Speichern…" : editId ? "Speichern" : "Erstellen"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Delete Confirm ────────────────────────────────────────────────── */}
      <Dialog open={!!deleteConfirmId} onOpenChange={() => setDeleteConfirmId(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Konto löschen?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-gray-500">
            Das Darlehenskonto und alle Zuordnungen werden unwiderruflich gelöscht.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setDeleteConfirmId(null)}>
              Abbrechen
            </Button>
            <Button
              variant="destructive"
              onClick={() => deleteConfirmId && deleteMutation.mutate(deleteConfirmId)}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? "Löschen…" : "Löschen"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default DarlehenVerwaltung;
