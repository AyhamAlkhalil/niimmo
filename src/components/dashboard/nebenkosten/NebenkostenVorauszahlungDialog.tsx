import { useEffect, useMemo, useState } from "react";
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
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { useSchliessenMitRueckfrage } from "@/hooks/useSchliessenMitRueckfrage";
import {
  entferneFestgestellteVorauszahlung,
  speichereFestgestellteVorauszahlung,
} from "@/hooks/useNebenkostenDaten";
import { EURO_BETRAG_HINWEIS, istUngueltigerEuroBetrag, leseEuroBetrag } from "@/utils/euroBetrag";
import {
  einheitlicheVorauszahlung,
  monatText,
  type MonatsStatus,
  type VorauszahlungsMonat,
} from "@/utils/nebenkostenVorauszahlungPruefung";

interface NebenkostenVorauszahlungDialogProps {
  offen: boolean;
  onClose: () => void;
  /** Nach dem Speichern oder Entfernen: Daten neu laden */
  onGespeichert: () => void;
  mietvertragId: string;
  mieterName: string;
  abrechnungsjahr: number;
  monate: VorauszahlungsMonat[];
}

const STATUS_TEXT: Record<MonatsStatus, string> = {
  passt: "passt",
  kaltmiete_erhoeht: "Kaltmiete später erhöht",
  abweichung: "weicht ab",
  fehlt: "keine Miete",
  festgestellt: "festgestellt",
  verlauf: "aus Verlauf",
  anteilig: "anteilig",
};

