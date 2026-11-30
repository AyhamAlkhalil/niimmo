import { describe, expect, it } from "vitest";
import { dauerhafterUploadFehler } from "./fotoUpload";

describe("dauerhafterUploadFehler", () => {
  it("Netz, Zeitlimit und Serverfehler: neu versuchen", () => {
    expect(dauerhafterUploadFehler(new TypeError("Load failed"))).toBeNull();
    expect(dauerhafterUploadFehler(new Error("Zeitlimit überschritten"))).toBeNull();
    expect(dauerhafterUploadFehler({ status: 503, message: "Service Unavailable" })).toBeNull();
    expect(dauerhafterUploadFehler({ status: 408 })).toBeNull();
    expect(dauerhafterUploadFehler({ statusCode: "429" })).toBeNull();
    expect(dauerhafterUploadFehler(null)).toBeNull();
  });

  it("abgelaufenes Token (Storage: HTTP 400, statusCode 403): neu versuchen, nicht verwerfen lassen", () => {
    expect(dauerhafterUploadFehler({ status: 400, statusCode: "403", message: "jwt expired" })).toBeNull();
    expect(dauerhafterUploadFehler({ status: 400, statusCode: "403", message: '"exp" claim timestamp check failed' })).toBeNull();
    expect(dauerhafterUploadFehler({ status: 401, message: "Invalid JWT" })).toBeNull();
    // Unklare Ablehnung: lieber erneut versuchen, als ein Foto verwerfen zu lassen
    expect(dauerhafterUploadFehler({ status: 400, message: "Bad Request" })).toBeNull();
  });

  it("eindeutige Ablehnung durch den Speicher: Grund nennen, nicht endlos wiederholen", () => {
    expect(dauerhafterUploadFehler({ status: 413, message: "Payload too large" })).toBe("Datei zu groß für den Speicher");
    expect(dauerhafterUploadFehler({ status: 400, statusCode: "413", message: "The object exceeded the maximum allowed size" })).toBe("Datei zu groß für den Speicher");
    expect(dauerhafterUploadFehler({ status: 400, message: "mime type image/heic is not supported" })).toBe("Dateiformat wird nicht angenommen");
    expect(dauerhafterUploadFehler({ status: 400, message: "Invalid key: zaehlerfotos/ä.jpg" })).toBe("ungültiger Dateipfad");
    expect(dauerhafterUploadFehler({ status: 400, statusCode: "403", message: "new row violates row-level security policy" })).toBe("keine Berechtigung für den Speicher (ggf. neu anmelden)");
  });
});
