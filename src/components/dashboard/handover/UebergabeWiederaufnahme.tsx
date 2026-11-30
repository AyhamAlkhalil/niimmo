import { useEffect } from "react";
import { useNavigationState } from "@/hooks/useNavigationState";
import { browserAblage } from "@/utils/uebergabeEntwurf";
import { offeneUebergabeLesen } from "@/utils/uebergabeSitzung";

/**
 * Führt nach dem Laden der Seite zur Übergabe zurück, wenn dort ein Dialog offen war
 * (utils/uebergabeSitzung.ts, 30.11.2026). Wirft iOS den Safari-Tab beim Wechsel zur
 * Kamera aus dem Speicher, lädt die Seite neu; die Navigation kam bis dahin bestenfalls
 * auf die Übergabe-Seite zurück, war der Dialog an einem Vertrag geöffnet, auf den Vertrag.
 * Den Dialog selbst öffnet die Übergabe-Seite (pages/Uebergabe.tsx).
 *
 * Liegt außerhalb der Routen und ändert nur den gemeinsamen Navigationszustand
 * (useNavigationState gleicht die Instanzen ab). „Zurück“ auf der Übergabe-Seite führt
 * dahin, wo man vorher war: Der gewählte Vertrag bleibt stehen.
 */
export function UebergabeWiederaufnahme() {
  const { updateNav } = useNavigationState();
  useEffect(() => {
    if (!offeneUebergabeLesen(browserAblage())) return;
    updateNav({
      showUebergabe: true,
      showAnalytics: false,
      showControlboard: false,
      showDarlehen: false,
      showAufgabenBoard: false,
      selectedAufgabe: null,
      show3D: false,
    });
    // Nur beim Laden der Seite
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
