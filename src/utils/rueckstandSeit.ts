// Seit dem 30.10.2026 in supabase/functions/_shared/mietkonto.ts (siehe rueckstandsberechnung.ts)
export {
  rueckstandSeit,
  offenePosten,
  mietrueckstand,
  mietanteilAmStichtag,
  kuendigungsrueckstandErreicht,
  kuendigungsVariante,
  kuendigungsrechtEntstanden,
  offenBisFaelligkeit,
  RUECKLASTSCHRIFT_FENSTER_TAGE,
  kuendigungsSperrgrund,
  offeneMietenJeMonat,
  pruefeKuendigungsrueckstand,
  rueckstandInMonatsmieten,
  monatText,
} from '../../supabase/functions/_shared/mietkonto.ts';
export type { OffenerPosten, KuendigungsPruefung, KuendigungsVariante } from '../../supabase/functions/_shared/mietkonto.ts';
