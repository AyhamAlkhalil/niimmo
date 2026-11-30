import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, Home, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Globale Fehlergrenze um die ganze Anwendung (Abnahmeprüfung 30.11.2026, Abschnitt 6: „Keine globale Fehlergrenze —
 * ein Renderfehler gibt eine weiße Seite“). Sie sitzt in main.tsx außerhalb aller Provider, fängt also auch deren
 * Fehler ab — die Ersatzanzeige braucht deshalb weder Router noch Query-Client noch Tooltip.
 *
 * Für Nutzer kein Stacktrace und keine Fehlermeldung: Die kann Namen oder Beträge enthalten und hilft im Büro nicht
 * weiter. Beides geht nur in die Konsole. Die 3D-Ansicht hat ihre eigene Grenze (Fehlergrenze3D) mit Weg zurück.
 */

/**
 * Ein Teilpaket ließ sich nicht laden — fast immer, weil nach einer neuen Veröffentlichung die alten Dateinamen
 * nicht mehr existieren (Vite: „Failed to fetch dynamically imported module“, Safari: „Importing a module script
 * failed“). Neu laden hilft dann sicher.
 */
export function istLadefehlerNachVeroeffentlichung(fehler: unknown): boolean {
  const e = fehler as { name?: unknown; message?: unknown } | null;
  const text = `${typeof e?.name === "string" ? e.name : ""} ${typeof e?.message === "string" ? e.message : ""}`;
  return /ChunkLoadError|dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk \d+ failed/i.test(text);
}

export function FehlerAnzeige({ neueVersion }: { neueVersion: boolean }) {
  return (
    <div role="alert" className="flex min-h-[100dvh] items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-md border bg-card p-6 text-center">
        <AlertTriangle className="mx-auto h-10 w-10 text-warning" aria-hidden="true" />
        <h1 className="mt-3 text-lg font-semibold text-foreground">
          {neueVersion ? "Eine neue Version ist verfügbar" : "Hier ist etwas schiefgelaufen"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {neueVersion
            ? "Ein Teil der Anwendung ließ sich nicht laden, vermutlich weil gerade eine neue Version veröffentlicht wurde. Bitte die Seite neu laden."
            : "Die Ansicht konnte nicht angezeigt werden. Bitte die Seite neu laden. Was schon gespeichert war, bleibt erhalten; nicht gespeicherte Eingaben in einem offenen Fenster können verloren sein."}
        </p>
        {!neueVersion && (
          <p className="mt-2 text-sm text-muted-foreground">
            Tritt der Fehler wieder auf, bitte der Entwicklung kurz melden, was zuletzt geöffnet oder angeklickt wurde.
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button onClick={() => window.location.reload()}>
            <RotateCcw className="mr-1.5 h-4 w-4" />
            Neu laden
          </Button>
          <Button variant="outline" onClick={() => window.location.assign("/")}>
            <Home className="mr-1.5 h-4 w-4" />
            Zur Startseite
          </Button>
        </div>
      </div>
    </div>
  );
}

interface Props {
  children: ReactNode;
}

interface Zustand {
  fehler: boolean;
  neueVersion: boolean;
}

export class Fehlergrenze extends Component<Props, Zustand> {
  state: Zustand = { fehler: false, neueVersion: false };

  static getDerivedStateFromError(fehler: unknown): Zustand {
    return { fehler: true, neueVersion: istLadefehlerNachVeroeffentlichung(fehler) };
  }

  componentDidCatch(fehler: Error, info: ErrorInfo): void {
    // Nur für die Entwicklung in der Konsole — nie in der Oberfläche
    console.error("Anwendung", fehler, info.componentStack);
  }

  render() {
    if (!this.state.fehler) return this.props.children;
    return <FehlerAnzeige neueVersion={this.state.neueVersion} />;
  }
}
