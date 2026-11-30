/**
 * Fotos der Übergabe auf dem Gerät (IndexedDB), seit 30.11.2026.
 *
 * `fotos`: Ein ausgewähltes Foto liegt hier, bis es im Speicher von Supabase angekommen ist.
 * Bis dahin lebte es nur im Arbeitsspeicher — ein Funkloch im Keller, der Wechsel in die
 * Kamera-App oder ein Neuladen, und es musste neu aufgenommen werden. Jetzt lädt es nach
 * dem Neuladen, bei wiederkehrender Verbindung und beim Zurückkehren in den Browser von
 * selbst weiter hoch (FotoAufnahme).
 *
 * `vorschauen`: kleine Vorschaubilder je Speicherpfad. Bis dahin zeigte das Formular die
 * Originale (8–12 Megapixel, je bis 3,6 MB) — jedes kostete dekodiert rund 48 MB
 * Arbeitsspeicher und nach dem Neuladen einen vollen Download. Ein voller Arbeitsspeicher
 * ist der häufigste Grund, aus dem iOS einen Safari-Tab beim Wechsel zur Kamera verwirft.
 *
 * Alles hier ist Hilfe, keine Bedingung: Scheitert IndexedDB (privates Fenster, voll),
 * geht es weiter wie vorher, nur ohne Wiederaufnahme.
 */

const DB_NAME = "niimmo-uebergabe";
const DB_VERSION = 2;
const FOTOS = "fotos";
const VORSCHAUEN = "vorschauen";

/** Nach so vielen Tagen werden liegengebliebene Fotos und Vorschauen entfernt (wie der Entwurf). */
export const FOTO_HALTBAR_TAGE = 30;

export interface WartendesFoto {
  /** Ziel im Speicher — zugleich der Schlüssel; ein zweiter Upload überschreibt dieselbe Datei */
  pfad: string;
  /** Entwurfschlüssel der Übergabe (uebergabeEntwurf.ts, entwurfSchluessel) */
  entwurf: string;
  /** Fotofeld, z. B. „<vertrag>-strom“ oder „notizen“ */
  feld: string;
  datei: Blob;
  name: string;
  typ: string;
  erstelltAm: string;
  vorschau: Blob | null;
}

let dbVersprechen: Promise<IDBDatabase | null> | null = null;

function oeffnen(): Promise<IDBDatabase | null> {
  if (dbVersprechen) return dbVersprechen;
  dbVersprechen = new Promise<IDBDatabase | null>((fertigRoh) => {
    // Einmal entscheiden; eine Verbindung, die erst nach der Entscheidung kommt, wieder schließen
    let entschieden = false;
    let wartezeit: ReturnType<typeof setTimeout> | undefined;
    const fertig = (db: IDBDatabase | null) => {
      clearTimeout(wartezeit);
      if (entschieden) {
        db?.close();
        return;
      }
      entschieden = true;
      fertigRoh(db);
    };
    try {
      if (typeof indexedDB === "undefined") return fertig(null);
      const anfrage = indexedDB.open(DB_NAME, DB_VERSION);
      anfrage.onupgradeneeded = () => {
        const db = anfrage.result;
        const tx = anfrage.transaction;
        const fotos = db.objectStoreNames.contains(FOTOS) ? tx!.objectStore(FOTOS) : db.createObjectStore(FOTOS, { keyPath: "pfad" });
        if (!fotos.indexNames.contains("entwurf")) fotos.createIndex("entwurf", "entwurf");
        // Je Fotofeld nur die eigenen lesen — nicht alle Fotos der Übergabe je Feld (Review 30.11.2026)
        if (!fotos.indexNames.contains("entwurfFeld")) fotos.createIndex("entwurfFeld", ["entwurf", "feld"]);
        if (!db.objectStoreNames.contains(VORSCHAUEN)) db.createObjectStore(VORSCHAUEN, { keyPath: "pfad" });
      };
      anfrage.onsuccess = () => {
        const db = anfrage.result;
        // Schließt ein anderer Tab mit neuerer Fassung die Verbindung, beim nächsten Zugriff neu öffnen
        db.onversionchange = () => {
          db.close();
          dbVersprechen = null;
        };
        fertig(db);
      };
      anfrage.onerror = () => fertig(null);
      // Ein anderer Tab hält die alte Fassung offen: kurz warten, ob er sie freigibt (onversionchange)
      anfrage.onblocked = () => {
        wartezeit = setTimeout(() => fertig(null), 3000);
      };
    } catch {
      fertig(null);
    }
  }).then((db) => {
    if (!db) dbVersprechen = null;
    return db;
  });
  return dbVersprechen;
}

