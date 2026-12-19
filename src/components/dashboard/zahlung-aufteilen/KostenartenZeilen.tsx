import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { BETRKV_KATEGORIEN, NICHT_UMLAGEFAEHIGE_KATEGORIEN, findeKategorieNachName } from "../../../../supabase/functions/_shared/nebenkostenKategorien";
import { formatEuro } from "@/utils/zahlungenAnsicht";
import { type Kostenanteil, type Teil, kostenRest, kostenartFuerObjekt, neueKostenposition } from "@/utils/zahlungAufteilen";

/**
 * Kostenarten eines Teils (Betriebskostenabrechnung, Schritt 1): je Zeile Kostenart, Betrag ohne Vorzeichen und
 * Leistungszeitraum. Die Auswahl nennt die Arten des Objekts und die BetrKV-Kostenarten; fehlt eine am Objekt, legt
 * das Speichern sie mit dem Schlüssel der Kundenvorgabe an (kostenartFuerObjekt).
 */

export interface ArtDesObjekts {
  id: string;
  name: string;
  immobilie_id: string;
}

interface KostenartenZeilenProps {
  teil: Teil;
  nummer: number;
  buchungsdatum: string | null;
  arten: readonly ArtDesObjekts[];
  /** Arten des Objekts geladen — vorher keine Auswahl, sonst entstünde eine doppelte Art */
  artenBereit?: boolean;
  onAenderung: (kostenpositionen: Kostenanteil[]) => void;
}

function wertDerZeile(k: Kostenanteil, arten: readonly ArtDesObjekts[]): string {
  if (k.nebenkostenart_id) {
    const art = arten.find((a) => a.id === k.nebenkostenart_id);
    const kategorie = art ? findeKategorieNachName(art.name) : undefined;
    return kategorie ? `kat:${kategorie.id}` : `art:${k.nebenkostenart_id}`;
  }
  const kategorie = k.neue_kostenart ? findeKategorieNachName(k.neue_kostenart.name) : undefined;
  return kategorie ? `kat:${kategorie.id}` : "";
}

export function KostenartenZeilen({ teil, nummer, buchungsdatum, arten, artenBereit = true, onAenderung }: KostenartenZeilenProps) {
  const artenDesObjekts = arten.filter((a) => a.immobilie_id === teil.immobilie_id);
  // Eigene Arten des Objekts, die keiner BetrKV-Kostenart entsprechen (z. B. „Hausstrom Keller“)
  const eigene = artenDesObjekts.filter((a) => !findeKategorieNachName(a.name));
  const rest = kostenRest(teil);

  const aendere = (id: string, teilAenderung: Partial<Kostenanteil>) =>
    onAenderung(teil.kostenpositionen.map((k) => (k.id === id ? { ...k, ...teilAenderung } : k)));

  const waehleArt = (id: string, wert: string) => {
    if (wert.startsWith("art:")) {
      aendere(id, { nebenkostenart_id: wert.slice(4), neue_kostenart: null });
      return;
    }
    const aufgeloest = kostenartFuerObjekt(wert.slice(4), artenDesObjekts);
    if (aufgeloest) aendere(id, { nebenkostenart_id: aufgeloest.nebenkostenart_id, neue_kostenart: aufgeloest.neue_kostenart });
  };

  return (
    <div className="space-y-2 rounded-md border border-dashed bg-muted/30 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">Kostenarten für die Betriebskostenabrechnung</p>
        <p className={cn("text-xs tabular-nums", rest < 0 ? "text-destructive" : "text-muted-foreground")}>
          {rest === 0 ? "vollständig verteilt" : rest > 0 ? `${formatEuro(rest)} noch ohne Kostenart` : `${formatEuro(-rest)} zu viel`}
        </p>
      </div>
      {teil.kostenpositionen.map((k, j) => (
        <div key={k.id} className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1.6fr)_7rem_9.5rem_9.5rem_2rem] sm:items-center">
          <Select value={wertDerZeile(k, artenDesObjekts)} onValueChange={(w) => waehleArt(k.id, w)} disabled={!artenBereit}>
            <SelectTrigger className="col-span-2 h-8 text-sm sm:col-span-1" aria-label={`Kostenart ${j + 1} von Teil ${nummer}`}>
              <SelectValue placeholder={artenBereit ? "Kostenart wählen" : "Kostenarten werden geladen …"} />
            </SelectTrigger>
            <SelectContent>
              {eigene.length > 0 && (
                <SelectGroup>
                  <SelectLabel>Eigene Arten des Objekts</SelectLabel>
                  {eigene.map((a) => (
                    <SelectItem key={a.id} value={`art:${a.id}`}>{a.name}</SelectItem>
                  ))}
                </SelectGroup>
              )}
              <SelectGroup>
                <SelectLabel>Umlagefähig (BetrKV)</SelectLabel>
                {BETRKV_KATEGORIEN.map((kat) => (
                  <SelectItem key={kat.id} value={`kat:${kat.id}`}>{kat.name}</SelectItem>
                ))}
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>Nicht umlagefähig</SelectLabel>
                {NICHT_UMLAGEFAEHIGE_KATEGORIEN.map((kat) => (
                  <SelectItem key={kat.id} value={`kat:${kat.id}`}>{kat.name}</SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <DecimalInput
            value={k.betrag}
            onValueChange={(w) => aendere(k.id, { betrag: w ?? 0 })}
            className="col-span-2 h-8 text-right tabular-nums sm:col-span-1"
            aria-label={`Betrag Kostenart ${j + 1} von Teil ${nummer}`}
          />
          <Input
            type="date"
            value={k.zeitraum_von}
            onChange={(e) => aendere(k.id, { zeitraum_von: e.target.value })}
            className="h-8 px-2 sm:px-3"
            aria-label={`Leistungszeitraum von, Kostenart ${j + 1}`}
          />
          <Input
            type="date"
            value={k.zeitraum_bis}
            onChange={(e) => aendere(k.id, { zeitraum_bis: e.target.value })}
            className="h-8 px-2 sm:px-3"
            aria-label={`Leistungszeitraum bis, Kostenart ${j + 1}`}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="col-span-2 h-8 w-8 justify-self-end text-muted-foreground hover:text-destructive sm:col-span-1"
            aria-label={`Kostenart ${j + 1} entfernen`}
            onClick={() => onAenderung(teil.kostenpositionen.filter((x) => x.id !== k.id))}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 px-2 text-xs"
        disabled={teil.kostenpositionen.length >= 20}
        onClick={() => onAenderung([...teil.kostenpositionen, neueKostenposition(teil, buchungsdatum)])}
      >
        <Plus className="mr-1 h-3.5 w-3.5" />
        Kostenart
      </Button>
    </div>
  );
}