const euro = (b: number | null) =>
  b === null ? "—" : `${b.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

const alsEingabe = (b: number) => b.toFixed(2).replace(".", ",");

/**
 * Vorauszahlung je Monat feststellen (Abnahmeprüfung 30.11.2026, Befund 2.3).
 *
 * Für jeden Monat der Nutzungsperiode im Abrechnungsjahr: Monatsmiete im Mietkonto, heutige Kaltmiete und die
 * Vorauszahlung, vorbelegt mit der vertraglichen (bzw. einer schon festgestellten). Gespeichert werden alle Monate auf
 * einmal in `betriebskosten_vorauszahlung_monate`; die Abrechnung rechnet danach mit diesen Beträgen und gibt den
 * Vertrag frei. Einen Vorschlag „Mietkonto − heutige Kaltmiete“ gibt es bewusst nicht mehr (Review 30.11.2026): Live
 * kamen die Abweichungen 2025 fast immer von einer späteren Kaltmieterhöhung, der Vorschlag hätte die Vorauszahlung um
 * die Erhöhung gekürzt und die Nachzahlung um 600–1.000 € zu hoch gemacht.
 */
export function NebenkostenVorauszahlungDialog({
  offen,
  onClose,
  onGespeichert,
  mietvertragId,
  mieterName,
  abrechnungsjahr,
  monate,
}: NebenkostenVorauszahlungDialogProps) {
  const { toast } = useToast();
  const [eingaben, setEingaben] = useState<Record<string, string>>({});
  const [speichert, setSpeichert] = useState(false);
  const { versucheSchliessen, eingabeErfassen, rueckfrageDialog } = useSchliessenMitRueckfrage({
    offen,
    onClose,
    sperre: speichert,
  });

  // Beim Öffnen mit der angerechneten Vorauszahlung vorbelegen: festgestellt, sonst laut Vertrag bzw. Verlauf
  useEffect(() => {
    if (!offen) return;
    setEingaben(Object.fromEntries(monate.map((m) => [m.monat, alsEingabe(m.vorauszahlung)])));
    // Nur beim Öffnen, sonst überschriebe ein Neuladen im Hintergrund die Eingaben
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offen, mietvertragId]);

  const betraege = useMemo(
    () => Object.fromEntries(monate.map((m) => [m.monat, leseEuroBetrag(eingaben[m.monat] ?? "")])),
    [monate, eingaben]
  );
  const ungueltig = monate.filter((m) => typeof betraege[m.monat] !== "number");
  const hatFestgestellte = monate.some((m) => m.status === "festgestellt");
  const vertraglich = einheitlicheVorauszahlung(monate);
  const erhoeht = monate.filter((m) => m.status === "kaltmiete_erhoeht");

  async function speichere(zeilen: { monat: string; betrag: number }[], titel: string) {
    if (speichert) return;
    setSpeichert(true);
    try {
      await speichereFestgestellteVorauszahlung(mietvertragId, zeilen);
      toast({ title: titel, description: `${zeilen.length} Monat(e) ${abrechnungsjahr} für ${mieterName} gespeichert.` });
      onGespeichert();
      onClose();
    } catch (fehler: unknown) {
      toast({
        title: "Nicht gespeichert",
        description: fehler instanceof Error ? fehler.message : "Unbekannter Fehler",
        variant: "destructive",
      });
    } finally {
      setSpeichert(false);
    }
  }

  function speichern() {
    if (ungueltig.length > 0) return;
    void speichere(
      monate.map((m) => ({ monat: m.monat, betrag: betraege[m.monat] as number })),
      "Vorauszahlung festgestellt"
    );
  }

  /** Ein Klick: alle Monate mit der Vorauszahlung laut Vertrag bzw. Verlauf (Review 30.11.2026) */
  function wieImVertrag() {
    void speichere(
      monate.map((m) => ({ monat: m.monat, betrag: m.vertraglich })),
      "Vorauszahlung wie im Vertrag bestätigt"
    );
  }

  async function entfernen() {
    if (speichert) return;
    setSpeichert(true);
    try {
      await entferneFestgestellteVorauszahlung(mietvertragId, abrechnungsjahr);
      toast({ title: "Feststellung entfernt", description: "Die Abrechnung rechnet wieder mit dem Vertrag." });
      onGespeichert();
      onClose();
    } catch (fehler: unknown) {
      toast({
        title: "Nicht entfernt",
        description: fehler instanceof Error ? fehler.message : "Unbekannter Fehler",
        variant: "destructive",
      });
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <>
      <Dialog open={offen} onOpenChange={(o) => !o && versucheSchliessen()}>
        <DialogContent className="sm:max-w-[760px] max-h-[92vh] flex flex-col" {...eingabeErfassen}>
          <DialogHeader>
            <DialogTitle>Vorauszahlung {abrechnungsjahr} feststellen</DialogTitle>
            <DialogDescription>
              {mieterName}: Je Monat die Betriebskosten-Vorauszahlung, die der Mieter schuldete — vorbelegt mit der
              Vorauszahlung laut Vertrag. Weicht die Monatsmiete im Mietkonto ab, kann sich die Vorauszahlung geändert
              haben, die Kaltmiete (meist: später erhöht) oder es gab eine Minderung oder eine als Miete gebuchte
              Sonderforderung. Nur eine tatsächlich geänderte Vorauszahlung hier eintragen.
            </DialogDescription>
          </DialogHeader>

          {erhoeht.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {erhoeht.length} Monat(e) liegen vor einer späteren Kaltmieterhöhung; das Mietkonto passt dort zur
              früheren Kaltmiete + Vorauszahlung laut Vertrag. Sie sperren die Abrechnung nicht.
            </p>
          )}

          <div className="flex-1 overflow-y-auto min-h-0 rounded-lg border">
            {monate.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">Keine Monate im Abrechnungsjahr.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Monat</TableHead>
                    <TableHead className="text-right">Mietkonto</TableHead>
                    <TableHead className="text-right">Kaltmiete heute</TableHead>
                    <TableHead className="text-right">laut Vertrag</TableHead>
                    <TableHead>Vorauszahlung</TableHead>
                    <TableHead>Stand</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {monate.map((m) => {
                    const offenerMonat = m.status === "abweichung" || m.status === "fehlt";
                    const text = eingaben[m.monat] ?? "";
                    const falsch = istUngueltigerEuroBetrag(text) || text.trim() === "";
                    return (
                      <TableRow key={m.monat} className={cn(offenerMonat && "bg-warning/5")}>
                        <TableCell className="font-medium tabular-nums">
                          {monatText(m.monat)}
                          {!m.voll && <span className="ml-1 text-xs text-muted-foreground">(anteilig)</span>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{euro(m.mietkonto)}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">{euro(m.kaltmiete)}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">{euro(m.vertraglich)}</TableCell>
                        <TableCell>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            value={text}
                            onChange={(e) => setEingaben((prev) => ({ ...prev, [m.monat]: e.target.value }))}
                            aria-label={`Vorauszahlung ${monatText(m.monat)}`}
                            aria-invalid={falsch || undefined}
                            title={falsch ? EURO_BETRAG_HINWEIS : undefined}
                            className={cn("h-8 w-28 text-sm", falsch && "border-destructive focus-visible:border-destructive")}
                          />
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-xs",
                              offenerMonat ? "border-warning/50 text-warning" : "text-muted-foreground"
                            )}
                            title={
                              m.status === "kaltmiete_erhoeht" && m.fruehereKaltmiete !== null
                                ? `Mietkonto = frühere Kaltmiete ${euro(m.fruehereKaltmiete)} + Vorauszahlung ${euro(m.vertraglich)}`
                                : undefined
                            }
                          >
                            {STATUS_TEXT[m.status]}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>

          {ungueltig.length > 0 && (
            <p className="flex items-center gap-1.5 text-sm text-destructive" role="alert">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {ungueltig.length} Monat(e) ohne eindeutigen Betrag. {EURO_BETRAG_HINWEIS}
            </p>
          )}

          <DialogFooter className="gap-2 sm:justify-between">
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={wieImVertrag} disabled={speichert || monate.length === 0}>
                {vertraglich !== null
                  ? `Vorauszahlung wie im Vertrag (${euro(vertraglich)}) bestätigen`
                  : "Vorauszahlung wie im Vertrag bestätigen"}
              </Button>
              {hatFestgestellte && (
                <Button type="button" variant="ghost" size="sm" onClick={entfernen} disabled={speichert}>
                  Feststellung entfernen
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={versucheSchliessen} disabled={speichert}>
                Abbrechen
              </Button>
              <Button onClick={speichern} disabled={speichert || ungueltig.length > 0 || monate.length === 0} className="gap-2">
                {speichert ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                Eingaben feststellen
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {rueckfrageDialog}
    </>
  );
}
