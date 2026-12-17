import { useEffect, useRef } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useVertragsEmpfaenger } from "@/hooks/useVertragsEmpfaenger";
import type { VertragsEmpfaenger } from "@/services/korrespondenzanschriftService";
import { kalendertag, quelleText } from "@/utils/korrespondenzanschrift";

/** Zeilen aus dem Anschriftfeld eines Dialogs: getrimmt, leere fallen weg */
export function anschriftAusText(text: string): string[] {
  return text.split(/\r?\n/).map((z) => z.trim()).filter(Boolean);
}

/**
 * Belegt das Anschriftfeld eines Brief-Dialogs einmal je Öffnen mit der Empfängeranschrift des Vertrags vor
 * (17.12.2026; bis dahin der am Komma zerlegte Objekt-Freitext, der PLZ und Straße vertauschte) — nur, solange das
 * Feld leer ist: Wer schon getippt hat (etwa weil das Laden scheiterte), verliert seinen Text nicht. Beim Schließen
 * wird das Feld geleert, damit beim nächsten Öffnen nichts Altes stehen bleibt.
 */
export function useBriefAnschrift(
  vertragId: string | null | undefined,
  offen: boolean,
  wert: string,
  setzen: (text: string) => void,
): UseQueryResult<VertragsEmpfaenger> {
  const abfrage = useVertragsEmpfaenger(vertragId, kalendertag(), offen);
  const gesetzt = useRef(false);
  const setzenRef = useRef(setzen);
  setzenRef.current = setzen;
  const leerRef = useRef(true);
  leerRef.current = !wert.trim();
  const warOffen = useRef(false);
  useEffect(() => {
    if (!offen) {
      // Immer leeren — auch von Hand Getipptes, sonst stünde es beim nächsten Vertrag im Feld (Review 17.12.2026)
      if (warOffen.current) setzenRef.current("");
      warOffen.current = false;
      gesetzt.current = false;
      return;
    }
    warOffen.current = true;
    if (gesetzt.current || !abfrage.isSuccess || abfrage.isFetching) return;
    gesetzt.current = true;
    if (leerRef.current) setzenRef.current(abfrage.data.anschrift.zeilen.join("\n"));
  }, [offen, abfrage.isSuccess, abfrage.isFetching, abfrage.data]);
  return abfrage;
}

interface BriefAnschriftFeldProps {
  wert: string;
  onChange: (text: string) => void;
  abfrage: UseQueryResult<VertragsEmpfaenger>;
  className?: string;
  id?: string;
}

/** Anschrift im Schreiben: eine Zeile je Zeile, darunter Herkunft und Hinweise (z. B. „neue Anschrift fehlt“) */
export function BriefAnschriftFeld({ wert, onChange, abfrage, className, id = "brief-anschrift" }: BriefAnschriftFeldProps) {
  const daten = abfrage.data?.anschrift;
  const warnung = !!daten && (daten.fehlt || daten.quelle === "altbestand");
  return (
    <div className={cn("space-y-1", className)}>
      <Label htmlFor={id} className="text-xs">Anschrift (eine Angabe je Zeile)</Label>
      <Textarea
        id={id}
        value={wert}
        onChange={(e) => onChange(e.target.value)}
        rows={Math.min(6, Math.max(2, wert.split("\n").length))}
        className="mt-1 text-sm"
        placeholder={"Straße Hausnummer\nPLZ Ort"}
      />
      {abfrage.isLoading ? (
        <p className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Anschrift wird ermittelt …</p>
      ) : abfrage.isError ? (
        <p className="text-xs text-destructive" role="alert">
          Die hinterlegte Anschrift konnte nicht geladen werden — bitte prüfen und von Hand eintragen.
        </p>
      ) : daten ? (
        <div className={cn("space-y-0.5 text-xs", warnung ? "text-warning" : "text-muted-foreground")}>
          <p className="flex items-start gap-1">
            {warnung && <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />}
            <span>Vorbelegt: {quelleText(daten)}. Neue Anschriften pflegen Sie beim Mieter in der Vertragsansicht.</span>
          </p>
          {daten.hinweise.map((h, i) => <p key={i}>{h}</p>)}
        </div>
      ) : null}
    </div>
  );
}
