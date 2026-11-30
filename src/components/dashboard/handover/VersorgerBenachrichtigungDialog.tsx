import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Loader2, Zap, Flame, Droplets, Mail, Copy, Check, Send, CheckCircle2, AlertCircle, AlertTriangle, RotateCcw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { format } from "date-fns";
import { de } from "date-fns/locale";
import { COMPANY } from '@/config/company';
import { funktionsFehlertext, mailadressen, versandAuswerten } from '@/utils/uebergabeMail';
import { anhangAusAntwort } from '@/utils/uebergabePdfGroesse';
import { cn } from '@/lib/utils';
import { AnhangHinweis } from './AnhangHinweis';

interface VersorgerInfo {
  typ: 'strom' | 'gas' | 'wasser';
  label: string;
  icon: typeof Zap;
  name: string;
  email: string;
}

interface VersorgerBenachrichtigungDialogProps {
  isOpen: boolean;
  onClose: () => void;
  immobilieId: string;
  mieterName: string;
  uebergabeDatum: Date;
  zaehlerstaende: {
    strom?: string;
    gas?: string;
    wasser?: string;
  };
  adresse: string;
  einheitBezeichnung?: string;
  isEinzug?: boolean;
  contractIds?: string[];
  initialSelected?: Set<string>;
  /** Storage-Pfad des gespeicherten Protokolls — der Dialog öffnet erst nach dem Speichern */
  pdfPfad: string;
  /** Größe des Protokolls in Byte, wenn bekannt — für den Hinweis vor dem Versand (Abnahmeprüfung 30.11.2026) */
  pdfBytes?: number | null;
  /** Meldet die Versorger (typ), die tatsächlich benachrichtigt wurden */
  onVersendet?: (typen: string[]) => void;
  /**
   * Je Versorger (typ) die Adressen, die die Benachrichtigung laut Mail-Protokoll schon
   * haben (nachträglicher Versand, 28.10.2026) — ein neuer Versuch geht nur an die übrigen.
   */
  bereitsZugestellt?: Record<string, string[]>;
}

const VERSORGER_BEZEICHNUNG: Record<string, string> = { strom: "Strom", gas: "Gas", wasser: "Wasser" };

type Ladezustand = "offen" | "laedt" | "fertig" | "fehler";

