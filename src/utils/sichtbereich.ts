/**
 * Sichtbarer Bereich auf dem Handy, wenn die Bildschirmtastatur offen ist (30.11.2026).
 *
 * iOS Safari verkleinert beim Öffnen der Tastatur nicht die Seite, sondern nur den
 * sichtbaren Ausschnitt (`window.visualViewport`), und schiebt diesen Ausschnitt
 * nach oben, bis das Eingabefeld frei ist. Ein über den ganzen Bildschirm
 * gelegtes Fenster (`position: fixed`) wandert dabei mit nach oben, sein unterer
 * Teil liegt hinter der Tastatur. Die Übergabe lief bis zum 30.11.2026 im
 * Bottom-Sheet von vaul, das dagegen selbst Höhe und Abstand nach unten setzte —
 * und den Zustand „Tastatur offen“ bei jeder Höhenänderung über 60 px nur
 * umschaltete. Der Wechsel von der Text- zur Zifferntastatur (Zählernummer →
 * Zählerstand) kippte ihn, beide Korrekturen addierten sich, und das aktive Feld
 * verschwand aus dem Bild.
 *
 * Jetzt richtet sich das Fenster nach dem sichtbaren Ausschnitt: so hoch wie er,
 * an seiner Oberkante. Das Feld mit dem Fokus wird nur so weit in den Blick
 * gerollt, wie nötig — steht es schon frei, bewegt sich nichts.
 */

/** Die Teile von `VisualViewport`, die hier gebraucht werden — im Test ersetzbar. */
export interface Sichtausschnitt {
  height: number;
  offsetTop: number;
  scale: number;
}

export interface SichtMasse {
  /** Höhe des sichtbaren Ausschnitts in CSS-Pixeln */
  hoehe: number;
  /** Abstand seiner Oberkante von der Oberkante der Seite */
  oben: number;
}

/**
 * Ab dieser Abweichung vom Maßstab 1 ist hineingezoomt. Dann folgt das Fenster
 * dem Ausschnitt nicht: Es würde sonst beim Zoomen mitwandern und schrumpfen.
 */
const ZOOM_TOLERANZ = 0.02;

/** So viel kleiner als die Seite muss der Ausschnitt sein, damit es die Tastatur ist (nicht die Adressleiste). */
export const TASTATUR_MINDESTHOEHE = 120;

/** Maße für das Vollbild-Fenster; `null` heißt: keine Angabe, die Vorgabe aus dem CSS gilt. */
export function sichtbereichMasse(ausschnitt: Sichtausschnitt | null | undefined, seitenHoehe: number): SichtMasse | null {
  if (!ausschnitt || !(ausschnitt.height > 0) || !(seitenHoehe > 0)) return null;
  if (Math.abs((ausschnitt.scale || 1) - 1) > ZOOM_TOLERANZ) return null;
  return {
    hoehe: Math.round(Math.min(ausschnitt.height, seitenHoehe)),
    oben: Math.max(0, Math.round(ausschnitt.offsetTop || 0)),
  };
}

/** Ist die Bildschirmtastatur offen? Nur sinnvoll, solange ein Textfeld den Fokus hat. */
export function tastaturOffen(ausschnitt: Sichtausschnitt | null | undefined, seitenHoehe: number): boolean {
  if (!ausschnitt || !(ausschnitt.height > 0)) return false;
  if (Math.abs((ausschnitt.scale || 1) - 1) > ZOOM_TOLERANZ) return false;
  return seitenHoehe - ausschnitt.height > TASTATUR_MINDESTHOEHE;
}

export interface Strecke {
  oben: number;
  unten: number;
}

/**
 * Neue Scrollposition eines Behälters, damit `ziel` darin ganz zu sehen ist —
 * oder `null`, wenn es das schon ist. Gerollt wird nur so weit wie nötig:
 * Liegt das Ziel darunter, kommt es an den unteren Rand, liegt es darüber, an
 * den oberen. Ist es höher als der Behälter, kommt sein Anfang oben hin.
 *
 * Alle Werte in Bildschirmkoordinaten (`getBoundingClientRect`), `rand` hält
 * etwas Luft zu den Kanten.
 */
export function scrollZiel(behaelter: Strecke & { scrollTop: number }, ziel: Strecke, rand = 16): number | null {
  if (![behaelter.oben, behaelter.unten, behaelter.scrollTop, ziel.oben, ziel.unten].every(Number.isFinite)) return null;
  const sichtOben = behaelter.oben + rand;
  const sichtUnten = behaelter.unten - rand;
  if (sichtUnten <= sichtOben) return null;
  if (ziel.oben >= sichtOben && ziel.unten <= sichtUnten) return null;
  const zuHoch = ziel.unten - ziel.oben > sichtUnten - sichtOben;
  const verschiebung = zuHoch || ziel.oben < sichtOben ? ziel.oben - sichtOben : ziel.unten - sichtUnten;
  const neu = Math.max(0, Math.round(behaelter.scrollTop + verschiebung));
  return neu === Math.round(behaelter.scrollTop) ? null : neu;
}

/** Felder, für die eine Bildschirmtastatur aufgeht. */
export function istTextfeld(element: { tagName?: string; type?: string; isContentEditable?: boolean } | null | undefined): boolean {
  if (!element?.tagName) return false;
  const tag = element.tagName.toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (element.isContentEditable) return true;
  if (tag !== "INPUT") return false;
  const typ = (element.type || "text").toLowerCase();
  return !["button", "checkbox", "radio", "file", "submit", "reset", "range", "color", "image", "hidden"].includes(typ);
}
