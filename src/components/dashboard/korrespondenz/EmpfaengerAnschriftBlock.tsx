import { useState } from "react";
import { AlertTriangle, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { quelleText, type Empfaengeranschrift } from "@/utils/korrespondenzanschrift";
import { KorrespondenzanschriftDialog, type AnschriftMieter } from "./KorrespondenzanschriftDialog";

interface EmpfaengerAnschriftBlockProps {
  anschrift: Empfaengeranschrift;
  vertragId: string | null;
  vertragsende: string | null;
  mietsache: readonly string[];
  /** Ohne Knopf zum Hinterlegen (z. B. in einer Vorschau ohne Schreibrecht) */
  nurLesen?: boolean;
  className?: string;
}

/**
 * An wen ein Schreiben geht und woher die Anschrift kommt (17.12.2026). Fehlt nach dem Auszug die neue Anschrift, steht
 * das hier in Warnfarbe, mit Knopf zum Hinterlegen je Mieter — gespeichert, rechnet die Ansicht mit der neuen Anschrift.
 */
export function EmpfaengerAnschriftBlock({ anschrift, vertragId, vertragsende, mietsache, nurLesen, className }: EmpfaengerAnschriftBlockProps) {
  const [mieter, setMieter] = useState<AnschriftMieter | null>(null);
  const warnung = anschrift.fehlt || anschrift.quelle === "altbestand";
  const zuHinterlegen = anschrift.jeMieter.filter((j) => j.quelle !== "korrespondenz" && !j.mieterId.startsWith("ohne-id-"));

  return (
    <div className={cn("rounded-md border px-3 py-2 text-sm", warnung ? "border-warning/50 bg-warning/5" : "border-border/60", className)}>
      <div className="flex items-start gap-2">
        {warnung ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" /> : <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Anschrift im Schreiben · {quelleText(anschrift)}</p>
          {anschrift.zeilen.length > 0 ? <p>{anschrift.zeilen.join(", ")}</p> : <p className="text-destructive">Keine Anschrift bekannt</p>}
          {anschrift.hinweise.map((h, i) => (
            <p key={i} className={cn("text-xs", warnung ? "text-warning" : "text-muted-foreground")}>{h}</p>
          ))}
          {!nurLesen && zuHinterlegen.length > 0 && (anschrift.ausgezogen || anschrift.quelle === "altbestand") && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {zuHinterlegen.map((j) => (
                <Button key={j.mieterId} variant="outline" size="sm" className="h-7 text-xs" onClick={() => setMieter({ id: j.mieterId, name: j.name })}>
                  Anschrift für {j.name} hinterlegen
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>
      {mieter && (
        <KorrespondenzanschriftDialog
          open={!!mieter}
          onOpenChange={(o) => !o && setMieter(null)}
          mieter={mieter}
          vertragId={vertragId}
          vertragsende={vertragsende}
          mietsache={mietsache}
          neuBeimOeffnen
        />
      )}
    </div>
  );
}
