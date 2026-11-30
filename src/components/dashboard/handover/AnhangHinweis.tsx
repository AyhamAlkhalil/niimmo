import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { mailAnhangHinweis, mailAnhangStufe } from "@/utils/uebergabePdfGroesse";

/**
 * Was mit dem Protokoll als Mailanhang geschieht, aus seiner tatsächlichen Größe (Abnahmeprüfung 30.11.2026).
 * Bis dahin stand in beiden Mail-Dialogen fest „PDF-Protokoll wird als Anhang mitgesendet“ — auch bei 26 MB, die viele
 * Postfächer abweisen. Ab 20 MB hängt send-uebergabe-email das Protokoll nicht mehr an. Unbekannte Größe: wie bisher.
 */
export const AnhangHinweis = ({ bytes }: { bytes: number | null | undefined }) => {
  const stufe = mailAnhangStufe(bytes);
  if (stufe === "ok") {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-success/40 bg-success/10 p-3 text-sm text-foreground">
        <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-success" />
        <span>PDF-Protokoll wird als Anhang mitgesendet</span>
      </div>
    );
  }
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 rounded-lg border p-3 text-sm text-foreground",
        stufe === "ohne_anhang" ? "border-destructive/40 bg-destructive/10" : "border-warning/40 bg-warning/10"
      )}
    >
      <AlertTriangle className={cn("mt-0.5 h-4 w-4 flex-shrink-0", stufe === "ohne_anhang" ? "text-destructive" : "text-warning")} />
      <span>{mailAnhangHinweis(bytes)}</span>
    </div>
  );
};
