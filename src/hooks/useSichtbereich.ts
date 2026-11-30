import { useEffect } from "react";
import { istTextfeld, scrollZiel, sichtbereichMasse, tastaturOffen } from "@/utils/sichtbereich";

/** Dauer der Tastatur-Animation unter iOS mit Reserve: danach noch einmal nachmessen */
const NACHMESSEN_MS = 450;

/**
 * Hält ein Vollbild-Fenster auf dem Handy im sichtbaren Ausschnitt und das Feld mit
 * dem Fokus im Blick (utils/sichtbereich.ts, 30.11.2026).
 *
 * - `blatt` bekommt `--sicht-hoehe` und `--sicht-oben` als CSS-Variablen; das Fenster
 *   setzt damit `height` und `top`. Ohne `visualViewport` oder beim Hineinzoomen
 *   bleiben sie weg, dann gilt die Vorgabe aus dem CSS (volle Höhe).
 * - Solange die Tastatur offen ist, trägt `blatt` `data-tastatur`. Das CSS blendet damit
 *   Teile aus, die dann nur Platz nehmen (index.css, `[data-bei-tastatur-aus]`).
 * - Das Feld mit dem Fokus wird im Behälter nur so weit gerollt, wie nötig, und nur,
 *   wenn es verdeckt ist: nach dem Fokussieren, wenn die Tastatur auf- oder zugeht oder
 *   wechselt, und wenn der Behälter kleiner wird (z. B. weil unten eine Meldung erscheint).
 *
 * Die Werte werden direkt am Element gesetzt, nicht über React-State: Ein Neuzeichnen
 * bei jedem Ereignis des Ausschnitts würde während des Tippens das ganze Formular treffen.
 *
 * Die Elemente kommen als Werte (über Callback-Refs in State), nicht als RefObject: Das
 * Blatt liegt in einem Radix-Portal, das erst nach dem ersten Rendern einhängt. Mit Refs lief
 * der Effekt davor, und Startmaße und ResizeObserver fehlten (Review 30.11.2026).
 */
export function useSichtbereich(blatt: HTMLElement | null, behaelter: HTMLElement | null, aktiv: boolean): void {
  useEffect(() => {
    if (!aktiv || !blatt || !behaelter || typeof window === "undefined") return;
    const ausschnitt = window.visualViewport ?? null;
    let bild = 0;
    let nachBild = 0;
    let nachmessen: ReturnType<typeof setTimeout> | undefined;

    const fokusFeld = (): HTMLElement | null => {
      const feld = document.activeElement as HTMLElement | null;
      if (!feld || !behaelter.contains(feld) || !istTextfeld(feld as HTMLInputElement)) return null;
      return feld;
    };

    const sichtbarMachen = () => {
      nachBild = 0;
      const b = behaelter;
      const feld = fokusFeld();
      if (!feld) return;
      const br = b.getBoundingClientRect();
      const fr = feld.getBoundingClientRect();
      // Ausgeblendet (Schritt gewechselt): nichts zu tun
      if (fr.width === 0 && fr.height === 0) return;
      const ziel = scrollZiel({ oben: br.top, unten: br.bottom, scrollTop: b.scrollTop }, { oben: fr.top, unten: fr.bottom });
      if (ziel !== null) b.scrollTop = ziel;
    };
    const sichtbarPlanen = () => {
      if (!nachBild) nachBild = requestAnimationFrame(sichtbarMachen);
    };

    const anwenden = () => {
      bild = 0;
      const el = blatt;
      const masse = sichtbereichMasse(ausschnitt, window.innerHeight);
      if (masse) {
        el.style.setProperty("--sicht-hoehe", `${masse.hoehe}px`);
        el.style.setProperty("--sicht-oben", `${masse.oben}px`);
      } else {
        el.style.removeProperty("--sicht-hoehe");
        el.style.removeProperty("--sicht-oben");
      }
      const tastatur = tastaturOffen(ausschnitt, window.innerHeight) && !!fokusFeld();
      if (tastatur !== el.hasAttribute("data-tastatur")) el.toggleAttribute("data-tastatur", tastatur);
      // Erst, wenn die neuen Maße gelten
      sichtbarPlanen();
    };
    const planen = () => {
      if (!bild) bild = requestAnimationFrame(anwenden);
    };
    const beiFokuswechsel = () => {
      planen();
      clearTimeout(nachmessen);
      nachmessen = setTimeout(planen, NACHMESSEN_MS);
    };

    ausschnitt?.addEventListener("resize", planen);
    ausschnitt?.addEventListener("scroll", planen);
    window.addEventListener("resize", planen);
    document.addEventListener("focusin", beiFokuswechsel);
    document.addEventListener("focusout", beiFokuswechsel);
    const beobachter = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sichtbarPlanen) : null;
    beobachter?.observe(behaelter);
    anwenden();

    return () => {
      ausschnitt?.removeEventListener("resize", planen);
      ausschnitt?.removeEventListener("scroll", planen);
      window.removeEventListener("resize", planen);
      document.removeEventListener("focusin", beiFokuswechsel);
      document.removeEventListener("focusout", beiFokuswechsel);
      beobachter?.disconnect();
      cancelAnimationFrame(bild);
      cancelAnimationFrame(nachBild);
      clearTimeout(nachmessen);
    };
  }, [aktiv, blatt, behaelter]);
}
