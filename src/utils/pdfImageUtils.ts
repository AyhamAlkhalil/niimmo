/**
 * Bildaufbereitung für die PDF-Einbettung.
 *
 * jsPDF wertet die EXIF-Orientierung eines JPEGs nicht aus: ein hochkant
 * aufgenommenes Handyfoto liegt im Datenstrom quer und trägt die Drehung nur
 * als EXIF-Flag. Im Browser sieht es dadurch richtig aus, im PDF gekippt.
 *
 * Der Umweg über ein Canvas löst das: die Zeichenquelle wird bereits
 * EXIF-korrigiert geliefert, und das Ergebnis enthält keine EXIF-Daten mehr.
 * Gleichzeitig werden die Fotos auf eine sinnvolle Kantenlänge herunter-
 * gerechnet — Originalaufnahmen blähen das PDF sonst auf zweistellige MB auf
 * und sprengen die Anhangsgrenzen beim Mailversand.
 */

export interface PdfImage {
  dataUrl: string;
  /** Pixelbreite nach Orientierungskorrektur — für seitenverhältnistreues Einpassen */
  width: number;
  height: number;
}

/**
 * Kantenlänge und JPEG-Qualität der Fotos im Protokoll.
 *
 * Bis zum 30.11.2026 1600 px bei 0,82. Gemessen am Protokoll vom 26.11.2026 (10 Fotos): 147–1013 KB je Foto,
 * im Mittel 490 KB — 30 Fotos hätten im Mittel 15 MB, im ungünstigen Fall über 30 MB ergeben, und ab 50 MB scheitert
 * der Upload (Abnahmeprüfung 30.11.2026). 1200 px bei 0,72 sparen an echten Handyfotos (4032 × 3024) 54–57 %
 * (Messung an zwei Zähler- und zwei Zustandsfotos, 30.11.2026): 30 Fotos landen im Mittel bei rund 7 MB, im
 * ungünstigen Fall bei rund 14 MB — deutlich unter 25 MB.
 *
 * Lesbarkeit: Auf 1200 px bleiben Rollenzählwerk (5 Ziffern), Zählernummer und die 0,001-Zeiger eines Wasserzählers
 * sowie die Anzeige eines Stromzählers in Originalpixeln klar lesbar (am 30.11.2026 angesehen). Im PDF steht ein
 * Foto höchstens rund 80 mm breit — 1200 px sind dort über 350 dpi, mehr als Druck und Bildschirm zeigen.
 */
export const MAX_EDGE = 1200;
export const JPEG_QUALITY = 0.72;

/** Zielmaße nach dem Verkleinern: längste Kante höchstens MAX_EDGE, nie vergrößern, mindestens 1 px. */
export function zielMasse(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

/**
 * Liefert eine Zeichenquelle mit angewandter EXIF-Orientierung.
 * Bevorzugt createImageBitmap, weil `imageOrientation: "from-image"` dort
 * spezifiziert ist; das <img>-Element ist der Fallback für ältere WebViews.
 */
async function decodeOriented(blob: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // ältere Safari-Versionen kennen die Options nicht — weiter mit <img>
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Bild konnte nicht dekodiert werden"));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/**
 * Kann der Browser das Bild lesen? HEIC aus der Galerie etwa nur Safari. Bis zum
 * 23.10.2026 wurde ein solches Foto hochgeladen, fehlte dann im PDF, und die
 * Meldung riet zu „schwache Verbindung — neu laden“, was nie half.
 */
export async function bildLesbar(datei: Blob): Promise<boolean> {
  if (/^image\/(jpeg|png|webp|gif)$/i.test(datei.type)) return true;
  try {
    const d = await decodeOriented(datei);
    d.release();
    return d.width > 0 && d.height > 0;
  } catch {
    return false;
  }
}

/** Konvertiert ein Bild-Blob in ein PDF-taugliches JPEG. `null`, wenn es nicht lesbar ist. */
export async function blobToPdfImage(blob: Blob): Promise<PdfImage | null> {
  let decoded: DecodedImage;
  try {
    decoded = await decodeOriented(blob);
  } catch {
    return null;
  }

  try {
    const { source, width, height } = decoded;
    if (!width || !height) return null;

    const { width: targetW, height: targetH } = zielMasse(width, height);

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;

      // Weißer Grund, damit transparente PNGs im PDF nicht schwarz werden
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      // Beim Verkleinern um den Faktor 3–4 glättet Chrome sonst nur grob: Ziffern bekommen Treppen und Rauschen,
      // und Rauschen macht das JPEG größer (30.11.2026). Firefox kennt die Einstellung nicht und ignoriert sie.
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source, 0, 0, targetW, targetH);

      return {
        dataUrl: canvas.toDataURL("image/jpeg", JPEG_QUALITY),
        width: targetW,
        height: targetH,
      };
    } finally {
      // Sofort freigeben: Safari auf dem iPhone räumt verworfene Leinwände erst
      // spät ab, und je Foto sind es bis zu 7,7 MB. Bei vielen Fotos lieferte
      // getContext dann null, und Fotos fielen aus dem Protokoll (23.10.2026).
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch {
    return null;
  } finally {
    decoded.release();
  }
}

/** Längste Kante der Vorschaubilder im Formular, in Pixeln (für 2× Auflösung bei rund 80 px Kachel) */
export const VORSCHAU_KANTE = 240;

/**
 * Kleines Vorschaubild (JPEG) für die Kacheln im Übergabe-Formular, mit angewandter
 * EXIF-Drehung — oder `null`, wenn das Bild nicht lesbar ist (30.11.2026). Die Kacheln
 * zeigten bis dahin die Originale; jedes kostete dekodiert rund 48 MB Arbeitsspeicher
 * (lib/uebergabeFotoAblage.ts).
 */
export async function vorschauBild(blob: Blob, kante = VORSCHAU_KANTE): Promise<Blob | null> {
  let decoded: DecodedImage;
  try {
    decoded = await decodeOriented(blob);
  } catch {
    return null;
  }
  try {
    const { source, width, height } = decoded;
    if (!width || !height) return null;
    const faktor = Math.min(1, kante / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * faktor));
    canvas.height = Math.max(1, Math.round(height * faktor));
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      return await new Promise<Blob | null>((fertig) => canvas.toBlob((b) => fertig(b), "image/jpeg", 0.8));
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch {
    return null;
  } finally {
    decoded.release();
  }
}
