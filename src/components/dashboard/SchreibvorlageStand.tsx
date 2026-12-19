import type { UseQueryResult } from "@tanstack/react-query";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { GeladeneVorlage } from "@/services/schreibvorlagen";

interface SchreibvorlageStandProps {
  abfrage: UseQueryResult<GeladeneVorlage>;
}

/**
 * Nach welcher Schreibvorlage der Dialog druckt (19.12.2026). Ohne ladbare Vorlage entsteht kein Schreiben; der Grund
 * steht hier im Formular, weil die PDF-Vorschau auf dem Handy fehlt.
 */
export function SchreibvorlageStand({ abfrage }: SchreibvorlageStandProps) {
  if (abfrage.isError) {
    return (
      <div className="space-y-2" role="alert">
        <p className="text-xs text-destructive">
          {abfrage.error instanceof Error ? abfrage.error.message : "Die Schreibvorlage ist nicht ladbar."}{" "}
          {abfrage.data
            ? `Es gilt weiter die zuvor geladene Version ${abfrage.data.version}.`
            : "Solange entsteht kein Schreiben."}
        </p>
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => abfrage.refetch()} disabled={abfrage.isFetching}>
          {abfrage.isFetching ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 mr-1" />}
          Erneut laden
        </Button>
      </div>
    );
  }
  if (!abfrage.data) return <p className="text-xs text-muted-foreground">Schreibvorlage wird geladen …</p>;
  return (
    <p className="text-xs text-muted-foreground">
      Text nach Schreibvorlage „{abfrage.data.vorlage.name}“, Version {abfrage.data.version}. Ändern lässt er sich über Claude.
    </p>
  );
}
