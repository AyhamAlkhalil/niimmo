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

  it("Ablehnung durch den Speicher: Grund nennen, nicht endlos wiederholen", () => {
    expect(dauerhafterUploadFehler({ status: 413, message: "Payload too large" })).toBe("Datei zu groß für den Speicher");
    expect(dauerhafterUploadFehler({ statusCode: "403", message: "new row violates row-level security policy" })).toBe("keine Berechtigung (bitte neu anmelden)");
    expect(dauerhafterUploadFehler({ status: 400, message: "Invalid key: zaehlerfotos/ä.jpg" })).toBe("vom Speicher abgelehnt: Invalid key: zaehlerfotos/ä.jpg");
    expect(dauerhafterUploadFehler({ status: 400 })).toBe("vom Speicher abgelehnt: Fehler 400");
  });
});