/** Eine Transaktion als Promise; scheitert sie, kommt `ersatz` zurück */
async function mitSpeicher<T>(store: string, modus: IDBTransactionMode, arbeit: (s: IDBObjectStore) => IDBRequest | void, ersatz: T, auswerten?: (r: unknown) => T): Promise<T> {
  const db = await oeffnen();
  if (!db) return ersatz;
  return new Promise<T>((fertig) => {
    try {
      const tx = db.transaction(store, modus);
      const anfrage = arbeit(tx.objectStore(store));
      tx.oncomplete = () => fertig(auswerten ? auswerten(anfrage ? anfrage.result : undefined) : (true as unknown as T));
      tx.onerror = () => fertig(ersatz);
      tx.onabort = () => fertig(ersatz);
    } catch {
      fertig(ersatz);
    }
  });
}

/** Steht IndexedDB zur Verfügung? (Für Texte wie „bleibt auf diesem Gerät“) */
export async function fotoAblageVerfuegbar(): Promise<boolean> {
  return (await oeffnen()) !== null;
}

/** Foto vor dem Upload sichern; `false`, wenn das nicht ging (dann nur im Arbeitsspeicher). */
export function fotoVormerken(foto: WartendesFoto): Promise<boolean> {
  return mitSpeicher(FOTOS, "readwrite", (s) => s.put(foto), false);
}

/** Angekommen oder verworfen: aus der Warteschlange nehmen. */
export function fotoEntfernen(pfad: string): Promise<boolean> {
  return mitSpeicher(FOTOS, "readwrite", (s) => s.delete(pfad), false);
}

/** Wartende Fotos eines Fotofelds, älteste zuerst. */
export async function wartendeFotos(entwurf: string, feld: string): Promise<WartendesFoto[]> {
  const alle = await mitSpeicher<WartendesFoto[]>(
    FOTOS,
    "readonly",
    (s) => s.index("entwurfFeld").getAll(IDBKeyRange.only([entwurf, feld])),
    [],
    (r) => (Array.isArray(r) ? (r as WartendesFoto[]) : [])
  );
  return alle.filter((f) => f.feld === feld && f.datei instanceof Blob).sort((a, b) => a.erstelltAm.localeCompare(b.erstelltAm));
}

/**
 * Pfad und Fotofeld aller Fotos einer Übergabe, die noch auf dem Gerät liegen — ohne die
 * Dateien. Für die Sperre vor dem Speichern: Ein Foto, dessen Feld (noch) nicht eingehängt
 * ist, lädt nicht von selbst weiter und fehlte sonst still im Protokoll (Review 30.11.2026).
 * `null`, wenn IndexedDB nicht lesbar ist.
 */
export async function wartendeEintraege(entwurf: string): Promise<Array<{ pfad: string; feld: string }> | null> {
  const db = await oeffnen();
  if (!db) return null;
  return new Promise((fertig) => {
    const liste: Array<{ pfad: string; feld: string }> = [];
    try {
      const tx = db.transaction(FOTOS, "readonly");
      const zeiger = tx.objectStore(FOTOS).index("entwurf").openCursor(IDBKeyRange.only(entwurf));
      zeiger.onsuccess = () => {
        const c = zeiger.result;
        if (!c) return;
        const v = c.value as { pfad?: unknown; feld?: unknown };
        if (typeof v.pfad === "string" && typeof v.feld === "string") liste.push({ pfad: v.pfad, feld: v.feld });
        c.continue();
      };
      tx.oncomplete = () => fertig(liste);
      tx.onerror = () => fertig(null);
      tx.onabort = () => fertig(null);
    } catch {
      fertig(null);
    }
  });
}

