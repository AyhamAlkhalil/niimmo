import { useMemo } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { anschriftZeilen, laenderAuswahl, plzBeispiel, regionNoetig, type Postanschrift } from "@/utils/korrespondenzanschrift";

export interface AnschriftWerte {
  land: string;
  zusatz: string;
  strasse: string;
  plz: string;
  ort: string;
  region: string;
}

export const LEERE_ANSCHRIFT: AnschriftWerte = { land: "DE", zusatz: "", strasse: "", plz: "", ort: "", region: "" };

export function alsPostanschrift(w: AnschriftWerte): Postanschrift {
  return { land: w.land, zusatz: w.zusatz, strasse: w.strasse, plz: w.plz, ort: w.ort, region: w.region };
}

export function ausPostanschrift(a: Partial<Postanschrift> | null | undefined): AnschriftWerte {
  return {
    land: a?.land || "DE",
    zusatz: a?.zusatz ?? "",
    strasse: a?.strasse ?? "",
    plz: a?.plz ?? "",
    ort: a?.ort ?? "",
    region: a?.region ?? "",
  };
}

/** Ist irgendetwas eingetragen? (Das Land allein zählt nicht.) */
export function anschriftBegonnen(w: AnschriftWerte): boolean {
  return [w.zusatz, w.strasse, w.plz, w.ort, w.region].some((x) => x.trim());
}

interface AnschriftFormularProps {
  wert: AnschriftWerte;
  onChange: (wert: AnschriftWerte) => void;
  /** Eindeutiger Präfix für die Feld-IDs */
  id: string;
  disabled?: boolean;
  /** Größere Felder (Übergabe auf Handy und iPad: unter 16 px zoomt iOS) */
  gross?: boolean;
}

/**
 * Postanschrift im In- und Ausland (17.12.2026). Die Reihenfolge der Felder folgt dem Land: PLZ vor dem Ort in
 * Deutschland und fast ganz Europa, Bundesstaat und ZIP nach dem Ort in USA, Kanada, Australien. Unten steht die
 * Anschrift, wie sie auf den Umschlag kommt.
 */
export function AnschriftFormular({ wert, onChange, id, disabled, gross }: AnschriftFormularProps) {
  const laender = useMemo(() => laenderAuswahl(), []);
  const setze = (feld: keyof AnschriftWerte, w: string) => onChange({ ...wert, [feld]: w });
  // md:text-base: Das Grundfeld (ui/input) schaltet ab 768 px auf 14 px — auf dem iPad zoomte Safari dann beim Antippen
  const feldKlasse = gross ? "h-11 text-base md:text-base" : "h-9 text-sm";
  const ausland = wert.land !== "DE";
  const amerikanisch = ["US", "CA", "AU"].includes(wert.land);
  const beispiel = plzBeispiel(wert.land);
  const vorschau = anschriftBegonnen(wert) ? anschriftZeilen(alsPostanschrift(wert)) : [];

  const plzFeld = (
    <div className={amerikanisch ? "w-28 shrink-0" : "w-32 shrink-0"}>
      <Label htmlFor={`${id}-plz`} className="text-xs">{amerikanisch ? "ZIP / Postleitzahl" : "PLZ"}</Label>
      <Input
        id={`${id}-plz`}
        value={wert.plz}
        onChange={(e) => setze("plz", e.target.value)}
        placeholder={beispiel ?? ""}
        autoComplete="postal-code"
        maxLength={12}
        disabled={disabled}
        className={cn("mt-1", feldKlasse)}
      />
    </div>
  );
  const ortFeld = (
    <div className="min-w-0 flex-1">
      <Label htmlFor={`${id}-ort`} className="text-xs">Ort</Label>
      <Input
        id={`${id}-ort`}
        value={wert.ort}
        onChange={(e) => setze("ort", e.target.value)}
        autoComplete="address-level2"
        maxLength={120}
        disabled={disabled}
        className={cn("mt-1", feldKlasse)}
      />
    </div>
  );

  return (
    <div className="space-y-3">
      <div>
        <Label htmlFor={`${id}-land`} className="text-xs">Land</Label>
        <Select value={wert.land} onValueChange={(v) => setze("land", v)} disabled={disabled}>
          <SelectTrigger id={`${id}-land`} className={cn("mt-1", feldKlasse)}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {laender.map((l) => (
              <SelectItem key={l.code} value={l.code}>{l.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label htmlFor={`${id}-zusatz`} className="text-xs">Zusatz <span className="text-muted-foreground">(optional: c/o, Wohnung, Postfach)</span></Label>
        <Input
          id={`${id}-zusatz`}
          value={wert.zusatz}
          onChange={(e) => setze("zusatz", e.target.value)}
          maxLength={120}
          disabled={disabled}
          className={cn("mt-1", feldKlasse)}
        />
      </div>
      <div>
        <Label htmlFor={`${id}-strasse`} className="text-xs">Straße und Hausnummer</Label>
        <Input
          id={`${id}-strasse`}
          value={wert.strasse}
          onChange={(e) => setze("strasse", e.target.value)}
          placeholder={ausland ? "in der Schreibweise des Landes" : "Musterweg 12"}
          autoComplete="street-address"
          maxLength={120}
          disabled={disabled}
          className={cn("mt-1", feldKlasse)}
        />
      </div>
      <div className="flex gap-2">
        {amerikanisch ? <>{ortFeld}{plzFeld}</> : <>{plzFeld}{ortFeld}</>}
      </div>
      {ausland && (
        <div>
          <Label htmlFor={`${id}-region`} className="text-xs">
            {regionNoetig(wert.land) ? "Bundesstaat / Provinz" : "Region / County"}{" "}
            {!regionNoetig(wert.land) && <span className="text-muted-foreground">(optional)</span>}
          </Label>
          <Input
            id={`${id}-region`}
            value={wert.region}
            onChange={(e) => setze("region", e.target.value)}
            placeholder={wert.land === "US" ? "z. B. NY" : ""}
            autoComplete="address-level1"
            maxLength={60}
            disabled={disabled}
            className={cn("mt-1", feldKlasse)}
          />
        </div>
      )}
      {vorschau.length > 0 && (
        <div className="rounded-md border border-border/60 bg-muted/30 px-3 py-2">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">So steht es im Schreiben</p>
          {vorschau.map((z, i) => (
            <p key={i} className="text-sm">{z}</p>
          ))}
        </div>
      )}
    </div>
  );
}
