import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Euro, Calendar, AlertTriangle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { istMonatsmiete, leseForderungsbetrag } from "@/utils/rueckstandsberechnung";
import { EURO_BETRAG_HINWEIS } from "@/utils/euroBetrag";
import { berlinerKalendertag } from "@/utils/mahnungVersand";
import { monatsmieteHinweis } from "@/utils/forderungAnlegen";

/**
 * Typen einer Forderung (Prüfregel mietforderungen_typ_check). „Sonstige“ seit 30.11.2026 (Abnahmeprüfung, 1.4):
 * Eine Schadensersatz- oder Reparaturforderung ließ sich bis dahin nur als „Miete“ anlegen und zählte für Mahnung und
 * fristlose Kündigung als Mietrückstand. Sie zählt jetzt zum fälligen Rückstand, aber nie als Miete.
 */
const FORDERUNGSTYPEN = [
  { wert: "Miete", text: "Miete", hinweis: "Monatsmiete oder Mietnachforderung — zählt als Miete, auch für Mahnung und fristlose Kündigung." },
  { wert: "BKA", text: "BKA", hinweis: "Betriebskostennachzahlung, negativ ein Guthaben aus der Abrechnung." },
  { wert: "Sonstige", text: "Sonstige", hinweis: "z. B. Schadensersatz oder Reparaturkosten — zählt zum Rückstand, aber nicht als Miete." },
] as const;
type Forderungstyp = (typeof FORDERUNGSTYPEN)[number]["wert"];

interface CreateForderungModalProps {
  isOpen: boolean;
  onClose: () => void;
  mietvertragId: string;
  currentKaltmiete?: number;
  currentBetriebskosten?: number;
}

const MONTHS = [
  { value: "01", label: "Januar" },
  { value: "02", label: "Februar" },
  { value: "03", label: "März" },
  { value: "04", label: "April" },
  { value: "05", label: "Mai" },
  { value: "06", label: "Juni" },
  { value: "07", label: "Juli" },
  { value: "08", label: "August" },
  { value: "09", label: "September" },
  { value: "10", label: "Oktober" },
  { value: "11", label: "November" },
  { value: "12", label: "Dezember" },
];

