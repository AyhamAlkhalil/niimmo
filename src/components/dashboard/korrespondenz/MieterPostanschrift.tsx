import { useState } from "react";
import { AlertTriangle, MapPin } from "lucide-react";
import { useVertragsEmpfaenger } from "@/hooks/useVertragsEmpfaenger";
import { anschriftEinzeilig, kalendertag, kuenftigeAnschrift, tagText } from "@/utils/korrespondenzanschrift";
import { KorrespondenzanschriftDialog, type AnschriftMieter } from "./KorrespondenzanschriftDialog";

interface MieterPostanschriftProps {
  vertragId: string;
  mieter: AnschriftMieter;
  /** In der Gesamtbearbeitung nur anzeigen */
  nurLesen?: boolean;
}

/**
 * Postanschrift eines Mieters in der Vertragsansicht (17.12.2026): wohin Schreiben heute gehen. Nach dem Auszug ohne
 * neue Anschrift steht dort deutlich „Neue Anschrift fehlt“. Ein Klick öffnet die Anschriften des Mieters.
 */
export function MieterPostanschrift({ vertragId, mieter, nurLesen }: MieterPostanschriftProps) {
  const heute = kalendertag();
  const { data, isLoading, isError, refetch } = useVertragsEmpfaenger(vertragId, heute);
  const [offen, setOffen] = useState(false);
  const [neuBeimOeffnen, setNeuBeimOeffnen] = useState(false);

  if (isLoading) return <p className="text-xs text-muted-foreground pl-[18px]">Anschrift lädt …</p>;
  if (isError || !data) {
    return (
      <p className="text-xs text-destructive pl-[18px]" role="alert">
        Anschrift nicht geladen.{" "}
        <button type="button" className="underline" onClick={() => refetch()}>Erneut</button>
      </p>
    );
  }

  const eintrag = data.anschrift.jeMieter.find((j) => j.mieterId === mieter.id);
  const fehlt = data.anschrift.ausgezogen && (!eintrag || eintrag.quelle === "mietsache");
  const kuenftig = kuenftigeAnschrift(data.anschriften, mieter.id, heute);
  const oeffnen = (neu: boolean) => {
    setNeuBeimOeffnen(neu);
    setOffen(true);
  };

  return (
    <>
      <div className="flex items-start gap-1.5">
        {fehlt ? (
          <AlertTriangle className="mt-0.5 h-3 w-3 flex-shrink-0 text-warning" />
        ) : (
          <MapPin className="mt-0.5 h-3 w-3 flex-shrink-0 text-muted-foreground" />
        )}
        <div className="min-w-0 text-xs">
          {fehlt ? (
            <>
              <span className="font-medium text-warning">Neue Anschrift fehlt</span>
              <span className="text-muted-foreground"> — Schreiben gingen an die Mietsache.</span>
              {!nurLesen && (
                <button type="button" className="ml-1 font-medium text-primary underline-offset-2 hover:underline" onClick={() => oeffnen(true)}>
                  Hinterlegen
                </button>
              )}
            </>
          ) : (
            <>
              <span className="text-muted-foreground">
                Post an {eintrag?.quelle === "korrespondenz" ? "" : eintrag?.quelle === "altbestand" ? "(alte Angabe am Vertrag) " : "Mietsache: "}
              </span>
              <span className="break-words">{eintrag?.zeilen.join(", ") || "–"}</span>
              {!nurLesen && (
                <button type="button" className="ml-1 text-primary underline-offset-2 hover:underline" onClick={() => oeffnen(false)}>
                  Ändern
                </button>
              )}
            </>
          )}
          {kuenftig && (
            <p className="text-muted-foreground">Ab {tagText(kuenftig.gueltig_ab)}: {anschriftEinzeilig(kuenftig)}</p>
          )}
        </div>
      </div>
      <KorrespondenzanschriftDialog
        open={offen}
        onOpenChange={setOffen}
        mieter={mieter}
        vertragId={vertragId}
        vertragsende={data.vertragsende}
        mietsache={data.mietsache}
        neuBeimOeffnen={neuBeimOeffnen}
      />
    </>
  );
}
