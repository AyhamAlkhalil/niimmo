import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

/**
 * Große Dialoge (Mahnung, Kündigung, Erhöhung, Direkterfassung, Vertrags-PDF) schlossen bis zum 30.11.2026 per
 * Escape oder Klick daneben ohne Rückfrage, alle Eingaben waren weg (Abnahmeprüfung 30.11.2026). Wie
 * `versucheSchliessen()` im Entwurfsdialog: Erst wenn etwas eingegeben wurde, fragt der Dialog vor dem Schließen nach.
 *
 * Eingaben erkennt der Baustein an `input`/`change`-Ereignissen im Dialog (`eingabeErfassen` an `DialogContent`
 * hängen). Auswahlfelder ohne natives Element melden sich über `markiereGeaendert()`.
 */
export function useSchliessenMitRueckfrage({
  offen,
  onClose,
  sperre = false,
}: {
  offen: boolean;
  onClose: () => void;
  /** Während des Speicherns/Versands nicht schließen. */
  sperre?: boolean;
}): {
  versucheSchliessen: () => void;
  markiereGeaendert: () => void;
  zuruecksetzen: () => void;
  eingabeErfassen: { onInputCapture: () => void; onChangeCapture: () => void };
  rueckfrageDialog: ReactNode;
} {
  const geaendert = useRef(false);
  const [frage, setFrage] = useState(false);

  // Jedes Öffnen beginnt ohne Änderungen
  useEffect(() => {
    if (offen) geaendert.current = false;
    else setFrage(false);
  }, [offen]);

  const markiereGeaendert = useCallback(() => {
    geaendert.current = true;
  }, []);

  const zuruecksetzen = useCallback(() => {
    geaendert.current = false;
  }, []);

  const versucheSchliessen = useCallback(() => {
    if (sperre) return;
    if (geaendert.current) setFrage(true);
    else onClose();
  }, [sperre, onClose]);

  const rueckfrageDialog = (
    <AlertDialog open={frage} onOpenChange={(o) => !o && setFrage(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Eingaben verwerfen?</AlertDialogTitle>
          <AlertDialogDescription>
            In diesem Fenster wurde etwas eingegeben, das noch nicht gespeichert oder versendet ist. Beim Schließen geht
            es verloren.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Weiter bearbeiten</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setFrage(false);
              geaendert.current = false;
              onClose();
            }}
          >
            Verwerfen und schließen
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return {
    versucheSchliessen,
    markiereGeaendert,
    zuruecksetzen,
    eingabeErfassen: { onInputCapture: markiereGeaendert, onChangeCapture: markiereGeaendert },
    rueckfrageDialog,
  };
}
