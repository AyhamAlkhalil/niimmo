import { useMemo, useState } from "react";
import { Building2, Check, ChevronsUpDown, CircleSlash, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { ImmobilieOption, VertragOption } from "@/utils/zuordnungsvorschlaege";
import type { Ziel } from "@/utils/zahlungAufteilen";

/**
 * Wohin ein Teil gehört: ein Mietvertrag, ein Objekt oder (noch) nichts — in einer durchsuchbaren Liste. Verträge
 * stehen zuerst (aktive vor gekündigten und beendeten), Objekte danach. Eine Zeile wählt Ziel und ID zugleich, die
 * Kategorie folgt in `mitZiel`.
 */

interface ZielAuswahlProps {
  mietvertragId: string | null;
  immobilieId: string | null;
  vertraege: readonly VertragOption[];
  immobilien: readonly ImmobilieOption[];
  laedt?: boolean;
  fehler?: boolean;
  onWahl: (ziel: Ziel, id: string | null) => void;
  /** Für Screenreader: „Zuordnung Teil 2“ */
  label: string;
}

const STATUS_RANG: Record<string, number> = { aktiv: 0, gekuendigt: 1, beendet: 2 };
const STATUS_TEXT: Record<string, string> = { gekuendigt: "gekündigt", beendet: "beendet" };

export function ZielAuswahl({ mietvertragId, immobilieId, vertraege, immobilien, laedt, fehler, onWahl, label }: ZielAuswahlProps) {
  const [offen, setOffen] = useState(false);

  const vertragsListe = useMemo(
    () =>
      [...vertraege].sort(
        (a, b) => (STATUS_RANG[a.status ?? "aktiv"] ?? 9) - (STATUS_RANG[b.status ?? "aktiv"] ?? 9) || a.mieter.localeCompare(b.mieter, "de")
      ),
    [vertraege]
  );

  const vertrag = mietvertragId ? vertraege.find((v) => v.id === mietvertragId) : undefined;
  const objekt = immobilieId ? immobilien.find((i) => i.id === immobilieId) : undefined;

  const anzeige = mietvertragId ? (
    <span className="flex min-w-0 items-center gap-1.5">
      <User className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
      <span className="truncate">{vertrag ? `${vertrag.mieter} · ${vertrag.objekt}` : laedt ? "Lädt …" : "Vertrag"}</span>
    </span>
  ) : immobilieId ? (
    <span className="flex min-w-0 items-center gap-1.5">
      <Building2 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
      <span className="truncate">{objekt?.name || (laedt ? "Lädt …" : "Objekt")}</span>
    </span>
  ) : (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <CircleSlash className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      Ohne Zuordnung
    </span>
  );

  const waehle = (ziel: Ziel, id: string | null) => {
    onWahl(ziel, id);
    setOffen(false);
  };

  return (
    <Popover open={offen} onOpenChange={setOffen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={offen} aria-label={label} className="h-9 w-full justify-between px-2.5 font-normal">
          {anzeige}
          <ChevronsUpDown className="ml-1 h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(28rem,calc(100vw-2rem))] p-0" align="start">
        <Command
          filter={(wert, suche) => (wert.toLowerCase().includes(suche.trim().toLowerCase()) ? 1 : 0)}
        >
          <CommandInput placeholder="Mieter, Objekt oder Adresse suchen …" />
          <CommandList className="max-h-80">
            {fehler ? (
              <p className="p-3 text-sm text-destructive">Verträge und Objekte konnten nicht geladen werden.</p>
            ) : (
              <CommandEmpty>{laedt ? "Lädt …" : "Nichts gefunden."}</CommandEmpty>
            )}
            <CommandGroup>
              <CommandItem value="ohne zuordnung" onSelect={() => waehle("ohne", null)}>
                <CircleSlash className="mr-2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Ohne Zuordnung
                {!mietvertragId && !immobilieId && <Check className="ml-auto h-4 w-4" aria-hidden="true" />}
              </CommandItem>
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="Mietverträge">
              {vertragsListe.map((v) => (
                <CommandItem key={v.id} value={`vertrag ${v.id} ${v.mieter} ${v.objekt} ${v.adresse ?? ""}`} onSelect={() => waehle("vertrag", v.id)}>
                  <User className="mr-2 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{v.mieter}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {v.objekt}
                      {v.status && STATUS_TEXT[v.status] ? ` · ${STATUS_TEXT[v.status]}` : ""}
                    </span>
                  </span>
                  {mietvertragId === v.id && <Check className="ml-2 h-4 w-4 shrink-0" aria-hidden="true" />}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="Objekte (Nebenkosten, Nichtmiete)">
              {immobilien.map((i) => (
                <CommandItem key={i.id} value={`objekt ${i.id} ${i.name} ${i.adresse}`} onSelect={() => waehle("objekt", i.id)}>
                  <Building2 className="mr-2 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{i.name}</span>
                    {i.adresse && <span className="block truncate text-xs text-muted-foreground">{i.adresse}</span>}
                  </span>
                  {immobilieId === i.id && <Check className={cn("ml-2 h-4 w-4 shrink-0")} aria-hidden="true" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
