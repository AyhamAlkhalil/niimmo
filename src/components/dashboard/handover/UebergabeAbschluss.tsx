import { format } from "date-fns";
import { AlertTriangle, CheckCircle2, Download, Mail, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface UebergabeAbschlussProps {
  isEinzug: boolean;
  /**
   * Gerade gespeichert: zeigt den Kopf „Protokoll gespeichert“ mit Download. Beim
   * nachträglichen Versand (seit 28.10.2026) fehlt er — dort wählt die Hülle das Protokoll.
   */
  gespeichertAm?: Date;
  onDownload?: () => void;
  /** Mieter mit Datensatz — ohne gibt es keinen Mailversand */
  mieterVorhanden: boolean;
  mailVersendetAn: string[];
  /** Zeitpunkt der letzten Mieter-Mail, wenn er nicht von heute sein muss (nachträglicher Versand) */
  mailVersendetAm?: Date | null;
  /** Ein Mieter selbst hat die Mail; sonst kam höchstens eine CC-Kopie an */
  mieterBeliefert: boolean;
  /**
   * Adressen, die eine Mail OHNE das Protokoll bekamen — es war zu groß für den Anhang (ab 20 MB, seit 30.11.2026).
   * Der Mieter ist dann angeschrieben, aber nicht beliefert: Das Protokoll muss gesondert zu ihm.
   */
  ohneProtokollAn?: string[];
  ohneProtokollAm?: Date | null;
  onMail: () => void;
  /**
   * Die Versorger-An- oder -Abmeldung (VersorgerAbmeldung) — seit 17.12.2026 direkt hier statt hinter einem
   * Knopf in einem zweiten Dialog. Davor standen hier nur leere Kreise als Status, die wie Auswahlfelder
   * aussahen (utils/versorgerAbmeldung.ts).
   */
  versorgerBereich?: React.ReactNode;
  /** Mieterdaten ließen sich nicht laden — kein „nicht hinterlegt“ behaupten */
  ladefehler: { mieter: boolean };
  onNeuLaden: () => void;
  /**
   * Versandknöpfe sperren, solange der angezeigte Versandstand nicht gesichert ist
   * (nachträglicher Versand, Aktualisieren gescheitert — 28.10.2026): Sonst ginge eine
   * zweite Mail an Empfänger, die sie längst haben.
   */
  aktionenGesperrt?: boolean;
}

const Ladefehler = ({ was, onNeuLaden }: { was: string; onNeuLaden: () => void }) => (
  <div className="space-y-2">
    <p className="flex items-start gap-1.5 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      Die {was} konnten nicht geladen werden.
    </p>
    <Button variant="outline" size="sm" onClick={onNeuLaden} className="h-9">
      <RotateCcw className="h-4 w-4" />
      Erneut laden
    </Button>
  </div>
);

/**
 * Nach dem Speichern: was noch zu tun ist, mit Stand je Empfänger. Bis zum
 * 20.10.2026 standen hier nur Knöpfe — ob die Mail an den Mieter oder an die
 * Stadtwerke schon raus war, ließ sich nicht ablesen.
 */
export const UebergabeAbschluss = ({
  isEinzug,
  gespeichertAm,
  onDownload,
  mieterVorhanden,
  mailVersendetAn,
  mailVersendetAm,
  mieterBeliefert,
  ohneProtokollAn = [],
  ohneProtokollAm = null,
  onMail,
  versorgerBereich,
  ladefehler,
  onNeuLaden,
  aktionenGesperrt = false,
}: UebergabeAbschlussProps) => {
  const versendetAm = mailVersendetAm ? ` am ${format(mailVersendetAm, "dd.MM.yyyy, HH:mm")} Uhr` : "";
  const ohneProtokollZeit = ohneProtokollAm ? ` am ${format(ohneProtokollAm, "dd.MM.yyyy, HH:mm")} Uhr` : "";

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {gespeichertAm && (
        <div className="flex flex-col items-center gap-2 py-4 text-center">
          <CheckCircle2 className="h-12 w-12 text-success" />
          <h3 className="text-lg font-semibold">Protokoll gespeichert</h3>
          <p className="text-sm text-muted-foreground">
            {isEinzug ? "Einzug" : "Auszug"} · gespeichert um {format(gespeichertAm, "HH:mm")} Uhr. Das Protokoll liegt mit allen
            Fotos beim Vertrag unter Dokumente.
          </p>
          {onDownload && (
            <Button variant="outline" onClick={onDownload} className="mt-1 h-11">
              <Download className="h-4 w-4" />
              PDF herunterladen
            </Button>
          )}
        </div>
      )}

      <section className="space-y-3 rounded-lg border p-4">
        <div className="flex items-start gap-3">
          <Mail className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium">Mieter informieren</p>
            {/* Bis zum 23.10.2026 stand bei einem Ladefehler „kein Mieter hinterlegt“ */}
            {ladefehler.mieter && mailVersendetAn.length === 0 ? (
              <Ladefehler was="Mieterdaten" onNeuLaden={onNeuLaden} />
            ) : mailVersendetAn.length > 0 && mieterBeliefert ? (
              <p className="flex items-start gap-1.5 break-all text-sm text-success">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                Versendet an {mailVersendetAn.join(", ")}
                {versendetAm}
              </p>
            ) : ohneProtokollAn.length > 0 ? (
              // Review 30.11.2026: Eine Mail ohne Anhang ist kein „der Mieter hat die Mail noch nicht“ — er hat sie,
              // nur ohne Protokoll. Das muss auf anderem Weg zu ihm.
              <p className="flex items-start gap-1.5 break-all text-sm text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                Ohne Protokoll versendet an {ohneProtokollAn.join(", ")}
                {ohneProtokollZeit} — das Protokoll war zu groß für den Mailanhang. Bitte gesondert übergeben, z. B. ausgedruckt.
              </p>
            ) : mailVersendetAn.length > 0 ? (
              // Bis zum 24.10.2026 galt eine angekommene CC-Kopie als „Mieter informiert“
              <p className="flex items-start gap-1.5 break-all text-sm text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                Versendet an {mailVersendetAn.join(", ")}
                {versendetAm} — der Mieter selbst hat die Mail noch nicht.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                {mieterVorhanden ? "Noch nicht versendet." : "Zu diesem Vertrag ist kein Mieter mit Datensatz hinterlegt."}
              </p>
            )}
          </div>
        </div>
        {mieterVorhanden && (
          <Button variant="outline" onClick={onMail} disabled={aktionenGesperrt} className="h-11 w-full">
            <Mail className="h-4 w-4" />
            {mailVersendetAn.length > 0 || ohneProtokollAn.length > 0 ? "E-Mail erneut senden" : "E-Mail senden"}
          </Button>
        )}
      </section>

      {versorgerBereich}
    </div>
  );
};
