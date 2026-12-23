import { useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ZaehlerOrt } from "@/lib/zaehlerAblesung";
import { cn } from "@/lib/utils";
import { ZAEHLERNUMMER_MAX } from "@/utils/uebergabeSpeicherung";
import { ZaehlerDialog } from "./ZaehlerDialog";
import { zaehlerTypName } from "./zaehlerDarstellung";

interface ZaehlerNummerFeldProps {
  ort: ZaehlerOrt;
  typ: string;
  /** Gespeicherte Nummer. Fehlt sie, lässt sie sich hier frei eintragen. */
  nummer: string | null | undefined;
  wert: string;
  onChange: (wert: string) => void;
  /** Nach Berichtigung oder Wechsel: Die Maske verwirft ihren Entwurf, seine Stände gelten nicht mehr */
  onGeaendert: () => void;
  className?: string;
}

/**
 * Zählernummer in den Erfassungsmasken. Eine vorhandene Nummer ist kein freies Textfeld mehr: Ob sie berichtigt oder der
 * Zähler gewechselt wurde, fragt der Dialog — aus dem Text allein lässt es sich nicht erkennen.
 */
export const ZaehlerNummerFeld = ({ ort, typ, nummer, wert, onChange, onGeaendert, className }: ZaehlerNummerFeldProps) => {
  const [offen, setOffen] = useState(false);
  if (!nummer?.trim()) {
    return <Input placeholder="Zähler-Nr." aria-label={`Zählernummer ${zaehlerTypName(typ)}`} maxLength={ZAEHLERNUMMER_MAX} value={wert} onChange={(e) => onChange(e.target.value)} className={className} />;
  }
  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => setOffen(true)}
        title="Nummer berichtigen oder Zähler wechseln"
        aria-label={`Zählernummer ${zaehlerTypName(typ)} ${nummer} ändern oder Zähler wechseln`}
        className={cn("w-full min-w-0 justify-between gap-1 font-normal", className)}
      >
        <span className="truncate tabular-nums">{nummer}</span>
        <Pencil className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
      </Button>
      {offen && <ZaehlerDialog ort={ort} typ={typ} onClose={() => setOffen(false)} onGeaendert={onGeaendert} />}
    </>
  );
};