export const CreateForderungModal = ({
  isOpen,
  onClose,
  mietvertragId,
  currentKaltmiete = 0,
  currentBetriebskosten = 0,
}: CreateForderungModalProps) => {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [isLoading, setIsLoading] = useState(false);
  const [typ, setTyp] = useState<Forderungstyp>("Miete");
  const [sollmonat, setSollmonat] = useState("");
  const [sollbetrag, setSollbetrag] = useState("");
  // Bestätigung „ersetzt bzw. ergänzt die Monatsmiete“ (Review 30.11.2026 zu 3.2); gilt nur für Typ und Monat, zu denen sie gegeben wurde
  const [mieteBestaetigt, setMieteBestaetigt] = useState(false);
  useEffect(() => setMieteBestaetigt(false), [typ, sollmonat]);

  // Laufender oder künftiger Monat, Typ Miete: Steht dort schon eine Monatsmiete? Davon hängt ab, ob die Handforderung
  // die automatische ersetzt (Trigger handforderung_sollmonat_vormerken) oder hinzukommt (forderungAnlegen.ts)
  const laufenderMonat = berlinerKalendertag().slice(0, 7);
  const mieteMonatPruefen = isOpen && typ === "Miete" && !!sollmonat && sollmonat.slice(0, 7) >= laufenderMonat;
  const { data: vorhandeneMiete, isLoading: mieteLaedt, isError: mieteFehler } = useQuery({
    queryKey: ["monatsmiete-vorhanden", mietvertragId, sollmonat],
    enabled: mieteMonatPruefen,
    staleTime: 0,
    queryFn: async (): Promise<number | null> => {
      const { data, error } = await supabase
        .from("mietforderungen")
        .select("sollbetrag, typ, ruecklastschrift_am")
        .eq("mietvertrag_id", mietvertragId)
        .eq("sollmonat", sollmonat)
        .range(0, 99);
      if (error) throw error;
      const miete = (data ?? []).filter(istMonatsmiete);
      return miete.length > 0 ? miete.reduce((s, f) => s + (Number(f.sollbetrag) || 0), 0) : null;
    },
  });
  const leseBetrag = leseForderungsbetrag(sollbetrag);
  const hinweis = mieteMonatPruefen && !mieteLaedt && !mieteFehler
    ? monatsmieteHinweis({ typ, sollmonat, betrag: leseBetrag, laufenderMonat, vorhandeneMiete: vorhandeneMiete ?? null })
    : null;
  // Ohne geprüften Monat keine Monatsmiete anlegen: Ob sie ersetzt oder hinzukommt, wäre unklar
  const mieteGesperrt = mieteMonatPruefen && !(typeof leseBetrag === "number" && leseBetrag <= 0)
    && (mieteLaedt || mieteFehler || (!!hinweis && !mieteBestaetigt));

  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: currentYear + 2 - 2025 }, (_, i) => String(2025 + i));
  const totalRent = currentKaltmiete + currentBetriebskosten;

  const handleClose = () => {
    setTyp("Miete");
    setSollmonat("");
    setSollbetrag("");
    setMieteBestaetigt(false);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!sollmonat) {
      toast({ title: "Fehler", description: "Bitte einen Monat wählen.", variant: "destructive" });
      return;
    }

    // Wie leseEuroBetrag, mit Vorzeichen (Abnahmeprüfung 30.11.2026, 3.4): „1.200“ wurde mit parseFloat still 1,20 €
    const betrag = leseForderungsbetrag(sollbetrag);
    if (betrag === undefined) {
      toast({ title: "Fehler", description: EURO_BETRAG_HINWEIS, variant: "destructive" });
      return;
    }
    if (betrag === null || betrag === 0) {
      toast({ title: "Fehler", description: "Bitte einen gültigen Betrag eingeben.", variant: "destructive" });
      return;
    }
    if (mieteGesperrt) {
      toast({
        title: "Bitte bestätigen",
        description: hinweis?.text ?? "Ob für diesen Monat schon eine Monatsmiete steht, ist noch nicht geprüft.",
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);
    try {
      const { error } = await supabase.from("mietforderungen").insert({
        mietvertrag_id: mietvertragId,
        sollmonat,
        sollbetrag: betrag,
        typ,
      });

      if (error) throw error;

      toast({
        title: "Forderung erstellt",
        description: `${typ === "BKA" ? "BKA-Forderung" : typ === "Sonstige" ? "Sonstige Forderung" : "Forderung"} über ${Math.abs(betrag).toFixed(2)} € wurde eingetragen.`,
      });

      handleClose();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["mietforderungen", mietvertragId] }),
        // Die neue Forderung gehört sofort in Rückstandsliste und Mahnwesen (28.10.2026)
        queryClient.invalidateQueries({ queryKey: ["rueckstaende"] }),
      ]);
    } catch {
      toast({ title: "Fehler", description: "Forderung konnte nicht erstellt werden.", variant: "destructive" });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Forderung erstellen</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Typ */}
          <div>
            <div className="grid grid-cols-3 gap-1 p-1 bg-muted rounded-lg" role="radiogroup" aria-label="Art der Forderung">
              {FORDERUNGSTYPEN.map((t) => (
                <button
                  key={t.wert}
                  type="button"
                  role="radio"
                  aria-checked={typ === t.wert}
                  onClick={() => setTyp(t.wert)}
                  className={`py-1.5 rounded-md text-sm font-medium transition-all ${
                    typ === t.wert
                      ? "bg-background shadow-sm text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t.text}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground mt-1.5">
              {FORDERUNGSTYPEN.find((t) => t.wert === typ)?.hinweis}
            </p>
          </div>

          {/* Monat */}
          <div className="space-y-1.5">
            <Label className="flex items-center gap-2">
              <Calendar className="h-4 w-4" />
              Monat
            </Label>
            <Select value={sollmonat} onValueChange={setSollmonat}>
              <SelectTrigger>
                <SelectValue placeholder="Monat wählen" />
              </SelectTrigger>
              <SelectContent>
                {years.map((year) =>
                  MONTHS.map((month) => {
                    const val = `${year}-${month.value}-01`;
                    return (
                      <SelectItem key={val} value={val}>
                        {month.label} {year}
                      </SelectItem>
                    );
                  })
                )}
              </SelectContent>
            </Select>
          </div>

          {/* Betrag */}
          <div className="space-y-1.5">
            <Label htmlFor="sollbetrag" className="flex items-center gap-2">
              <Euro className="h-4 w-4" />
              Betrag
              {typ !== "Miete" && (
                <span className="text-xs font-normal text-muted-foreground">(negativ = Guthaben)</span>
              )}
            </Label>
            <div className="relative">
              <Input
                id="sollbetrag"
                type="number"
                step="0.01"
                value={sollbetrag}
                onChange={(e) => setSollbetrag(e.target.value)}
                placeholder="0,00"
                className="text-right pr-10"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">€</span>
            </div>
            {leseForderungsbetrag(sollbetrag) === undefined && (
              <p className="text-xs text-destructive" role="alert">{EURO_BETRAG_HINWEIS}</p>
            )}
            {typ === "Miete" && totalRent > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSollbetrag(String(totalRent))}
                className="w-full text-xs"
              >
                Aktuelle Miete übernehmen ({totalRent.toLocaleString()} €)
              </Button>
            )}
          </div>

          {/* Monatsmiete von Hand für den laufenden oder einen künftigen Monat (Review 30.11.2026 zu 3.2) */}
          {mieteMonatPruefen && mieteLaedt && (
            <p className="text-xs text-muted-foreground">Prüfe, ob für diesen Monat schon eine Monatsmiete steht …</p>
          )}
          {mieteMonatPruefen && mieteFehler && (
            <p className="text-xs text-destructive" role="alert">
              Ob für diesen Monat schon eine Monatsmiete steht, konnte nicht geprüft werden. Bitte den Dialog neu öffnen.
            </p>
          )}
          {hinweis && (
            <Alert variant={hinweis.art === "zusaetzlich" ? "destructive" : "default"}>
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="text-sm space-y-2">
                <p>{hinweis.text}</p>
                <label className="flex items-start gap-2 cursor-pointer">
                  <Checkbox
                    checked={mieteBestaetigt}
                    onCheckedChange={(an) => setMieteBestaetigt(an === true)}
                    className="mt-0.5"
                  />
                  <span>
                    {hinweis.art === "ersetzt"
                      ? "Ja, diese Forderung ersetzt die Monatsmiete dieses Monats."
                      : "Ja, diese Forderung kommt zur vorhandenen Monatsmiete hinzu."}
                  </span>
                </label>
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={handleClose}>
              Abbrechen
            </Button>
            <Button type="submit" disabled={isLoading || mieteGesperrt}>
              {isLoading ? "Speichern..." : "Erstellen"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
