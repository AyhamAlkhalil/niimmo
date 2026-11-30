import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { fristEndeText, tagBerlin } from "@/utils/nebenkostenFrist";

interface NebenkostenZugangDialogProps {
  offen: boolean;
  onClose: () => void;
  onGespeichert: () => void;
  mietvertragId: string;
  mieterName: string;
  abrechnungsjahr: number;
  /** Saldo der zuletzt erstellten Abrechnung (nebenkosten_abrechnungen.saldo) — dieser wird als mitgeteilt bestätigt */
  saldo: number | null;
  /** Zuletzt erstelltes PDF (ISO), zur Orientierung */
  pdfErstelltAm: string | null;
}

/**
 * Zugang einer per Post oder Bote versandten Abrechnung bestätigen (Review 30.11.2026, Befund 2.1).
 *
 * Ein heruntergeladenes PDF ist noch keine Mitteilung an den Mieter — es kann eine Vorschau sein. Als Mitteilung zählt
 * es erst mit dem hier bestätigten Zugangsdatum (Spalte post_zugestellt_am; der Trigger prüft: nicht in der Zukunft,
 * nicht vor Ende des Abrechnungsjahres, nicht vorverlegbar). Maßgeblich für die Frist ist das Zugangsdatum, nicht der
 * Tag der Bestätigung.
 */
export function NebenkostenZugangDialog({
  offen,
  onClose,
  onGespeichert,
  mietvertragId,
  mieterName,
  abrechnungsjahr,
  saldo,
  pdfErstelltAm,
}: NebenkostenZugangDialogProps) {
  const { toast } = useToast();
  const heute = tagBerlin();
  const fruehestens = `${abrechnungsjahr + 1}-01-01`;
  const [datum, setDatum] = useState(heute);
  const [speichert, setSpeichert] = useState(false);

  useEffect(() => {
    if (offen) setDatum(tagBerlin());
  }, [offen]);

  const ungueltig = !datum || datum > heute || datum < fruehestens;

  async function bestaetigen() {
    if (ungueltig || speichert) return;
    setSpeichert(true);
    try {
      // Spalte noch nicht in types.ts (Migration 20261130150000). select: RLS ließe ein UPDATE sonst still 0 Zeilen treffen
      const { data, error } = await (supabase as unknown as SupabaseClient)
        .from("nebenkosten_abrechnungen")
        .update({ post_zugestellt_am: datum })
        .eq("mietvertrag_id", mietvertragId)
        .eq("abrechnungsjahr", abrechnungsjahr)
        .select("id");
      if (error) throw new Error(error.message);
      if (!data || data.length === 0) throw new Error("Zu diesem Vertrag ist noch keine Abrechnung erstellt.");
      toast({
        title: "Zugang bestätigt",
        description: `${mieterName}: zugestellt am ${datum.split("-").reverse().join(".")}.`,
      });
      onGespeichert();
      onClose();
    } catch (fehler: unknown) {
      toast({
        title: "Zugang nicht bestätigt",
        description: fehler instanceof Error ? fehler.message : "Unbekannter Fehler",
        variant: "destructive",
      });
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <Dialog open={offen} onOpenChange={(o) => !o && !speichert && onClose()}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Zugang per Post oder Bote bestätigen</DialogTitle>
          <DialogDescription>
            {mieterName}: Die Abrechnung {abrechnungsjahr} gilt erst als mitgeteilt, wenn sie dem Mieter zugegangen
            ist. Bitte das Datum eintragen, an dem sie zugestellt wurde (Einwurf, Übergabe durch Boten) — nicht den Tag
            des Versands. Für die Frist zählt ein Zugang bis {fristEndeText(abrechnungsjahr)}. Der Zugang lässt sich
            danach nicht zurücknehmen oder vorverlegen.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          {saldo !== null && (
            <p className="text-muted-foreground">
              Bestätigt wird die zuletzt erstellte Abrechnung mit einem Saldo von{" "}
              <span className="font-medium text-foreground">
                {saldo.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €
              </span>
              {pdfErstelltAm && ` (PDF vom ${new Date(pdfErstelltAm).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" })})`}.
            </p>
          )}
          <div className="space-y-1">
            <Label htmlFor="zugang-datum">Zugegangen am</Label>
            <Input
              id="zugang-datum"
              type="date"
              value={datum}
              min={fruehestens}
              max={heute}
              onChange={(e) => setDatum(e.target.value)}
              aria-invalid={ungueltig || undefined}
            />
            {ungueltig && (
              <p className="text-xs text-destructive" role="alert">
                Das Datum muss zwischen {fruehestens.split("-").reverse().join(".")} und heute liegen.
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={speichert}>
            Abbrechen
          </Button>
          <Button onClick={bestaetigen} disabled={ungueltig || speichert} className="gap-2">
            {speichert && <Loader2 className="h-4 w-4 animate-spin" />}
            Zugang bestätigen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