export const VersorgerBenachrichtigungDialog = ({
  isOpen,
  onClose,
  immobilieId,
  mieterName,
  uebergabeDatum,
  zaehlerstaende,
  adresse,
  einheitBezeichnung,
  isEinzug = false,
  contractIds = [],
  initialSelected,
  pdfPfad,
  pdfBytes = null,
  onVersendet,
  bereitsZugestellt,
}: VersorgerBenachrichtigungDialogProps) => {
  const [versorger, setVersorger] = useState<VersorgerInfo[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [emailTexte, setEmailTexte] = useState<{ [typ: string]: string }>({});
  const [emailSubjects, setEmailSubjects] = useState<{ [typ: string]: string }>({});
  const [copiedTyp, setCopiedTyp] = useState<string | null>(null);
  // Geladen wird beim ersten Öffnen und nur dann. Der Dialog bleibt nach dem
  // Schließen eingehängt (UebergabeDialog); bis zum 19.10.2026 baute jedes
  // Öffnen die Texte neu und verwarf Bearbeitungen und die Versandanzeige.
  const [ladezustand, setLadezustand] = useState<Ladezustand>("offen");
  const [isSending, setIsSending] = useState(false);
  // ohneAnhang/anhangHinweis: Rückmeldung von send-uebergabe-email zur Größe des Protokolls (seit 30.11.2026)
  const [sentResult, setSentResult] = useState<{ sent: string[]; failed: string[]; ohneAnhang: boolean; anhangHinweis: string | null } | null>(null);
  // Versorger, die in diesem Dialog schon benachrichtigt wurden (Bezeichnung)
  const [bereitsBenachrichtigt, setBereitsBenachrichtigt] = useState<string[]>(() =>
    Object.entries(bereitsZugestellt ?? {})
      .filter(([, adressen]) => adressen.length > 0)
      .map(([typ]) => VERSORGER_BEZEICHNUNG[typ] ?? typ)
  );
  // Je Versorger die Adressen, die die Mail schon haben — ein zweiter Versuch geht nur an die übrigen
  const [zugestellt, setZugestellt] = useState<Record<string, string[]>>(() => ({ ...(bereitsZugestellt ?? {}) }));

  const datumFormatiert = format(uebergabeDatum, "dd.MM.yyyy", { locale: de });
  const aktion = isEinzug ? "Einzug" : "Auszug";

  useEffect(() => {
    if (!isOpen || !immobilieId || ladezustand !== "offen") return;

    const fetchVersorger = async () => {
      setLadezustand("laedt");
      // Ein Ladefehler ist kein „keine Versorger hinterlegt“ — bis zum
      // 19.10.2026 sah er genau so aus, oder der Kreisel lief endlos
      const { data, error } = await supabase
        .from('immobilien')
        .select('versorger_strom_name, versorger_strom_email, versorger_gas_name, versorger_gas_email, versorger_wasser_name, versorger_wasser_email')
        .eq('id', immobilieId)
        .maybeSingle();

      if (error) {
        setLadezustand("fehler");
        return;
      }
      if (!data) {
        setLadezustand("fertig");
        return;
      }

      const liste: VersorgerInfo[] = [];
      if (data.versorger_strom_name || data.versorger_strom_email) {
        liste.push({ typ: 'strom', label: 'Strom', icon: Zap, name: data.versorger_strom_name || '', email: data.versorger_strom_email || '' });
      }
      if (data.versorger_gas_name || data.versorger_gas_email) {
        liste.push({ typ: 'gas', label: 'Gas', icon: Flame, name: data.versorger_gas_name || '', email: data.versorger_gas_email || '' });
      }
      if (data.versorger_wasser_name || data.versorger_wasser_email) {
        liste.push({ typ: 'wasser', label: 'Wasser', icon: Droplets, name: data.versorger_wasser_name || '', email: data.versorger_wasser_email || '' });
      }

      setVersorger(liste);

      if (initialSelected && initialSelected.size > 0) {
        setSelected(new Set(initialSelected));
      }

      const texte: { [typ: string]: string } = {};
      const subjects: { [typ: string]: string } = {};
      for (const v of liste) {
        const zaehlerstand = zaehlerstaende[v.typ] || 'nicht erfasst';
        subjects[v.typ] = `${aktion}smeldung - ${adresse}${mieterName ? `, ${mieterName}` : ''}`;
        texte[v.typ] = `Sehr geehrte Damen und Herren,

hiermit teilen wir Ihnen mit, dass am ${datumFormatiert} ein ${aktion} in folgender Wohnung stattgefunden hat:

Adresse: ${adresse}${einheitBezeichnung ? `, ${einheitBezeichnung}` : ''}
Mieter: ${mieterName}
Datum: ${datumFormatiert}
Zählerstand ${v.label}: ${zaehlerstand}

Bitte nehmen Sie die ${isEinzug ? 'Anmeldung' : 'Abmeldung'} entsprechend vor.

Mit freundlichen Grüßen
${COMPANY.name}
${COMPANY.ansprechpartner.unterschrift}
${COMPANY.strasse}, ${COMPANY.plzOrt}
Tel. ${COMPANY.ansprechpartner.telefon}`;
      }
      setEmailTexte(texte);
      setEmailSubjects(subjects);
      setLadezustand("fertig");
    };

    fetchVersorger().catch(() => setLadezustand("fehler"));
  }, [isOpen, immobilieId, ladezustand, mieterName, datumFormatiert, aktion, adresse, einheitBezeichnung, zaehlerstaende, isEinzug, initialSelected]);

  const toggleSelected = (typ: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(typ)) next.delete(typ); else next.add(typ);
      return next;
    });
  };

  const copyToClipboard = async (typ: string) => {
    const v = versorger.find(x => x.typ === typ);
    if (!v) return;
    const text = `An: ${v.email}\nBetreff: ${emailSubjects[typ] || ''}\n\n${emailTexte[typ] || ''}`;
    await navigator.clipboard.writeText(text);
    // Der Knopf zeigt „Kopiert“ — eine Einblendung lag unten rechts über „Senden“
    setCopiedTyp(typ);
    setTimeout(() => setCopiedTyp(null), 2000);
  };

  const handleSend = async () => {
    const selectedVersorger = versorger.filter(v => selected.has(v.typ) && mailadressen(v.email));
    // Der Senden-Knopf ist ohne Auswahl gesperrt
    if (selectedVersorger.length === 0) return;

    setIsSending(true);
    const sent: string[] = [];
    const sentTypen: string[] = [];
    const failed: string[] = [];
    let ohneAnhang = false;
    let anhangHinweis: string | null = null;

    try {
      for (const v of selectedVersorger) {
        // Ein Feld kann mehrere Adressen tragen („a@x.de, b@y.de“); wer sie schon hat, bekommt sie nicht noch einmal
        // Haben alle sie schon, ist „Weitere Benachrichtigung senden“ ein ausdrücklicher zweiter Versand
        const schon = (zugestellt[v.typ] ?? []).map((a) => a.toLowerCase());
        const alle = mailadressen(v.email) ?? [];
        const offen = alle.filter((a) => !schon.includes(a.toLowerCase()));
        const adressen = offen.length > 0 ? offen : alle;
        try {
          const response = await supabase.functions.invoke("send-uebergabe-email", {
            body: {
              recipients: adressen.map((email) => ({ mieterId: v.typ, email, name: v.name || v.label })),
              subject: emailSubjects[v.typ] || `${aktion}smeldung`,
              body: emailTexte[v.typ] || '',
              contractIds,
              uebergabeDatum: format(uebergabeDatum, "yyyy-MM-dd"),
              pdfPath: pdfPfad,
            },
          });
          // Den Grund zeigen: Bis zum 23.10.2026 hieß es nur „konnte nicht versendet werden“
          if (response.error) throw new Error(await funktionsFehlertext(response.error, "Versand fehlgeschlagen"));
          const { gesendet, fehlgeschlagen, gruende } = versandAuswerten(response.data, adressen);
          // Ab 20 MB ohne Protokoll, mit Hinweis in der Mail. Der Versorger gilt trotzdem als benachrichtigt: Er braucht
          // die Zählerstände, und die stehen im Text (Abnahmeprüfung 30.11.2026)
          const anhang = anhangAusAntwort(response.data);
          if (anhang.weggelassen) ohneAnhang = true;
          if (anhang.hinweis) anhangHinweis = anhang.hinweis;
          if (gesendet.length > 0) setZugestellt((vorher) => ({ ...vorher, [v.typ]: [...(vorher[v.typ] ?? []), ...gesendet] }));
          // Teilversand ist kein Erfolg: Der Versorger bleibt offen, bis jede Adresse die Mail hat
          if (fehlgeschlagen.length > 0 || gesendet.length === 0) {
            const nicht = (fehlgeschlagen.length > 0 ? fehlgeschlagen : adressen).map((a) => (gruende[a] ? `${a} (${gruende[a]})` : a));
            throw new Error(`nicht zugestellt an ${nicht.join(", ")}${gesendet.length > 0 ? `; an ${gesendet.join(", ")} zugestellt` : ""}`);
          }
          sent.push(v.label);
          sentTypen.push(v.typ);
        } catch (e) {
          failed.push(`${v.label}: ${e instanceof Error ? e.message : "Versand fehlgeschlagen"}`);
        }
      }

      setSentResult({ sent, failed, ohneAnhang, anhangHinweis });
      if (sentTypen.length > 0) {
        setBereitsBenachrichtigt((vorher) => [...new Set([...vorher, ...selectedVersorger.filter((v) => sentTypen.includes(v.typ)).map((v) => v.label)])]);
        // Erfolgreich benachrichtigte abwählen: „Zurück und erneut senden“ schickte
        // sonst auch ihnen ein zweites Mal (bis 23.10.2026)
        setSelected((vorher) => new Set([...vorher].filter((typ) => !sentTypen.includes(typ))));
        onVersendet?.(sentTypen);
      }
    } finally {
      setIsSending(false);
    }
  };

  const selectedWithEmail = versorger.filter(v => selected.has(v.typ) && mailadressen(v.email));

  return (
    // Während des Versands nicht schließbar: Sonst bliebe offen, wer benachrichtigt ist
    <Dialog open={isOpen} onOpenChange={(open) => !open && !isSending && onClose()}>
      <DialogContent className="sm:max-w-[650px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5" />
            Versorger benachrichtigen
          </DialogTitle>
        </DialogHeader>

        {sentResult ? (
          <div className="py-6 space-y-4">
            {sentResult.sent.length > 0 && (
              <div className="flex items-start gap-3 bg-green-50 border border-green-200 rounded-lg p-3">
                <CheckCircle2 className="h-5 w-5 text-green-600 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-green-800">Erfolgreich versendet</p>
                  <p className="text-sm text-green-700">{sentResult.sent.join(", ")}</p>
                </div>
              </div>
            )}
            {sentResult.sent.length > 0 && sentResult.anhangHinweis && (
              <div
                role="status"
                className={cn(
                  "flex items-start gap-3 rounded-lg border p-3 text-sm text-foreground",
                  sentResult.ohneAnhang ? "border-destructive/40 bg-destructive/10" : "border-warning/40 bg-warning/10"
                )}
              >
                <AlertTriangle className={cn("mt-0.5 h-5 w-5 flex-shrink-0", sentResult.ohneAnhang ? "text-destructive" : "text-warning")} />
                <div className="space-y-1">
                  {sentResult.ohneAnhang && <p className="font-medium">Ohne Protokoll versendet — die Zählerstände stehen im Text</p>}
                  <p>{sentResult.anhangHinweis}</p>
                </div>
              </div>
            )}
            {sentResult.failed.length > 0 && (
              <div className="flex items-start gap-3 bg-red-50 border border-red-200 rounded-lg p-3">
                <AlertCircle className="h-5 w-5 text-red-600 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-red-800">Fehlgeschlagen</p>
                  {sentResult.failed.map((f) => (
                    <p key={f} className="text-sm text-red-700 break-words">{f}</p>
                  ))}
                </div>
              </div>
            )}
            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" onClick={() => setSentResult(null)}>
                {sentResult.failed.length > 0 ? "Zurück und erneut senden" : "Weitere benachrichtigen"}
              </Button>
              <Button onClick={onClose}>Schließen</Button>
            </DialogFooter>
          </div>
        ) : ladezustand === "fehler" ? (
          <>
            <div className="flex items-start gap-2 bg-destructive/10 border border-destructive rounded-lg p-3 text-destructive text-sm">
              <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
              Die Versorger-Daten konnten nicht geladen werden.
            </div>
            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" onClick={onClose}>Schließen</Button>
              <Button onClick={() => setLadezustand("offen")}>
                <RotateCcw className="mr-2 h-4 w-4" />
                Erneut laden
              </Button>
            </DialogFooter>
          </>
        ) : ladezustand !== "fertig" ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        ) : versorger.length === 0 ? (
          <>
            <p className="text-sm text-muted-foreground py-4">
              Keine Versorger-Daten für diese Immobilie hinterlegt.
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Schließen</Button>
            </DialogFooter>
          </>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Wählen Sie die Versorger aus, die über den {aktion} informiert werden sollen.
            </p>

            {bereitsBenachrichtigt.length > 0 && (
              <div className="flex items-center gap-2 bg-green-50 border border-green-200 rounded-lg p-3 text-sm text-green-800">
                <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
                Bereits benachrichtigt: {bereitsBenachrichtigt.join(", ")}
              </div>
            )}

            <AnhangHinweis bytes={pdfBytes} />

            {versorger.map((v) => {
              const Icon = v.icon;
              const isSelected = selected.has(v.typ);
              return (
                <div key={v.typ} className="border rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <Checkbox
                        id={`versorger-confirm-${v.typ}`}
                        checked={isSelected}
                        onCheckedChange={() => toggleSelected(v.typ)}
                      />
                      <Label htmlFor={`versorger-confirm-${v.typ}`} className="flex items-center gap-2 cursor-pointer">
                        <Icon className="h-4 w-4" />
                        <span className="font-medium">{v.label}</span>
                        {v.name && <span className="text-muted-foreground text-xs">({v.name})</span>}
                      </Label>
                    </div>
                    {v.email && <span className="text-xs text-muted-foreground">{v.email}</span>}
                  </div>

                  {isSelected && (
                    <>
                      {!v.email ? (
                        <p className="text-xs text-amber-600 bg-amber-50 rounded p-2">
                          Keine E-Mail-Adresse hinterlegt – Versand nicht möglich.
                        </p>
                      ) : !mailadressen(v.email) && (
                        <p className="text-xs text-amber-600 bg-amber-50 rounded p-2">
                          Die hinterlegte Adresse ist ungültig – Versand nicht möglich. Bitte beim Objekt korrigieren.
                        </p>
                      )}
                      <div>
                        <Label className="text-xs text-muted-foreground">Betreff</Label>
                        <Input
                          value={emailSubjects[v.typ] || ''}
                          onChange={(e) => setEmailSubjects(prev => ({ ...prev, [v.typ]: e.target.value }))}
                          className="mt-1 h-9 text-sm"
                        />
                      </div>
                      <div>
                        <Label className="text-xs text-muted-foreground">Nachricht (editierbar)</Label>
                        <Textarea
                          value={emailTexte[v.typ] || ''}
                          onChange={(e) => setEmailTexte(prev => ({ ...prev, [v.typ]: e.target.value }))}
                          className="mt-1 text-sm min-h-[150px] resize-none"
                        />
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => copyToClipboard(v.typ)}
                        className="gap-1.5 text-xs h-7"
                      >
                        {copiedTyp === v.typ ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedTyp === v.typ ? 'Kopiert' : 'In Zwischenablage kopieren'}
                      </Button>
                    </>
                  )}
                </div>
              );
            })}

            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={onClose} disabled={isSending}>
                Abbrechen
              </Button>
              <Button
                onClick={handleSend}
                disabled={isSending || selectedWithEmail.length === 0}
              >
                {isSending ? (
                  <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Wird gesendet...</>
                ) : (
                  <><Send className="mr-2 h-4 w-4" />
                    {selectedWithEmail.length > 0
                      ? `${selectedWithEmail.length} E-Mail${selectedWithEmail.length > 1 ? 's' : ''} senden`
                      : 'Senden'}
                  </>
                )}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
