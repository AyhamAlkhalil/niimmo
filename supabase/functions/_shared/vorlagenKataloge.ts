// Alle Schreibvorlagen an einer Stelle (19.12.2026): Katalog und Startfassung je Art. Der MCP-Server bearbeitet damit
// jede Vorlage; ein Test vergleicht die Startfassungen mit den Migrationen. Ohne Bibliotheksimporte.
import { BKA_KATALOG, BKA_STARTVORLAGE } from './bkaVorlage.ts';
import { EIGEN_KATALOG } from './eigenesSchreiben.ts';
import { BESTAETIGUNG_KATALOG, BESTAETIGUNG_STARTVORLAGE, KUENDIGUNG_KATALOG, KUENDIGUNG_STARTVORLAGE } from './kuendigungVorlage.ts';
import { BESTAETIGUNG_MAIL_KATALOG, BESTAETIGUNG_MAIL_STARTVORLAGE } from './kuendigungsbestaetigungMail.ts';
import { MAHNUNG_MAIL_KATALOG, MAHNUNG_MAIL_STARTVORLAGE } from './mahnungMail.ts';
import { MAHNUNG_KATALOG, MAHNUNG_STARTVORLAGE } from './mahnungVorlage.ts';
import { MIETERHOEHUNG_KATALOG, MIETERHOEHUNG_STARTVORLAGE } from './mieterhoehungVorlage.ts';
import { ABRECHNUNG_MAIL_KATALOG, ABRECHNUNG_MAIL_STARTVORLAGE } from './nebenkostenabrechnungMail.ts';
import type { Schreibart, Schreibvorlage, VorlagenKatalog } from './schreibvorlage.ts';

export const KATALOGE: Record<Schreibart, VorlagenKatalog> = {
  betriebskostenabrechnung: BKA_KATALOG,
  mahnung: MAHNUNG_KATALOG,
  mieterhoehung: MIETERHOEHUNG_KATALOG,
  kuendigung: KUENDIGUNG_KATALOG,
  kuendigungsbestaetigung: BESTAETIGUNG_KATALOG,
  betriebskostenabrechnung_mail: ABRECHNUNG_MAIL_KATALOG,
  mahnung_mail: MAHNUNG_MAIL_KATALOG,
  kuendigungsbestaetigung_mail: BESTAETIGUNG_MAIL_KATALOG,
  eigen: EIGEN_KATALOG,
};

/** Version 1 jeder festen Art, wie sie die Migrationen einspielen */
export const STARTVORLAGEN: Record<Exclude<Schreibart, 'eigen'>, Schreibvorlage> = {
  betriebskostenabrechnung: BKA_STARTVORLAGE,
  mahnung: MAHNUNG_STARTVORLAGE,
  mieterhoehung: MIETERHOEHUNG_STARTVORLAGE,
  kuendigung: KUENDIGUNG_STARTVORLAGE,
  kuendigungsbestaetigung: BESTAETIGUNG_STARTVORLAGE,
  betriebskostenabrechnung_mail: ABRECHNUNG_MAIL_STARTVORLAGE,
  mahnung_mail: MAHNUNG_MAIL_STARTVORLAGE,
  kuendigungsbestaetigung_mail: BESTAETIGUNG_MAIL_STARTVORLAGE,
};