/** Vorschaubild zu einem wartenden Foto nachtragen (es wird erst nach dem Sichern berechnet). */
export async function vorschauNachtragen(pfad: string, vorschau: Blob): Promise<void> {
  const db = await oeffnen();
  if (!db) return;
  await new Promise<void>((fertig) => {
    try {
      const tx = db.transaction(FOTOS, "readwrite");
      const s = tx.objectStore(FOTOS);
      const a = s.get(pfad);
      a.onsuccess = () => {
        if (a.result) s.put({ ...(a.result as WartendesFoto), vorschau });
      };
      tx.oncomplete = () => fertig();
      tx.onerror = () => fertig();
      tx.onabort = () => fertig();
    } catch {
      fertig();
    }
  });
}

/** Alle wartenden Fotos einer Übergabe verwerfen (Entwurf verworfen oder gespeichert). */
export async function entwurfFotosVerwerfen(entwurf: string): Promise<void> {
  const db = await oeffnen();
  if (!db) return;
  await new Promise<void>((fertig) => {
    try {
      const tx = db.transaction(FOTOS, "readwrite");
      const zeiger = tx.objectStore(FOTOS).index("entwurf").openCursor(IDBKeyRange.only(entwurf));
      zeiger.onsuccess = () => {
        const c = zeiger.result;
        if (!c) return;
        c.delete();
        c.continue();
      };
      tx.oncomplete = () => fertig();
      tx.onerror = () => fertig();
      tx.onabort = () => fertig();
    } catch {
      fertig();
    }
  });
}

/** Vorschaubild zu einem hochgeladenen Foto merken. */
export function vorschauMerken(pfad: string, bild: Blob): Promise<boolean> {
  return mitSpeicher(VORSCHAUEN, "readwrite", (s) => s.put({ pfad, bild, erstelltAm: new Date().toISOString() }), false);
}

/** Vorschaubilder zu den Pfaden, soweit vorhanden. */
export async function vorschauenLesen(pfade: string[]): Promise<Map<string, Blob>> {
  const ergebnis = new Map<string, Blob>();
  if (pfade.length === 0) return ergebnis;
  const db = await oeffnen();
  if (!db) return ergebnis;
  return new Promise((fertig) => {
    try {
      const tx = db.transaction(VORSCHAUEN, "readonly");
      const s = tx.objectStore(VORSCHAUEN);
      for (const pfad of pfade) {
        const a = s.get(pfad);
        a.onsuccess = () => {
          const e = a.result as { bild?: unknown } | undefined;
          if (e?.bild instanceof Blob) ergebnis.set(pfad, e.bild);
        };
      }
      tx.oncomplete = () => fertig(ergebnis);
      tx.onerror = () => fertig(ergebnis);
      tx.onabort = () => fertig(ergebnis);
    } catch {
      fertig(ergebnis);
    }
  });
}

/** Liegengebliebenes nach FOTO_HALTBAR_TAGE entfernen — Fotos sind personenbezogen. */
export async function alteFotosAufraeumen(jetzt: Date = new Date()): Promise<void> {
  const grenze = new Date(jetzt.getTime() - FOTO_HALTBAR_TAGE * 24 * 60 * 60 * 1000).toISOString();
  const db = await oeffnen();
  if (!db) return;
  for (const store of [FOTOS, VORSCHAUEN]) {
    await new Promise<void>((fertig) => {
      try {
        const tx = db.transaction(store, "readwrite");
        const zeiger = tx.objectStore(store).openCursor();
        zeiger.onsuccess = () => {
          const c = zeiger.result;
          if (!c) return;
          const am = (c.value as { erstelltAm?: unknown })?.erstelltAm;
          if (typeof am !== "string" || am < grenze) c.delete();
          c.continue();
        };
        tx.oncomplete = () => fertig();
        tx.onerror = () => fertig();
        tx.onabort = () => fertig();
      } catch {
        fertig();
      }
    });
  }
}
