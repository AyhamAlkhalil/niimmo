export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "12.2.3"
  }
  public: {
    Tables: {
      activity_logs: {
        Row: {
          action: string
          created_at: string
          details: Json | null
          entity_id: string | null
          entity_type: string | null
          id: string
          updated_at: string
          user_email: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          details?: Json | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          updated_at?: string
          user_email?: string | null
          user_id?: string | null
        }
        Update: {
          action?: string
          created_at?: string
          details?: Json | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          updated_at?: string
          user_email?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      agent_logs: {
        Row: {
          content: string | null
          created_at: string
          direction: string | null
          duration_ms: number | null
          error_message: string | null
          estimated_cost_usd: number | null
          event_type: string
          id: string
          is_error: boolean | null
          message_id: string | null
          model: string | null
          provider: string | null
          raw_event: Json | null
          session_id: string | null
          telegram_user_id: string | null
          telegram_user_name: string | null
          tokens_cache_read: number | null
          tokens_in: number | null
          tokens_out: number | null
          tool_input: Json | null
          tool_name: string | null
          tool_output_preview: string | null
          user_role: string | null
        }
        ComputedFields: never
        Insert: {
          content?: string | null
          created_at?: string
          direction?: string | null
          duration_ms?: number | null
          error_message?: string | null
          estimated_cost_usd?: number | null
          event_type: string
          id?: string
          is_error?: boolean | null
          message_id?: string | null
          model?: string | null
          provider?: string | null
          raw_event?: Json | null
          session_id?: string | null
          telegram_user_id?: string | null
          telegram_user_name?: string | null
          tokens_cache_read?: number | null
          tokens_in?: number | null
          tokens_out?: number | null
          tool_input?: Json | null
          tool_name?: string | null
          tool_output_preview?: string | null
          user_role?: string | null
        }
        Update: {
          content?: string | null
          created_at?: string
          direction?: string | null
          duration_ms?: number | null
          error_message?: string | null
          estimated_cost_usd?: number | null
          event_type?: string
          id?: string
          is_error?: boolean | null
          message_id?: string | null
          model?: string | null
          provider?: string | null
          raw_event?: Json | null
          session_id?: string | null
          telegram_user_id?: string | null
          telegram_user_name?: string | null
          tokens_cache_read?: number | null
          tokens_in?: number | null
          tokens_out?: number | null
          tool_input?: Json | null
          tool_name?: string | null
          tool_output_preview?: string | null
          user_role?: string | null
        }
        Relationships: []
      }
      angespannte_maerkte: {
        Row: {
          bundesland: string
          created_at: string
          gemeinde: string
          gueltig_bis: string | null
          id: string
          kappungsgrenze_prozent: number
          updated_at: string
          verordnung: string | null
        }
        ComputedFields: never
        Insert: {
          bundesland: string
          created_at?: string
          gemeinde: string
          gueltig_bis?: string | null
          id?: string
          kappungsgrenze_prozent?: number
          updated_at?: string
          verordnung?: string | null
        }
        Update: {
          bundesland?: string
          created_at?: string
          gemeinde?: string
          gueltig_bis?: string | null
          id?: string
          kappungsgrenze_prozent?: number
          updated_at?: string
          verordnung?: string | null
        }
        Relationships: []
      }
      app_benutzer: {
        Row: {
          aktiv: boolean
          anzeigename: string
          auth_user_id: string | null
          darf_aufgaben: boolean
          email: string
          erstellt_am: string
          funktion: string
          id: string
          kuerzel: string
          letzte_reset_mail: string | null
          sortierung: number
        }
        ComputedFields: never
        Insert: {
          aktiv?: boolean
          anzeigename: string
          auth_user_id?: string | null
          darf_aufgaben?: boolean
          email: string
          erstellt_am?: string
          funktion: string
          id?: string
          kuerzel: string
          letzte_reset_mail?: string | null
          sortierung?: number
        }
        Update: {
          aktiv?: boolean
          anzeigename?: string
          auth_user_id?: string | null
          darf_aufgaben?: boolean
          email?: string
          erstellt_am?: string
          funktion?: string
          id?: string
          kuerzel?: string
          letzte_reset_mail?: string | null
          sortierung?: number
        }
        Relationships: []
      }
      benachrichtigungen: {
        Row: {
          ausgeloest_von: string | null
          empfaenger_id: string
          erstellt_am: string
          gelesen_am: string | null
          id: string
          text: string | null
          ticket_id: string | null
          titel: string
          typ: string
        }
        ComputedFields: never
        Insert: {
          ausgeloest_von?: string | null
          empfaenger_id: string
          erstellt_am?: string
          gelesen_am?: string | null
          id?: string
          text?: string | null
          ticket_id?: string | null
          titel: string
          typ: string
        }
        Update: {
          ausgeloest_von?: string | null
          empfaenger_id?: string
          erstellt_am?: string
          gelesen_am?: string | null
          id?: string
          text?: string | null
          ticket_id?: string | null
          titel?: string
          typ?: string
        }
        Relationships: [
          {
            foreignKeyName: "benachrichtigungen_ausgeloest_von_fkey"
            columns: ["ausgeloest_von"]
            isOneToOne: false
            referencedRelation: "app_benutzer"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "benachrichtigungen_empfaenger_id_fkey"
            columns: ["empfaenger_id"]
            isOneToOne: false
            referencedRelation: "app_benutzer"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "benachrichtigungen_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "dev_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      betriebskosten_verlauf: {
        Row: {
          betriebskosten_alt: number | null
          betriebskosten_neu: number | null
          created_at: string
          gueltig_ab: string
          id: string
          mietvertrag_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          betriebskosten_alt?: number | null
          betriebskosten_neu?: number | null
          created_at?: string
          gueltig_ab: string
          id?: string
          mietvertrag_id: string
          updated_at?: string
        }
        Update: {
          betriebskosten_alt?: number | null
          betriebskosten_neu?: number | null
          created_at?: string
          gueltig_ab?: string
          id?: string
          mietvertrag_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "betriebskosten_verlauf_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      betriebskosten_vorauszahlung_monate: {
        Row: {
          betrag: number
          created_at: string
          erfasst_von: string | null
          id: string
          mietvertrag_id: string
          monat: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          betrag: number
          created_at?: string
          erfasst_von?: string | null
          id?: string
          mietvertrag_id: string
          monat: string
          updated_at?: string
        }
        Update: {
          betrag?: number
          created_at?: string
          erfasst_von?: string | null
          id?: string
          mietvertrag_id?: string
          monat?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "betriebskosten_vorauszahlung_monate_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      bewerbung_blacklist: {
        Row: {
          created_at: string
          email: string | null
          grund: string | null
          id: string
          name: string
          notizen: string | null
          telefon: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          grund?: string | null
          id?: string
          name: string
          notizen?: string | null
          telefon?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string | null
          grund?: string | null
          id?: string
          name?: string
          notizen?: string | null
          telefon?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      briefunterzeichner: {
        Row: {
          created_at: string
          email: string
          funktion: string
          id: string
          kontaktname: string
          telefon: string
          unterschrift: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          funktion: string
          id?: string
          kontaktname: string
          telefon: string
          unterschrift: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          funktion?: string
          id?: string
          kontaktname?: string
          telefon?: string
          unterschrift?: string
          updated_at?: string
        }
        Relationships: []
      }
      csv_uploads: {
        Row: {
          abgeschlossen_am: string | null
          anzahl_abweichend: number | null
          anzahl_datensaetze: number | null
          anzahl_fehler: number | null
          anzahl_neu: number | null
          anzahl_unsicher: number | null
          anzahl_vorhanden: number | null
          datei_sha256: string | null
          dateigroe_bytes: number | null
          dateiname: string
          erstellt_am: string | null
          hochgeladen_am: string | null
          hochgeladen_von: string | null
          id: string
          protokoll: Json | null
          status: string | null
          zeilen_datei: number | null
          zeilen_uebersprungen: number | null
          zeitraum_bis: string | null
          zeitraum_von: string | null
        }
        ComputedFields: never
        Insert: {
          abgeschlossen_am?: string | null
          anzahl_abweichend?: number | null
          anzahl_datensaetze?: number | null
          anzahl_fehler?: number | null
          anzahl_neu?: number | null
          anzahl_unsicher?: number | null
          anzahl_vorhanden?: number | null
          datei_sha256?: string | null
          dateigroe_bytes?: number | null
          dateiname: string
          erstellt_am?: string | null
          hochgeladen_am?: string | null
          hochgeladen_von?: string | null
          id?: string
          protokoll?: Json | null
          status?: string | null
          zeilen_datei?: number | null
          zeilen_uebersprungen?: number | null
          zeitraum_bis?: string | null
          zeitraum_von?: string | null
        }
        Update: {
          abgeschlossen_am?: string | null
          anzahl_abweichend?: number | null
          anzahl_datensaetze?: number | null
          anzahl_fehler?: number | null
          anzahl_neu?: number | null
          anzahl_unsicher?: number | null
          anzahl_vorhanden?: number | null
          datei_sha256?: string | null
          dateigroe_bytes?: number | null
          dateiname?: string
          erstellt_am?: string | null
          hochgeladen_am?: string | null
          hochgeladen_von?: string | null
          id?: string
          protokoll?: Json | null
          status?: string | null
          zeilen_datei?: number | null
          zeilen_uebersprungen?: number | null
          zeitraum_bis?: string | null
          zeitraum_von?: string | null
        }
        Relationships: []
      }
      darlehen: {
        Row: {
          aktualisiert_am: string | null
          bank: string | null
          bezeichnung: string
          darlehensbetrag: number
          ende_datum: string | null
          erstellt_am: string | null
          id: string
          kontonummer: string | null
          monatliche_rate: number | null
          notizen: string | null
          restschuld: number | null
          restschuld_stichtag: string | null
          start_datum: string | null
          tilgungssatz_prozent: number | null
          zinssatz_prozent: number | null
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string | null
          bank?: string | null
          bezeichnung: string
          darlehensbetrag?: number
          ende_datum?: string | null
          erstellt_am?: string | null
          id?: string
          kontonummer?: string | null
          monatliche_rate?: number | null
          notizen?: string | null
          restschuld?: number | null
          restschuld_stichtag?: string | null
          start_datum?: string | null
          tilgungssatz_prozent?: number | null
          zinssatz_prozent?: number | null
        }
        Update: {
          aktualisiert_am?: string | null
          bank?: string | null
          bezeichnung?: string
          darlehensbetrag?: number
          ende_datum?: string | null
          erstellt_am?: string | null
          id?: string
          kontonummer?: string | null
          monatliche_rate?: number | null
          notizen?: string | null
          restschuld?: number | null
          restschuld_stichtag?: string | null
          start_datum?: string | null
          tilgungssatz_prozent?: number | null
          zinssatz_prozent?: number | null
        }
        Relationships: []
      }
      darlehen_immobilien: {
        Row: {
          darlehen_id: string
          erstellt_am: string | null
          id: string
          immobilie_id: string
        }
        ComputedFields: never
        Insert: {
          darlehen_id: string
          erstellt_am?: string | null
          id?: string
          immobilie_id: string
        }
        Update: {
          darlehen_id?: string
          erstellt_am?: string | null
          id?: string
          immobilie_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "darlehen_immobilien_darlehen_id_fkey"
            columns: ["darlehen_id"]
            isOneToOne: false
            referencedRelation: "darlehen"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "darlehen_immobilien_immobilie_id_fkey"
            columns: ["immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
        ]
      }
      darlehen_zahlungen: {
        Row: {
          betrag: number
          buchungsdatum: string
          darlehen_id: string
          erstellt_am: string | null
          id: string
          notizen: string | null
          restschuld_danach: number | null
          tilgungsanteil: number | null
          zahlung_id: string | null
          zahlung_ref_id: string | null
          zinsanteil: number | null
        }
        ComputedFields: never
        Insert: {
          betrag?: number
          buchungsdatum: string
          darlehen_id: string
          erstellt_am?: string | null
          id?: string
          notizen?: string | null
          restschuld_danach?: number | null
          tilgungsanteil?: number | null
          zahlung_id?: string | null
          zahlung_ref_id?: string | null
          zinsanteil?: number | null
        }
        Update: {
          betrag?: number
          buchungsdatum?: string
          darlehen_id?: string
          erstellt_am?: string | null
          id?: string
          notizen?: string | null
          restschuld_danach?: number | null
          tilgungsanteil?: number | null
          zahlung_id?: string | null
          zahlung_ref_id?: string | null
          zinsanteil?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "darlehen_zahlungen_darlehen_id_fkey"
            columns: ["darlehen_id"]
            isOneToOne: false
            referencedRelation: "darlehen"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "darlehen_zahlungen_zahlung_id_fkey"
            columns: ["zahlung_id"]
            isOneToOne: false
            referencedRelation: "zahlungen"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "darlehen_zahlungen_zahlung_ref_id_fkey"
            columns: ["zahlung_ref_id"]
            isOneToOne: false
            referencedRelation: "zahlungen"
            referencedColumns: ["id"]
          },
        ]
      }
      dev_ticket_erwaehnungen: {
        Row: {
          benutzer_id: string
          erstellt_am: string
          id: string
          ticket_id: string
        }
        ComputedFields: never
        Insert: {
          benutzer_id: string
          erstellt_am?: string
          id?: string
          ticket_id: string
        }
        Update: {
          benutzer_id?: string
          erstellt_am?: string
          id?: string
          ticket_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "dev_ticket_erwaehnungen_benutzer_id_fkey"
            columns: ["benutzer_id"]
            isOneToOne: false
            referencedRelation: "app_benutzer"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dev_ticket_erwaehnungen_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "dev_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      dev_ticket_kommentare: {
        Row: {
          erstellt_am: string
          erstellt_von: string | null
          id: string
          kommentar: string
          ticket_id: string
          verfasser_id: string | null
        }
        ComputedFields: never
        Insert: {
          erstellt_am?: string
          erstellt_von?: string | null
          id?: string
          kommentar: string
          ticket_id: string
          verfasser_id?: string | null
        }
        Update: {
          erstellt_am?: string
          erstellt_von?: string | null
          id?: string
          kommentar?: string
          ticket_id?: string
          verfasser_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dev_ticket_kommentare_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "dev_tickets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dev_ticket_kommentare_verfasser_id_fkey"
            columns: ["verfasser_id"]
            isOneToOne: false
            referencedRelation: "app_benutzer"
            referencedColumns: ["id"]
          },
        ]
      }
      dev_tickets: {
        Row: {
          aktualisiert_am: string
          beschreibung: string | null
          erledigt_am: string | null
          erstellt_am: string
          erstellt_von: string | null
          id: string
          kurzbeschreibung: string | null
          melder_id: string | null
          prioritaet: string
          quelle: string
          screenshot_pfade: string[]
          seiten_pfad: string | null
          seiten_titel: string | null
          sort_order: number
          status: string
          technischer_kontext: Json | null
          titel: string
          typ: string
          verantwortlich_id: string | null
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string
          beschreibung?: string | null
          erledigt_am?: string | null
          erstellt_am?: string
          erstellt_von?: string | null
          id?: string
          kurzbeschreibung?: string | null
          melder_id?: string | null
          prioritaet?: string
          quelle?: string
          screenshot_pfade?: string[]
          seiten_pfad?: string | null
          seiten_titel?: string | null
          sort_order?: number
          status?: string
          technischer_kontext?: Json | null
          titel: string
          typ?: string
          verantwortlich_id?: string | null
        }
        Update: {
          aktualisiert_am?: string
          beschreibung?: string | null
          erledigt_am?: string | null
          erstellt_am?: string
          erstellt_von?: string | null
          id?: string
          kurzbeschreibung?: string | null
          melder_id?: string | null
          prioritaet?: string
          quelle?: string
          screenshot_pfade?: string[]
          seiten_pfad?: string | null
          seiten_titel?: string | null
          sort_order?: number
          status?: string
          technischer_kontext?: Json | null
          titel?: string
          typ?: string
          verantwortlich_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dev_tickets_melder_id_fkey"
            columns: ["melder_id"]
            isOneToOne: false
            referencedRelation: "app_benutzer"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dev_tickets_verantwortlich_id_fkey"
            columns: ["verantwortlich_id"]
            isOneToOne: false
            referencedRelation: "app_benutzer"
            referencedColumns: ["id"]
          },
        ]
      }
      dokumente: {
        Row: {
          dateityp: string | null
          dokumentart: string | null
          eingeordnet_als: string | null
          einheit_id: string | null
          erstellt_von: string | null
          geloescht: boolean
          groesse_bytes: number | null
          hochgeladen_am: string | null
          id: string
          immobilie_id: string | null
          kanal: string | null
          kategorie: Database["public"]["Enums"]["kategorie"] | null
          mieter_id: string | null
          mietvertrag_id: string | null
          pfad: string | null
          sha256: string | null
          titel: string | null
        }
        ComputedFields: never
        Insert: {
          dateityp?: string | null
          dokumentart?: string | null
          eingeordnet_als?: string | null
          einheit_id?: string | null
          erstellt_von?: string | null
          geloescht?: boolean
          groesse_bytes?: number | null
          hochgeladen_am?: string | null
          id?: string
          immobilie_id?: string | null
          kanal?: string | null
          kategorie?: Database["public"]["Enums"]["kategorie"] | null
          mieter_id?: string | null
          mietvertrag_id?: string | null
          pfad?: string | null
          sha256?: string | null
          titel?: string | null
        }
        Update: {
          dateityp?: string | null
          dokumentart?: string | null
          eingeordnet_als?: string | null
          einheit_id?: string | null
          erstellt_von?: string | null
          geloescht?: boolean
          groesse_bytes?: number | null
          hochgeladen_am?: string | null
          id?: string
          immobilie_id?: string | null
          kanal?: string | null
          kategorie?: Database["public"]["Enums"]["kategorie"] | null
          mieter_id?: string | null
          mietvertrag_id?: string | null
          pfad?: string | null
          sha256?: string | null
          titel?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dokumente_eingeordnet_als_fkey"
            columns: ["eingeordnet_als"]
            isOneToOne: false
            referencedRelation: "dokumente"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dokumente_einheit_id_fkey"
            columns: ["einheit_id"]
            isOneToOne: false
            referencedRelation: "einheiten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dokumente_immobilie_id_fkey"
            columns: ["immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dokumente_mieter_id_fkey"
            columns: ["mieter_id"]
            isOneToOne: false
            referencedRelation: "mieter"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dokumente_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      einheiten: {
        Row: {
          aktualisiert_am: string | null
          anzahl_zimmer: number | null
          ausstattung: string | null
          bezeichnung: string | null
          einbaukueche: boolean
          einheitentyp: Database["public"]["Enums"]["einheitentyp"] | null
          erstellt_am: string | null
          etage: string | null
          gas_stand_aktuell: number | null
          gas_stand_datum: string | null
          gas_zaehler: string | null
          id: string
          immobilie_id: string | null
          kaltwasser_stand_aktuell: number | null
          kaltwasser_stand_datum: string | null
          kaltwasser_zaehler: string | null
          nebenraeume: string | null
          qm: number | null
          raeume: NonNullable<Json>
          soll_miete: number | null
          strom_stand_aktuell: number | null
          strom_stand_datum: string | null
          strom_zaehler: string | null
          verteilerschluessel_art: string | null
          verteilerschluessel_wert: number | null
          warmwasser_stand_aktuell: number | null
          warmwasser_stand_datum: string | null
          warmwasser_zaehler: string | null
          zaehler: number | null
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string | null
          anzahl_zimmer?: number | null
          ausstattung?: string | null
          bezeichnung?: string | null
          einbaukueche?: boolean
          einheitentyp?: Database["public"]["Enums"]["einheitentyp"] | null
          erstellt_am?: string | null
          etage?: string | null
          gas_stand_aktuell?: number | null
          gas_stand_datum?: string | null
          gas_zaehler?: string | null
          id?: string
          immobilie_id?: string | null
          kaltwasser_stand_aktuell?: number | null
          kaltwasser_stand_datum?: string | null
          kaltwasser_zaehler?: string | null
          nebenraeume?: string | null
          qm?: number | null
          raeume?: NonNullable<Json>
          soll_miete?: number | null
          strom_stand_aktuell?: number | null
          strom_stand_datum?: string | null
          strom_zaehler?: string | null
          verteilerschluessel_art?: string | null
          verteilerschluessel_wert?: number | null
          warmwasser_stand_aktuell?: number | null
          warmwasser_stand_datum?: string | null
          warmwasser_zaehler?: string | null
          zaehler?: number | null
        }
        Update: {
          aktualisiert_am?: string | null
          anzahl_zimmer?: number | null
          ausstattung?: string | null
          bezeichnung?: string | null
          einbaukueche?: boolean
          einheitentyp?: Database["public"]["Enums"]["einheitentyp"] | null
          erstellt_am?: string | null
          etage?: string | null
          gas_stand_aktuell?: number | null
          gas_stand_datum?: string | null
          gas_zaehler?: string | null
          id?: string
          immobilie_id?: string | null
          kaltwasser_stand_aktuell?: number | null
          kaltwasser_stand_datum?: string | null
          kaltwasser_zaehler?: string | null
          nebenraeume?: string | null
          qm?: number | null
          raeume?: NonNullable<Json>
          soll_miete?: number | null
          strom_stand_aktuell?: number | null
          strom_stand_datum?: string | null
          strom_zaehler?: string | null
          verteilerschluessel_art?: string | null
          verteilerschluessel_wert?: number | null
          warmwasser_stand_aktuell?: number | null
          warmwasser_stand_datum?: string | null
          warmwasser_zaehler?: string | null
          zaehler?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "einheiten_immobilie_id_fkey"
            columns: ["immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
        ]
      }
      immobilien: {
        Row: {
          adresse: string
          aktualisiert_am: string | null
          allgemein_gas_datum: string | null
          allgemein_gas_datum_2: string | null
          allgemein_gas_stand: number | null
          allgemein_gas_stand_2: number | null
          allgemein_gas_zaehler: string | null
          allgemein_gas_zaehler_2: string | null
          allgemein_strom_datum: string | null
          allgemein_strom_datum_2: string | null
          allgemein_strom_stand: number | null
          allgemein_strom_stand_2: number | null
          allgemein_strom_zaehler: string | null
          allgemein_strom_zaehler_2: string | null
          allgemein_wasser_datum: string | null
          allgemein_wasser_datum_2: string | null
          allgemein_wasser_stand: number | null
          allgemein_wasser_stand_2: number | null
          allgemein_wasser_zaehler: string | null
          allgemein_wasser_zaehler_2: string | null
          Annuität: number | null
          baujahr: number | null
          beschreibung: string | null
          einheiten_anzahl: number
          energie_kennwert: number | null
          energieausweis_ausgestellt_am: string | null
          energieausweis_gueltig_bis: string | null
          energieausweis_typ:
            | Database["public"]["Enums"]["energieausweis_typ"]
            | null
          energieeffizienzklasse: string | null
          energietraeger: string | null
          erstellt_am: string | null
          gemeinschaftseinrichtungen: string[] | null
          gesamtwohnflaeche: number | null
          hat_gas: boolean
          hat_strom: boolean
          hat_wasser: boolean
          hausanschluss_zweiter_zaehler: string[]
          hausnummer: string | null
          heizkosten_schluessel: string
          heizungsart: string | null
          id: string
          ist_angespannt: boolean
          kaufpreis: number | null
          "Kontonr.": string | null
          marktwert: number | null
          name: string
          objekttyp: Database["public"]["Enums"]["objekttyp"] | null
          ort: string | null
          ortsteil: string | null
          plz: string | null
          restschuld: number | null
          schliessanlage_art:
            | Database["public"]["Enums"]["schliessanlage_art"]
            | null
          strasse: string | null
          vermieter_id: string | null
          versorger_gas_email: string | null
          versorger_gas_name: string | null
          versorger_strom_email: string | null
          versorger_strom_name: string | null
          versorger_wasser_email: string | null
          versorger_wasser_name: string | null
          warmwasser: string | null
          zaehlerarten_einheiten: string[]
        }
        ComputedFields: never
        Insert: {
          adresse: string
          aktualisiert_am?: string | null
          allgemein_gas_datum?: string | null
          allgemein_gas_datum_2?: string | null
          allgemein_gas_stand?: number | null
          allgemein_gas_stand_2?: number | null
          allgemein_gas_zaehler?: string | null
          allgemein_gas_zaehler_2?: string | null
          allgemein_strom_datum?: string | null
          allgemein_strom_datum_2?: string | null
          allgemein_strom_stand?: number | null
          allgemein_strom_stand_2?: number | null
          allgemein_strom_zaehler?: string | null
          allgemein_strom_zaehler_2?: string | null
          allgemein_wasser_datum?: string | null
          allgemein_wasser_datum_2?: string | null
          allgemein_wasser_stand?: number | null
          allgemein_wasser_stand_2?: number | null
          allgemein_wasser_zaehler?: string | null
          allgemein_wasser_zaehler_2?: string | null
          Annuität?: number | null
          baujahr?: number | null
          beschreibung?: string | null
          einheiten_anzahl: number
          energie_kennwert?: number | null
          energieausweis_ausgestellt_am?: string | null
          energieausweis_gueltig_bis?: string | null
          energieausweis_typ?:
            | Database["public"]["Enums"]["energieausweis_typ"]
            | null
          energieeffizienzklasse?: string | null
          energietraeger?: string | null
          erstellt_am?: string | null
          gemeinschaftseinrichtungen?: string[] | null
          gesamtwohnflaeche?: number | null
          hat_gas?: boolean
          hat_strom?: boolean
          hat_wasser?: boolean
          hausanschluss_zweiter_zaehler?: string[]
          hausnummer?: string | null
          heizkosten_schluessel?: string
          heizungsart?: string | null
          id?: string
          ist_angespannt?: boolean
          kaufpreis?: number | null
          "Kontonr."?: string | null
          marktwert?: number | null
          name: string
          objekttyp?: Database["public"]["Enums"]["objekttyp"] | null
          ort?: string | null
          ortsteil?: string | null
          plz?: string | null
          restschuld?: number | null
          schliessanlage_art?:
            | Database["public"]["Enums"]["schliessanlage_art"]
            | null
          strasse?: string | null
          vermieter_id?: string | null
          versorger_gas_email?: string | null
          versorger_gas_name?: string | null
          versorger_strom_email?: string | null
          versorger_strom_name?: string | null
          versorger_wasser_email?: string | null
          versorger_wasser_name?: string | null
          warmwasser?: string | null
          zaehlerarten_einheiten?: string[]
        }
        Update: {
          adresse?: string
          aktualisiert_am?: string | null
          allgemein_gas_datum?: string | null
          allgemein_gas_datum_2?: string | null
          allgemein_gas_stand?: number | null
          allgemein_gas_stand_2?: number | null
          allgemein_gas_zaehler?: string | null
          allgemein_gas_zaehler_2?: string | null
          allgemein_strom_datum?: string | null
          allgemein_strom_datum_2?: string | null
          allgemein_strom_stand?: number | null
          allgemein_strom_stand_2?: number | null
          allgemein_strom_zaehler?: string | null
          allgemein_strom_zaehler_2?: string | null
          allgemein_wasser_datum?: string | null
          allgemein_wasser_datum_2?: string | null
          allgemein_wasser_stand?: number | null
          allgemein_wasser_stand_2?: number | null
          allgemein_wasser_zaehler?: string | null
          allgemein_wasser_zaehler_2?: string | null
          Annuität?: number | null
          baujahr?: number | null
          beschreibung?: string | null
          einheiten_anzahl?: number
          energie_kennwert?: number | null
          energieausweis_ausgestellt_am?: string | null
          energieausweis_gueltig_bis?: string | null
          energieausweis_typ?:
            | Database["public"]["Enums"]["energieausweis_typ"]
            | null
          energieeffizienzklasse?: string | null
          energietraeger?: string | null
          erstellt_am?: string | null
          gemeinschaftseinrichtungen?: string[] | null
          gesamtwohnflaeche?: number | null
          hat_gas?: boolean
          hat_strom?: boolean
          hat_wasser?: boolean
          hausanschluss_zweiter_zaehler?: string[]
          hausnummer?: string | null
          heizkosten_schluessel?: string
          heizungsart?: string | null
          id?: string
          ist_angespannt?: boolean
          kaufpreis?: number | null
          "Kontonr."?: string | null
          marktwert?: number | null
          name?: string
          objekttyp?: Database["public"]["Enums"]["objekttyp"] | null
          ort?: string | null
          ortsteil?: string | null
          plz?: string | null
          restschuld?: number | null
          schliessanlage_art?:
            | Database["public"]["Enums"]["schliessanlage_art"]
            | null
          strasse?: string | null
          vermieter_id?: string | null
          versorger_gas_email?: string | null
          versorger_gas_name?: string | null
          versorger_strom_email?: string | null
          versorger_strom_name?: string | null
          versorger_wasser_email?: string | null
          versorger_wasser_name?: string | null
          warmwasser?: string | null
          zaehlerarten_einheiten?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "immobilien_vermieter_id_fkey"
            columns: ["vermieter_id"]
            isOneToOne: false
            referencedRelation: "vermieter"
            referencedColumns: ["id"]
          },
        ]
      }
      ki_rechte: {
        Row: {
          created_at: string
          erteilt_von: string | null
          id: string
          recht: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          erteilt_von?: string | null
          id?: string
          recht: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          erteilt_von?: string | null
          id?: string
          recht?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      kostenposition_anteile: {
        Row: {
          anteil_betrag: number
          anteil_prozent: number
          bezugsgroesse_einheit: number | null
          bezugsgroesse_gesamt: number | null
          einheit_id: string
          erstellt_am: string | null
          id: string
          kostenposition_id: string
          verteilerschluessel_art: string
          zeitanteil_faktor: number | null
          zeitraum_bis: string | null
          zeitraum_von: string | null
        }
        ComputedFields: never
        Insert: {
          anteil_betrag: number
          anteil_prozent: number
          bezugsgroesse_einheit?: number | null
          bezugsgroesse_gesamt?: number | null
          einheit_id: string
          erstellt_am?: string | null
          id?: string
          kostenposition_id: string
          verteilerschluessel_art: string
          zeitanteil_faktor?: number | null
          zeitraum_bis?: string | null
          zeitraum_von?: string | null
        }
        Update: {
          anteil_betrag?: number
          anteil_prozent?: number
          bezugsgroesse_einheit?: number | null
          bezugsgroesse_gesamt?: number | null
          einheit_id?: string
          erstellt_am?: string | null
          id?: string
          kostenposition_id?: string
          verteilerschluessel_art?: string
          zeitanteil_faktor?: number | null
          zeitraum_bis?: string | null
          zeitraum_von?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "kostenposition_anteile_einheit_id_fkey"
            columns: ["einheit_id"]
            isOneToOne: false
            referencedRelation: "einheiten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kostenposition_anteile_kostenposition_id_fkey"
            columns: ["kostenposition_id"]
            isOneToOne: false
            referencedRelation: "kostenpositionen"
            referencedColumns: ["id"]
          },
        ]
      }
      kostenpositionen: {
        Row: {
          aktualisiert_am: string | null
          bezeichnung: string | null
          erstellt_am: string | null
          erstellt_von: string | null
          gesamtbetrag: number
          id: string
          immobilie_id: string
          ist_umlagefaehig: boolean
          nebenkostenart_id: string | null
          quelle: string
          zahlung_id: string | null
          zeitraum_bis: string
          zeitraum_von: string
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string | null
          bezeichnung?: string | null
          erstellt_am?: string | null
          erstellt_von?: string | null
          gesamtbetrag: number
          id?: string
          immobilie_id: string
          ist_umlagefaehig?: boolean
          nebenkostenart_id?: string | null
          quelle?: string
          zahlung_id?: string | null
          zeitraum_bis: string
          zeitraum_von: string
        }
        Update: {
          aktualisiert_am?: string | null
          bezeichnung?: string | null
          erstellt_am?: string | null
          erstellt_von?: string | null
          gesamtbetrag?: number
          id?: string
          immobilie_id?: string
          ist_umlagefaehig?: boolean
          nebenkostenart_id?: string | null
          quelle?: string
          zahlung_id?: string | null
          zeitraum_bis?: string
          zeitraum_von?: string
        }
        Relationships: [
          {
            foreignKeyName: "kostenpositionen_immobilie_id_fkey"
            columns: ["immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kostenpositionen_nebenkostenart_id_fkey"
            columns: ["nebenkostenart_id"]
            isOneToOne: false
            referencedRelation: "nebenkostenarten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kostenpositionen_zahlung_id_fkey"
            columns: ["zahlung_id"]
            isOneToOne: false
            referencedRelation: "zahlungen"
            referencedColumns: ["id"]
          },
        ]
      }
      mahnstufe_backup_20260812: {
        Row: {
          created_at: string
          letzte_mahnung_am: string | null
          mahnstufe: number | null
          mietvertrag_id: string
          naechste_mahnung_am: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          letzte_mahnung_am?: string | null
          mahnstufe?: number | null
          mietvertrag_id: string
          naechste_mahnung_am?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          letzte_mahnung_am?: string | null
          mahnstufe?: number | null
          mietvertrag_id?: string
          naechste_mahnung_am?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      mahnung_versand: {
        Row: {
          aktualisiert_am: string
          betraege: Json | null
          dokument_pfad: string | null
          erstellt_am: string
          erstellt_von: string | null
          herkunft: string
          id: string
          kuendigung: Json | null
          mail_id: string | null
          mietvertrag_id: string
          sendungsnummer: string | null
          status: string
          stufe: number
          versandart: string | null
          versendet_am: string | null
          von_hand_bestaetigt: boolean
          zahlungsfrist: string | null
          zugang_am: string | null
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string
          betraege?: Json | null
          dokument_pfad?: string | null
          erstellt_am?: string
          erstellt_von?: string | null
          herkunft?: string
          id?: string
          kuendigung?: Json | null
          mail_id?: string | null
          mietvertrag_id: string
          sendungsnummer?: string | null
          status?: string
          stufe: number
          versandart?: string | null
          versendet_am?: string | null
          von_hand_bestaetigt?: boolean
          zahlungsfrist?: string | null
          zugang_am?: string | null
        }
        Update: {
          aktualisiert_am?: string
          betraege?: Json | null
          dokument_pfad?: string | null
          erstellt_am?: string
          erstellt_von?: string | null
          herkunft?: string
          id?: string
          kuendigung?: Json | null
          mail_id?: string | null
          mietvertrag_id?: string
          sendungsnummer?: string | null
          status?: string
          stufe?: number
          versandart?: string | null
          versendet_am?: string | null
          von_hand_bestaetigt?: boolean
          zahlungsfrist?: string | null
          zugang_am?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mahnung_versand_mail_id_fkey"
            columns: ["mail_id"]
            isOneToOne: false
            referencedRelation: "mails"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mahnung_versand_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      mails: {
        Row: {
          anhang_name: string | null
          anhang_pfad: string | null
          betreff: string
          empfaenger: string[]
          erstellt_am: string
          erstellt_von: string | null
          fehler: string | null
          gesendet_am: string | null
          html: string | null
          id: string
          immobilie_id: string | null
          kopie: string[]
          mietvertrag_id: string | null
          nutzlast: Json | null
          status: string
          text: string
          typ: string
        }
        ComputedFields: never
        Insert: {
          anhang_name?: string | null
          anhang_pfad?: string | null
          betreff: string
          empfaenger?: string[]
          erstellt_am?: string
          erstellt_von?: string | null
          fehler?: string | null
          gesendet_am?: string | null
          html?: string | null
          id?: string
          immobilie_id?: string | null
          kopie?: string[]
          mietvertrag_id?: string | null
          nutzlast?: Json | null
          status?: string
          text?: string
          typ: string
        }
        Update: {
          anhang_name?: string | null
          anhang_pfad?: string | null
          betreff?: string
          empfaenger?: string[]
          erstellt_am?: string
          erstellt_von?: string | null
          fehler?: string | null
          gesendet_am?: string | null
          html?: string | null
          id?: string
          immobilie_id?: string | null
          kopie?: string[]
          mietvertrag_id?: string | null
          nutzlast?: Json | null
          status?: string
          text?: string
          typ?: string
        }
        Relationships: [
          {
            foreignKeyName: "mails_immobilie_id_fkey"
            columns: ["immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mails_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      marktdaten: {
        Row: {
          abgerufen_am: string
          created_at: string
          id: string
          quelle: string
          stichtag: string
          typ: string
          wert: number
        }
        ComputedFields: never
        Insert: {
          abgerufen_am?: string
          created_at?: string
          id?: string
          quelle: string
          stichtag: string
          typ: string
          wert: number
        }
        Update: {
          abgerufen_am?: string
          created_at?: string
          id?: string
          quelle?: string
          stichtag?: string
          typ?: string
          wert?: number
        }
        Relationships: []
      }
      mcp_dokument_uploads: {
        Row: {
          abgeschlossen_am: string | null
          als_aktiv: boolean
          bereits_vorhanden: boolean
          beschreibung: string | null
          created_at: string
          dateiname: string
          dokument_id: string | null
          dokumentart: string | null
          einheit_id: string | null
          erstellt_von: string
          groesse_bytes: number
          gueltig_bis: string
          id: string
          immobilie_id: string | null
          kategorie: Database["public"]["Enums"]["kategorie"] | null
          kopie_verwerfen: boolean
          mieter_id: string | null
          mietvertrag_id: string | null
          mime_type: string
          pfad: string
          sha256: string | null
          titel: string
          updated_at: string
          vorlage_id: string | null
          ziel: string
        }
        ComputedFields: never
        Insert: {
          abgeschlossen_am?: string | null
          als_aktiv?: boolean
          bereits_vorhanden?: boolean
          beschreibung?: string | null
          created_at?: string
          dateiname: string
          dokument_id?: string | null
          dokumentart?: string | null
          einheit_id?: string | null
          erstellt_von?: string
          groesse_bytes: number
          gueltig_bis: string
          id?: string
          immobilie_id?: string | null
          kategorie?: Database["public"]["Enums"]["kategorie"] | null
          kopie_verwerfen?: boolean
          mieter_id?: string | null
          mietvertrag_id?: string | null
          mime_type: string
          pfad: string
          sha256?: string | null
          titel: string
          updated_at?: string
          vorlage_id?: string | null
          ziel?: string
        }
        Update: {
          abgeschlossen_am?: string | null
          als_aktiv?: boolean
          bereits_vorhanden?: boolean
          beschreibung?: string | null
          created_at?: string
          dateiname?: string
          dokument_id?: string | null
          dokumentart?: string | null
          einheit_id?: string | null
          erstellt_von?: string
          groesse_bytes?: number
          gueltig_bis?: string
          id?: string
          immobilie_id?: string | null
          kategorie?: Database["public"]["Enums"]["kategorie"] | null
          kopie_verwerfen?: boolean
          mieter_id?: string | null
          mietvertrag_id?: string | null
          mime_type?: string
          pfad?: string
          sha256?: string | null
          titel?: string
          updated_at?: string
          vorlage_id?: string | null
          ziel?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_dokument_uploads_dokument_id_fkey"
            columns: ["dokument_id"]
            isOneToOne: false
            referencedRelation: "dokumente"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_dokument_uploads_einheit_id_fkey"
            columns: ["einheit_id"]
            isOneToOne: false
            referencedRelation: "einheiten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_dokument_uploads_immobilie_id_fkey"
            columns: ["immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_dokument_uploads_mieter_id_fkey"
            columns: ["mieter_id"]
            isOneToOne: false
            referencedRelation: "mieter"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_dokument_uploads_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_dokument_uploads_vorlage_id_fkey"
            columns: ["vorlage_id"]
            isOneToOne: false
            referencedRelation: "vertragsvorlagen"
            referencedColumns: ["id"]
          },
        ]
      }
      mieter: {
        Row: {
          aktualisiert_am: string | null
          anrede: Database["public"]["Enums"]["anrede"] | null
          ausweisnummer: string | null
          erstellt_am: string | null
          firmenname: string | null
          geburtsdatum: string | null
          hauptmail: string | null
          hausnummer: string | null
          id: string
          ist_unternehmen: boolean
          nachname: string | null
          ort: string | null
          plz: string | null
          strasse: string | null
          telnr: string | null
          vertreten_durch: string | null
          vorname: string
          weitere_mails: string | null
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string | null
          anrede?: Database["public"]["Enums"]["anrede"] | null
          ausweisnummer?: string | null
          erstellt_am?: string | null
          firmenname?: string | null
          geburtsdatum?: string | null
          hauptmail?: string | null
          hausnummer?: string | null
          id?: string
          ist_unternehmen?: boolean
          nachname?: string | null
          ort?: string | null
          plz?: string | null
          strasse?: string | null
          telnr?: string | null
          vertreten_durch?: string | null
          vorname: string
          weitere_mails?: string | null
        }
        Update: {
          aktualisiert_am?: string | null
          anrede?: Database["public"]["Enums"]["anrede"] | null
          ausweisnummer?: string | null
          erstellt_am?: string | null
          firmenname?: string | null
          geburtsdatum?: string | null
          hauptmail?: string | null
          hausnummer?: string | null
          id?: string
          ist_unternehmen?: boolean
          nachname?: string | null
          ort?: string | null
          plz?: string | null
          strasse?: string | null
          telnr?: string | null
          vertreten_durch?: string | null
          vorname?: string
          weitere_mails?: string | null
        }
        Relationships: []
      }
      mieter_korrespondenzanschriften: {
        Row: {
          anlass: string
          bemerkung: string | null
          created_at: string
          erstellt_von: string | null
          gueltig_ab: string
          id: string
          kanal: string
          land: string
          mieter_id: string
          mietvertrag_id: string | null
          ort: string
          plz: string | null
          region: string | null
          strasse: string
          updated_at: string
          zusatz: string | null
        }
        ComputedFields: never
        Insert: {
          anlass?: string
          bemerkung?: string | null
          created_at?: string
          erstellt_von?: string | null
          gueltig_ab: string
          id?: string
          kanal?: string
          land?: string
          mieter_id: string
          mietvertrag_id?: string | null
          ort: string
          plz?: string | null
          region?: string | null
          strasse: string
          updated_at?: string
          zusatz?: string | null
        }
        Update: {
          anlass?: string
          bemerkung?: string | null
          created_at?: string
          erstellt_von?: string | null
          gueltig_ab?: string
          id?: string
          kanal?: string
          land?: string
          mieter_id?: string
          mietvertrag_id?: string | null
          ort?: string
          plz?: string | null
          region?: string | null
          strasse?: string
          updated_at?: string
          zusatz?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mieter_korrespondenzanschriften_mieter_id_fkey"
            columns: ["mieter_id"]
            isOneToOne: false
            referencedRelation: "mieter"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mieter_korrespondenzanschriften_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      mieterhoehungen: {
        Row: {
          abgelehnt_am: string | null
          aktualisiert_am: string
          alte_betriebskosten: number
          alte_kaltmiete: number
          begruendung_text: string
          begruendungsart: string
          bemerkung: string | null
          dokument_pfad: string | null
          erstellt_am: string
          erstellt_von: string | null
          id: string
          index_alt_monat: string | null
          index_alt_wert: number | null
          index_neu_monat: string | null
          index_neu_wert: number | null
          mietvertrag_id: string
          neue_betriebskosten: number
          neue_kaltmiete: number
          status: string
          verlangt_am: string
          wirksam_ab: string
          zugestimmt_am: string | null
        }
        ComputedFields: never
        Insert: {
          abgelehnt_am?: string | null
          aktualisiert_am?: string
          alte_betriebskosten?: number
          alte_kaltmiete: number
          begruendung_text: string
          begruendungsart: string
          bemerkung?: string | null
          dokument_pfad?: string | null
          erstellt_am?: string
          erstellt_von?: string | null
          id?: string
          index_alt_monat?: string | null
          index_alt_wert?: number | null
          index_neu_monat?: string | null
          index_neu_wert?: number | null
          mietvertrag_id: string
          neue_betriebskosten?: number
          neue_kaltmiete: number
          status?: string
          verlangt_am?: string
          wirksam_ab: string
          zugestimmt_am?: string | null
        }
        Update: {
          abgelehnt_am?: string | null
          aktualisiert_am?: string
          alte_betriebskosten?: number
          alte_kaltmiete?: number
          begruendung_text?: string
          begruendungsart?: string
          bemerkung?: string | null
          dokument_pfad?: string | null
          erstellt_am?: string
          erstellt_von?: string | null
          id?: string
          index_alt_monat?: string | null
          index_alt_wert?: number | null
          index_neu_monat?: string | null
          index_neu_wert?: number | null
          mietvertrag_id?: string
          neue_betriebskosten?: number
          neue_kaltmiete?: number
          status?: string
          verlangt_am?: string
          wirksam_ab?: string
          zugestimmt_am?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mieterhoehungen_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      mietforderungen: {
        Row: {
          erzeugt_am: string | null
          faellig_seit: string | null
          faelligkeitsdatum: string | null
          id: string
          ist_faellig: boolean | null
          mietvertrag_id: string | null
          ruecklastschrift_am: string | null
          sollbetrag: number | null
          sollmonat: string
          typ: string | null
        }
        ComputedFields: never
        Insert: {
          erzeugt_am?: string | null
          faellig_seit?: string | null
          faelligkeitsdatum?: string | null
          id?: string
          ist_faellig?: boolean | null
          mietvertrag_id?: string | null
          ruecklastschrift_am?: string | null
          sollbetrag?: number | null
          sollmonat: string
          typ?: string | null
        }
        Update: {
          erzeugt_am?: string | null
          faellig_seit?: string | null
          faelligkeitsdatum?: string | null
          id?: string
          ist_faellig?: boolean | null
          mietvertrag_id?: string | null
          ruecklastschrift_am?: string | null
          sollbetrag?: number | null
          sollmonat?: string
          typ?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mietforderungen_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      mietvertrag: {
        Row: {
          aktualisiert_am: string | null
          anzahl_personen: number | null
          bankkonto_mieter: string | null
          bankkonto_mieter_bic: string | null
          bankkonto_mieter_geprueft: boolean
          befristungsgrund:
            | Database["public"]["Enums"]["befristungsgrund"]
            | null
          befristungsgrund_text: string | null
          besichtigt_am: string | null
          betriebskosten: number | null
          betriebskosten_modus: Database["public"]["Enums"]["betriebskosten_modus"]
          betriebskosten_positionen: Json | null
          einheit_id: string
          ende_datum: string | null
          erstellt_am: string | null
          faelligkeit_werktag: number
          gas_auszug: number | null
          gas_einzug: number | null
          heizkosten_vorauszahlung: number | null
          id: string
          index_basis_monat: string | null
          index_basis_wert: number | null
          kaltmiete: number | null
          kaltwasser_auszug: number | null
          kaltwasser_einzug: number | null
          kaution_art: Database["public"]["Enums"]["kaution_art"]
          kaution_betrag: number | null
          kaution_gezahlt_am: string | null
          kaution_ist: number | null
          kaution_ist_grundwert: number | null
          kaution_raten: number
          kaution_status: string | null
          kleinreparatur_einzelgrenze: number
          kleinreparatur_jahresgrenze_prozent: number
          kontoinhaber: string | null
          kuendigungsdatum: string | null
          kuendigungsverzicht_bis: string | null
          lastschrift: boolean
          lastschrift_wartetage: number | null
          letzte_mahnung_am: string | null
          letzte_mieterhoehung_am: string | null
          mahnstufe: number | null
          mietanpassung_art: Database["public"]["Enums"]["mietanpassung_art"]
          mietpreisbremse_auskunft_am: string | null
          mitbenutzung_einrichtungen: string | null
          naechste_mahnung_am: string | null
          neue_anschrift: string | null
          pdf_anlagen: string[]
          raeumungsfrist_bis: string | null
          raumaufstellung: string | null
          ruecklastschrift_gebuehr: number | null
          schliessanlage_art:
            | Database["public"]["Enums"]["schliessanlage_art"]
            | null
          schluessel: NonNullable<Json>
          schoenheitsreparaturen: boolean
          sepa_mandat_datum: string | null
          sepa_mandatsreferenz: string | null
          staffelplan: Json | null
          start_datum: string | null
          status: Database["public"]["Enums"]["mietstatus"] | null
          strom_auszug: number | null
          strom_einzug: number | null
          uebergabe_datum: string | null
          uebergabezustand:
            | Database["public"]["Enums"]["uebergabezustand"]
            | null
          uebergabezustand_text: string | null
          unterschrift_ausstehend: boolean
          unterschrift_ort: string | null
          vertrag_datum: string | null
          vertragsart: Database["public"]["Enums"]["vertragsart"]
          verwendungszweck: string[] | null
          vorlage_version: string | null
          vormiete_bis: string | null
          vormiete_netto: number | null
          vorvertrag_id: string | null
          warmwasser_auszug: number | null
          warmwasser_einzug: number | null
          weitere_bankkonten: string | null
          werte_herkunft: Json | null
          zusatzflaechen: string | null
          zusatzvereinbarungen: string | null
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string | null
          anzahl_personen?: number | null
          bankkonto_mieter?: string | null
          bankkonto_mieter_bic?: string | null
          bankkonto_mieter_geprueft?: boolean
          befristungsgrund?:
            | Database["public"]["Enums"]["befristungsgrund"]
            | null
          befristungsgrund_text?: string | null
          besichtigt_am?: string | null
          betriebskosten?: number | null
          betriebskosten_modus?: Database["public"]["Enums"]["betriebskosten_modus"]
          betriebskosten_positionen?: Json | null
          einheit_id: string
          ende_datum?: string | null
          erstellt_am?: string | null
          faelligkeit_werktag?: number
          gas_auszug?: number | null
          gas_einzug?: number | null
          heizkosten_vorauszahlung?: number | null
          id?: string
          index_basis_monat?: string | null
          index_basis_wert?: number | null
          kaltmiete?: number | null
          kaltwasser_auszug?: number | null
          kaltwasser_einzug?: number | null
          kaution_art?: Database["public"]["Enums"]["kaution_art"]
          kaution_betrag?: number | null
          kaution_gezahlt_am?: string | null
          kaution_ist?: number | null
          kaution_ist_grundwert?: number | null
          kaution_raten?: number
          kaution_status?: string | null
          kleinreparatur_einzelgrenze?: number
          kleinreparatur_jahresgrenze_prozent?: number
          kontoinhaber?: string | null
          kuendigungsdatum?: string | null
          kuendigungsverzicht_bis?: string | null
          lastschrift?: boolean
          lastschrift_wartetage?: number | null
          letzte_mahnung_am?: string | null
          letzte_mieterhoehung_am?: string | null
          mahnstufe?: number | null
          mietanpassung_art?: Database["public"]["Enums"]["mietanpassung_art"]
          mietpreisbremse_auskunft_am?: string | null
          mitbenutzung_einrichtungen?: string | null
          naechste_mahnung_am?: string | null
          neue_anschrift?: string | null
          pdf_anlagen?: string[]
          raeumungsfrist_bis?: string | null
          raumaufstellung?: string | null
          ruecklastschrift_gebuehr?: number | null
          schliessanlage_art?:
            | Database["public"]["Enums"]["schliessanlage_art"]
            | null
          schluessel?: NonNullable<Json>
          schoenheitsreparaturen?: boolean
          sepa_mandat_datum?: string | null
          sepa_mandatsreferenz?: string | null
          staffelplan?: Json | null
          start_datum?: string | null
          status?: Database["public"]["Enums"]["mietstatus"] | null
          strom_auszug?: number | null
          strom_einzug?: number | null
          uebergabe_datum?: string | null
          uebergabezustand?:
            | Database["public"]["Enums"]["uebergabezustand"]
            | null
          uebergabezustand_text?: string | null
          unterschrift_ausstehend?: boolean
          unterschrift_ort?: string | null
          vertrag_datum?: string | null
          vertragsart?: Database["public"]["Enums"]["vertragsart"]
          verwendungszweck?: string[] | null
          vorlage_version?: string | null
          vormiete_bis?: string | null
          vormiete_netto?: number | null
          vorvertrag_id?: string | null
          warmwasser_auszug?: number | null
          warmwasser_einzug?: number | null
          weitere_bankkonten?: string | null
          werte_herkunft?: Json | null
          zusatzflaechen?: string | null
          zusatzvereinbarungen?: string | null
        }
        Update: {
          aktualisiert_am?: string | null
          anzahl_personen?: number | null
          bankkonto_mieter?: string | null
          bankkonto_mieter_bic?: string | null
          bankkonto_mieter_geprueft?: boolean
          befristungsgrund?:
            | Database["public"]["Enums"]["befristungsgrund"]
            | null
          befristungsgrund_text?: string | null
          besichtigt_am?: string | null
          betriebskosten?: number | null
          betriebskosten_modus?: Database["public"]["Enums"]["betriebskosten_modus"]
          betriebskosten_positionen?: Json | null
          einheit_id?: string
          ende_datum?: string | null
          erstellt_am?: string | null
          faelligkeit_werktag?: number
          gas_auszug?: number | null
          gas_einzug?: number | null
          heizkosten_vorauszahlung?: number | null
          id?: string
          index_basis_monat?: string | null
          index_basis_wert?: number | null
          kaltmiete?: number | null
          kaltwasser_auszug?: number | null
          kaltwasser_einzug?: number | null
          kaution_art?: Database["public"]["Enums"]["kaution_art"]
          kaution_betrag?: number | null
          kaution_gezahlt_am?: string | null
          kaution_ist?: number | null
          kaution_ist_grundwert?: number | null
          kaution_raten?: number
          kaution_status?: string | null
          kleinreparatur_einzelgrenze?: number
          kleinreparatur_jahresgrenze_prozent?: number
          kontoinhaber?: string | null
          kuendigungsdatum?: string | null
          kuendigungsverzicht_bis?: string | null
          lastschrift?: boolean
          lastschrift_wartetage?: number | null
          letzte_mahnung_am?: string | null
          letzte_mieterhoehung_am?: string | null
          mahnstufe?: number | null
          mietanpassung_art?: Database["public"]["Enums"]["mietanpassung_art"]
          mietpreisbremse_auskunft_am?: string | null
          mitbenutzung_einrichtungen?: string | null
          naechste_mahnung_am?: string | null
          neue_anschrift?: string | null
          pdf_anlagen?: string[]
          raeumungsfrist_bis?: string | null
          raumaufstellung?: string | null
          ruecklastschrift_gebuehr?: number | null
          schliessanlage_art?:
            | Database["public"]["Enums"]["schliessanlage_art"]
            | null
          schluessel?: NonNullable<Json>
          schoenheitsreparaturen?: boolean
          sepa_mandat_datum?: string | null
          sepa_mandatsreferenz?: string | null
          staffelplan?: Json | null
          start_datum?: string | null
          status?: Database["public"]["Enums"]["mietstatus"] | null
          strom_auszug?: number | null
          strom_einzug?: number | null
          uebergabe_datum?: string | null
          uebergabezustand?:
            | Database["public"]["Enums"]["uebergabezustand"]
            | null
          uebergabezustand_text?: string | null
          unterschrift_ausstehend?: boolean
          unterschrift_ort?: string | null
          vertrag_datum?: string | null
          vertragsart?: Database["public"]["Enums"]["vertragsart"]
          verwendungszweck?: string[] | null
          vorlage_version?: string | null
          vormiete_bis?: string | null
          vormiete_netto?: number | null
          vorvertrag_id?: string | null
          warmwasser_auszug?: number | null
          warmwasser_einzug?: number | null
          weitere_bankkonten?: string | null
          werte_herkunft?: Json | null
          zusatzflaechen?: string | null
          zusatzvereinbarungen?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mietvertraege_einheit_id_fkey"
            columns: ["einheit_id"]
            isOneToOne: false
            referencedRelation: "einheiten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mietvertrag_vorvertrag_id_fkey"
            columns: ["vorvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      mietvertrag_einheiten: {
        Row: {
          bemerkung: string | null
          einheit_id: string
          erstellt_am: string
          id: string
          mietvertrag_id: string
          rolle: Database["public"]["Enums"]["objektrolle"]
          teilmiete: number | null
        }
        ComputedFields: never
        Insert: {
          bemerkung?: string | null
          einheit_id: string
          erstellt_am?: string
          id?: string
          mietvertrag_id: string
          rolle?: Database["public"]["Enums"]["objektrolle"]
          teilmiete?: number | null
        }
        Update: {
          bemerkung?: string | null
          einheit_id?: string
          erstellt_am?: string
          id?: string
          mietvertrag_id?: string
          rolle?: Database["public"]["Enums"]["objektrolle"]
          teilmiete?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "mietvertrag_einheiten_einheit_id_fkey"
            columns: ["einheit_id"]
            isOneToOne: false
            referencedRelation: "einheiten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mietvertrag_einheiten_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      mietvertrag_entwuerfe: {
        Row: {
          aktualisiert_am: string
          dateien: NonNullable<Json>
          daten: NonNullable<Json>
          einheit_id: string
          erstellt_am: string
          erstellt_von: string | null
          herkunft: NonNullable<Json>
          id: string
          personen: NonNullable<Json>
          schritt: string | null
          vorvertrag_id: string | null
          weitester_schritt: string | null
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string
          dateien?: NonNullable<Json>
          daten: NonNullable<Json>
          einheit_id: string
          erstellt_am?: string
          erstellt_von?: string | null
          herkunft?: NonNullable<Json>
          id?: string
          personen?: NonNullable<Json>
          schritt?: string | null
          vorvertrag_id?: string | null
          weitester_schritt?: string | null
        }
        Update: {
          aktualisiert_am?: string
          dateien?: NonNullable<Json>
          daten?: NonNullable<Json>
          einheit_id?: string
          erstellt_am?: string
          erstellt_von?: string | null
          herkunft?: NonNullable<Json>
          id?: string
          personen?: NonNullable<Json>
          schritt?: string | null
          vorvertrag_id?: string | null
          weitester_schritt?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mietvertrag_entwuerfe_einheit_id_fkey"
            columns: ["einheit_id"]
            isOneToOne: false
            referencedRelation: "einheiten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mietvertrag_entwuerfe_vorvertrag_id_fkey"
            columns: ["vorvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      mietvertrag_gerueste: {
        Row: {
          aktiviert_am: string | null
          aktiviert_von: string | null
          basis_version: number | null
          created_at: string
          erstellt_von: string | null
          id: string
          inhalt: NonNullable<Json>
          kanal: string
          notiz: string | null
          status: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          aktiviert_am?: string | null
          aktiviert_von?: string | null
          basis_version?: number | null
          created_at?: string
          erstellt_von?: string | null
          id?: string
          inhalt: NonNullable<Json>
          kanal?: string
          notiz?: string | null
          status?: string
          updated_at?: string
          version: number
        }
        Update: {
          aktiviert_am?: string | null
          aktiviert_von?: string | null
          basis_version?: number | null
          created_at?: string
          erstellt_von?: string | null
          id?: string
          inhalt?: NonNullable<Json>
          kanal?: string
          notiz?: string | null
          status?: string
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      mietvertrag_mieter: {
        Row: {
          mieter_id: string
          mietvertrag_id: string
          position: number
          rolle: Database["public"]["Enums"]["mieterrolle"]
        }
        ComputedFields: never
        Insert: {
          mieter_id: string
          mietvertrag_id: string
          position?: number
          rolle?: Database["public"]["Enums"]["mieterrolle"]
        }
        Update: {
          mieter_id?: string
          mietvertrag_id?: string
          position?: number
          rolle?: Database["public"]["Enums"]["mieterrolle"]
        }
        Relationships: [
          {
            foreignKeyName: "mietvertrag_mieter_mieter_id_fkey"
            columns: ["mieter_id"]
            isOneToOne: false
            referencedRelation: "mieter"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mietvertrag_mieter_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      n8n_chat_histories: {
        Row: {
          id: number
          message: NonNullable<Json>
          session_id: string
        }
        ComputedFields: never
        Insert: {
          id?: number
          message: NonNullable<Json>
          session_id: string
        }
        Update: {
          id?: number
          message?: NonNullable<Json>
          session_id?: string
        }
        Relationships: []
      }
      nebenkosten_abrechnungen: {
        Row: {
          abrechnungsjahr: number
          aktualisiert_am: string | null
          erstellt_am: string | null
          erstellt_von: string | null
          erstmals_mitgeteilt_am: string | null
          fristgerechter_saldo: number | null
          id: string
          kosten_gesamt: number
          mietvertrag_id: string
          pdf_erstellt_am: string | null
          post_zugestellt_am: string | null
          saldo: number
          versandt_am: string | null
          versandt_an: string | null
          vorauszahlungen: number
        }
        ComputedFields: never
        Insert: {
          abrechnungsjahr: number
          aktualisiert_am?: string | null
          erstellt_am?: string | null
          erstellt_von?: string | null
          erstmals_mitgeteilt_am?: string | null
          fristgerechter_saldo?: number | null
          id?: string
          kosten_gesamt: number
          mietvertrag_id: string
          pdf_erstellt_am?: string | null
          post_zugestellt_am?: string | null
          saldo: number
          versandt_am?: string | null
          versandt_an?: string | null
          vorauszahlungen: number
        }
        Update: {
          abrechnungsjahr?: number
          aktualisiert_am?: string | null
          erstellt_am?: string | null
          erstellt_von?: string | null
          erstmals_mitgeteilt_am?: string | null
          fristgerechter_saldo?: number | null
          id?: string
          kosten_gesamt?: number
          mietvertrag_id?: string
          pdf_erstellt_am?: string | null
          post_zugestellt_am?: string | null
          saldo?: number
          versandt_am?: string | null
          versandt_an?: string | null
          vorauszahlungen?: number
        }
        Relationships: [
          {
            foreignKeyName: "nebenkosten_abrechnungen_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      nebenkosten_anteile: {
        Row: {
          aktualisiert_am: string | null
          anteil_wert: number | null
          einheit_id: string
          erstellt_am: string | null
          id: string
          nebenkostenart_id: string
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string | null
          anteil_wert?: number | null
          einheit_id: string
          erstellt_am?: string | null
          id?: string
          nebenkostenart_id: string
        }
        Update: {
          aktualisiert_am?: string | null
          anteil_wert?: number | null
          einheit_id?: string
          erstellt_am?: string | null
          id?: string
          nebenkostenart_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "nebenkosten_anteile_einheit_id_fkey"
            columns: ["einheit_id"]
            isOneToOne: false
            referencedRelation: "einheiten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "nebenkosten_anteile_nebenkostenart_id_fkey"
            columns: ["nebenkostenart_id"]
            isOneToOne: false
            referencedRelation: "nebenkostenarten"
            referencedColumns: ["id"]
          },
        ]
      }
      nebenkosten_klassifizierungen: {
        Row: {
          bestaetigt: boolean
          bestaetigt_am: string | null
          category: string
          confidence: string
          id: string
          is_betriebskosten: boolean
          klassifiziert_am: string
          reasoning: string | null
          suggested_immobilie_id: string | null
          uebersprungen: boolean
          zahlung_id: string
        }
        ComputedFields: never
        Insert: {
          bestaetigt?: boolean
          bestaetigt_am?: string | null
          category: string
          confidence: string
          id?: string
          is_betriebskosten?: boolean
          klassifiziert_am?: string
          reasoning?: string | null
          suggested_immobilie_id?: string | null
          uebersprungen?: boolean
          zahlung_id: string
        }
        Update: {
          bestaetigt?: boolean
          bestaetigt_am?: string | null
          category?: string
          confidence?: string
          id?: string
          is_betriebskosten?: boolean
          klassifiziert_am?: string
          reasoning?: string | null
          suggested_immobilie_id?: string | null
          uebersprungen?: boolean
          zahlung_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "nebenkosten_klassifizierungen_suggested_immobilie_id_fkey"
            columns: ["suggested_immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "nebenkosten_klassifizierungen_zahlung_id_fkey"
            columns: ["zahlung_id"]
            isOneToOne: true
            referencedRelation: "zahlungen"
            referencedColumns: ["id"]
          },
        ]
      }
      nebenkosten_verbrauch: {
        Row: {
          abrechnungsjahr: number
          aktualisiert_am: string
          einheit_id: string
          erfasst_von: string | null
          erstellt_am: string
          id: string
          immobilie_id: string
          kategorie: string
          mietvertrag_id: string | null
          verbrauch: number
          zeitraum_bis: string
          zeitraum_von: string
        }
        ComputedFields: never
        Insert: {
          abrechnungsjahr: number
          aktualisiert_am?: string
          einheit_id: string
          erfasst_von?: string | null
          erstellt_am?: string
          id?: string
          immobilie_id: string
          kategorie: string
          mietvertrag_id?: string | null
          verbrauch: number
          zeitraum_bis: string
          zeitraum_von: string
        }
        Update: {
          abrechnungsjahr?: number
          aktualisiert_am?: string
          einheit_id?: string
          erfasst_von?: string | null
          erstellt_am?: string
          id?: string
          immobilie_id?: string
          kategorie?: string
          mietvertrag_id?: string | null
          verbrauch?: number
          zeitraum_bis?: string
          zeitraum_von?: string
        }
        Relationships: [
          {
            foreignKeyName: "nebenkosten_verbrauch_einheit_id_fkey"
            columns: ["einheit_id"]
            isOneToOne: false
            referencedRelation: "einheiten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "nebenkosten_verbrauch_immobilie_id_fkey"
            columns: ["immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "nebenkosten_verbrauch_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      nebenkosten_zahlungen: {
        Row: {
          einheit_id: string | null
          erstellt_am: string | null
          id: string
          nebenkostenart_id: string | null
          verteilung_typ: string
          zahlung_id: string
        }
        ComputedFields: never
        Insert: {
          einheit_id?: string | null
          erstellt_am?: string | null
          id?: string
          nebenkostenart_id?: string | null
          verteilung_typ?: string
          zahlung_id: string
        }
        Update: {
          einheit_id?: string | null
          erstellt_am?: string | null
          id?: string
          nebenkostenart_id?: string | null
          verteilung_typ?: string
          zahlung_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "nebenkosten_zahlungen_einheit_id_fkey"
            columns: ["einheit_id"]
            isOneToOne: false
            referencedRelation: "einheiten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "nebenkosten_zahlungen_nebenkostenart_id_fkey"
            columns: ["nebenkostenart_id"]
            isOneToOne: false
            referencedRelation: "nebenkostenarten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "nebenkosten_zahlungen_zahlung_id_fkey"
            columns: ["zahlung_id"]
            isOneToOne: true
            referencedRelation: "zahlungen"
            referencedColumns: ["id"]
          },
        ]
      }
      nebenkostenarten: {
        Row: {
          aktualisiert_am: string | null
          beschreibung: string | null
          erstellt_am: string | null
          id: string
          immobilie_id: string
          ist_umlagefaehig: boolean
          name: string
          verteilerschluessel_art: string
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string | null
          beschreibung?: string | null
          erstellt_am?: string | null
          id?: string
          immobilie_id: string
          ist_umlagefaehig?: boolean
          name: string
          verteilerschluessel_art?: string
        }
        Update: {
          aktualisiert_am?: string | null
          beschreibung?: string | null
          erstellt_am?: string | null
          id?: string
          immobilie_id?: string
          ist_umlagefaehig?: boolean
          name?: string
          verteilerschluessel_art?: string
        }
        Relationships: [
          {
            foreignKeyName: "nebenkostenarten_immobilie_id_fkey"
            columns: ["immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
        ]
      }
      nichtmiete_regeln: {
        Row: {
          aktiv: boolean
          aktualisiert_am: string
          beschreibung: string | null
          erstellt_am: string
          id: string
          regel_typ: string
          wert: string
        }
        ComputedFields: never
        Insert: {
          aktiv?: boolean
          aktualisiert_am?: string
          beschreibung?: string | null
          erstellt_am?: string
          id?: string
          regel_typ: string
          wert: string
        }
        Update: {
          aktiv?: boolean
          aktualisiert_am?: string
          beschreibung?: string | null
          erstellt_am?: string
          id?: string
          regel_typ?: string
          wert?: string
        }
        Relationships: []
      }
      schreibvorlagen: {
        Row: {
          aktiviert_am: string | null
          aktiviert_von: string | null
          art: string
          basis_version: number | null
          created_at: string
          erstellt_von: string | null
          id: string
          inhalt: NonNullable<Json>
          kanal: string
          name: string | null
          notiz: string | null
          schluessel: string
          status: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          aktiviert_am?: string | null
          aktiviert_von?: string | null
          art: string
          basis_version?: number | null
          created_at?: string
          erstellt_von?: string | null
          id?: string
          inhalt: NonNullable<Json>
          kanal?: string
          name?: never
          notiz?: string | null
          schluessel: string
          status?: string
          updated_at?: string
          version: number
        }
        Update: {
          aktiviert_am?: string | null
          aktiviert_von?: string | null
          art?: string
          basis_version?: number | null
          created_at?: string
          erstellt_von?: string | null
          id?: string
          inhalt?: NonNullable<Json>
          kanal?: string
          name?: never
          notiz?: string | null
          schluessel?: string
          status?: string
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      sollstellung_monate: {
        Row: {
          created_at: string
          herkunft: string
          mietvertrag_id: string
          sollmonat: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          herkunft?: string
          mietvertrag_id: string
          sollmonat: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          herkunft?: string
          mietvertrag_id?: string
          sollmonat?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sollstellung_monate_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      sonderfall_regeln: {
        Row: {
          aktiv: boolean
          aktualisiert_am: string
          beschreibung: string | null
          confidence: number
          erstellt_am: string
          id: string
          match_typ: string
          match_wert: string
          name: string
          ziel_kategorie: string
          ziel_mieter_name: string | null
        }
        ComputedFields: never
        Insert: {
          aktiv?: boolean
          aktualisiert_am?: string
          beschreibung?: string | null
          confidence?: number
          erstellt_am?: string
          id?: string
          match_typ: string
          match_wert: string
          name: string
          ziel_kategorie?: string
          ziel_mieter_name?: string | null
        }
        Update: {
          aktiv?: boolean
          aktualisiert_am?: string
          beschreibung?: string | null
          confidence?: number
          erstellt_am?: string
          id?: string
          match_typ?: string
          match_wert?: string
          name?: string
          ziel_kategorie?: string
          ziel_mieter_name?: string | null
        }
        Relationships: []
      }
      system_logs: {
        Row: {
          created_at: string | null
          id: string
          message: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          message: string
        }
        Update: {
          created_at?: string | null
          id?: string
          message?: string
        }
        Relationships: []
      }
      user_activities: {
        Row: {
          component: string | null
          event_data: Json | null
          event_type: string
          id: string
          ip_address: unknown
          page_path: string | null
          session_id: string | null
          timestamp: string
          user_agent: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          component?: string | null
          event_data?: Json | null
          event_type: string
          id?: string
          ip_address?: unknown
          page_path?: string | null
          session_id?: string | null
          timestamp?: string
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          component?: string | null
          event_data?: Json | null
          event_type?: string
          id?: string
          ip_address?: unknown
          page_path?: string | null
          session_id?: string | null
          timestamp?: string
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string | null
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      vermieter: {
        Row: {
          aktualisiert_am: string
          email: string | null
          erstellt_am: string
          fax: string | null
          firmenname: string
          glaeubiger_id: string | null
          handelsregister: string | null
          hausnummer: string
          id: string
          ist_standard: boolean
          kaution_bic: string | null
          kaution_iban: string | null
          miet_bic: string | null
          miet_iban: string | null
          ort: string
          plz: string
          rechtsform: string | null
          registergericht: string | null
          stammdaten_geprueft: boolean
          steuernummer: string | null
          strasse: string
          telefon: string | null
          ust_id: string | null
          vertreten_durch: string[]
          vertretung_art: Database["public"]["Enums"]["vertretungsart"]
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string
          email?: string | null
          erstellt_am?: string
          fax?: string | null
          firmenname: string
          glaeubiger_id?: string | null
          handelsregister?: string | null
          hausnummer: string
          id?: string
          ist_standard?: boolean
          kaution_bic?: string | null
          kaution_iban?: string | null
          miet_bic?: string | null
          miet_iban?: string | null
          ort: string
          plz: string
          rechtsform?: string | null
          registergericht?: string | null
          stammdaten_geprueft?: boolean
          steuernummer?: string | null
          strasse: string
          telefon?: string | null
          ust_id?: string | null
          vertreten_durch?: string[]
          vertretung_art?: Database["public"]["Enums"]["vertretungsart"]
        }
        Update: {
          aktualisiert_am?: string
          email?: string | null
          erstellt_am?: string
          fax?: string | null
          firmenname?: string
          glaeubiger_id?: string | null
          handelsregister?: string | null
          hausnummer?: string
          id?: string
          ist_standard?: boolean
          kaution_bic?: string | null
          kaution_iban?: string | null
          miet_bic?: string | null
          miet_iban?: string | null
          ort?: string
          plz?: string
          rechtsform?: string | null
          registergericht?: string | null
          stammdaten_geprueft?: boolean
          steuernummer?: string | null
          strasse?: string
          telefon?: string | null
          ust_id?: string | null
          vertreten_durch?: string[]
          vertretung_art?: Database["public"]["Enums"]["vertretungsart"]
        }
        Relationships: []
      }
      versicherungen: {
        Row: {
          aktualisiert_am: string | null
          email: string | null
          erstellt_am: string | null
          firma: string | null
          id: string
          immobilie_id: string
          jahresbeitrag: number | null
          kontaktperson: string | null
          notizen: string | null
          telefon: string | null
          typ: string
          vertragsnummer: string | null
        }
        ComputedFields: never
        Insert: {
          aktualisiert_am?: string | null
          email?: string | null
          erstellt_am?: string | null
          firma?: string | null
          id?: string
          immobilie_id: string
          jahresbeitrag?: number | null
          kontaktperson?: string | null
          notizen?: string | null
          telefon?: string | null
          typ: string
          vertragsnummer?: string | null
        }
        Update: {
          aktualisiert_am?: string | null
          email?: string | null
          erstellt_am?: string | null
          firma?: string | null
          id?: string
          immobilie_id?: string
          jahresbeitrag?: number | null
          kontaktperson?: string | null
          notizen?: string | null
          telefon?: string | null
          typ?: string
          vertragsnummer?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "versicherungen_immobilie_id_fkey"
            columns: ["immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
        ]
      }
      vertragsvorlagen: {
        Row: {
          aktiv: boolean
          beschreibung: string | null
          created_at: string
          dateityp: string
          erstellt_von: string | null
          groesse_bytes: number
          id: string
          pfad: string
          sha256: string
          titel: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          aktiv?: boolean
          beschreibung?: string | null
          created_at?: string
          dateityp: string
          erstellt_von?: string | null
          groesse_bytes: number
          id?: string
          pfad: string
          sha256: string
          titel: string
          updated_at?: string
          version: number
        }
        Update: {
          aktiv?: boolean
          beschreibung?: string | null
          created_at?: string
          dateityp?: string
          erstellt_von?: string | null
          groesse_bytes?: number
          id?: string
          pfad?: string
          sha256?: string
          titel?: string
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      whatsapp_nachrichten: {
        Row: {
          absender_name: string | null
          empfaenger_name: string | null
          erstellt_am: string
          gelesen: boolean
          id: string
          media_url: string | null
          mieter_id: string | null
          mietvertrag_id: string | null
          nachricht: string
          richtung: string
          telefonnummer: string
          zeitstempel: string
        }
        ComputedFields: never
        Insert: {
          absender_name?: string | null
          empfaenger_name?: string | null
          erstellt_am?: string
          gelesen?: boolean
          id?: string
          media_url?: string | null
          mieter_id?: string | null
          mietvertrag_id?: string | null
          nachricht: string
          richtung: string
          telefonnummer: string
          zeitstempel?: string
        }
        Update: {
          absender_name?: string | null
          empfaenger_name?: string | null
          erstellt_am?: string
          gelesen?: boolean
          id?: string
          media_url?: string | null
          mieter_id?: string | null
          mietvertrag_id?: string | null
          nachricht?: string
          richtung?: string
          telefonnummer?: string
          zeitstempel?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_nachrichten_mieter_id_fkey"
            columns: ["mieter_id"]
            isOneToOne: false
            referencedRelation: "mieter"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_nachrichten_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      zaehlerstand_historie: {
        Row: {
          datum: string
          einheit_id: string | null
          erfassung: string | null
          erkannter_stand: number | null
          erstellt_am: string | null
          erstellt_von: string | null
          foto_pfad: string | null
          id: string
          immobilie_id: string | null
          mietvertrag_id: string | null
          protokoll_pfad: string | null
          quelle: string | null
          stand: number | null
          zaehler_nummer: string | null
          zaehler_typ: string
        }
        ComputedFields: never
        Insert: {
          datum: string
          einheit_id?: string | null
          erfassung?: string | null
          erkannter_stand?: number | null
          erstellt_am?: string | null
          erstellt_von?: string | null
          foto_pfad?: string | null
          id?: string
          immobilie_id?: string | null
          mietvertrag_id?: string | null
          protokoll_pfad?: string | null
          quelle?: string | null
          stand?: number | null
          zaehler_nummer?: string | null
          zaehler_typ: string
        }
        Update: {
          datum?: string
          einheit_id?: string | null
          erfassung?: string | null
          erkannter_stand?: number | null
          erstellt_am?: string | null
          erstellt_von?: string | null
          foto_pfad?: string | null
          id?: string
          immobilie_id?: string | null
          mietvertrag_id?: string | null
          protokoll_pfad?: string | null
          quelle?: string | null
          stand?: number | null
          zaehler_nummer?: string | null
          zaehler_typ?: string
        }
        Relationships: [
          {
            foreignKeyName: "zaehlerstand_historie_einheit_id_fkey"
            columns: ["einheit_id"]
            isOneToOne: false
            referencedRelation: "einheiten"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "zaehlerstand_historie_immobilie_id_fkey"
            columns: ["immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "zaehlerstand_historie_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      zahlungen: {
        Row: {
          aufteilung_id: string | null
          auftragskonto: string | null
          beleg_dokument_id: string | null
          betrag: number
          buchungsdatum: string
          csv_upload_id: string | null
          empfaengername: string | null
          iban: string | null
          id: string
          immobilie_id: string | null
          import_datum: string | null
          import_schluessel: string | null
          kategorie: Database["public"]["Enums"]["zahlkategorien"] | null
          lastschrift_bestaetigt_am: string | null
          mietvertrag_id: string | null
          notiz: string | null
          ruecklastschrift_gebuehr: number | null
          verwendungszweck: string | null
          wertstellungsdatum: string | null
          zugeordneter_monat: string | null
        }
        ComputedFields: never
        Insert: {
          aufteilung_id?: string | null
          auftragskonto?: string | null
          beleg_dokument_id?: string | null
          betrag?: number
          buchungsdatum: string
          csv_upload_id?: string | null
          empfaengername?: string | null
          iban?: string | null
          id?: string
          immobilie_id?: string | null
          import_datum?: string | null
          import_schluessel?: string | null
          kategorie?: Database["public"]["Enums"]["zahlkategorien"] | null
          lastschrift_bestaetigt_am?: string | null
          mietvertrag_id?: string | null
          notiz?: string | null
          ruecklastschrift_gebuehr?: number | null
          verwendungszweck?: string | null
          wertstellungsdatum?: string | null
          zugeordneter_monat?: string | null
        }
        Update: {
          aufteilung_id?: string | null
          auftragskonto?: string | null
          beleg_dokument_id?: string | null
          betrag?: number
          buchungsdatum?: string
          csv_upload_id?: string | null
          empfaengername?: string | null
          iban?: string | null
          id?: string
          immobilie_id?: string | null
          import_datum?: string | null
          import_schluessel?: string | null
          kategorie?: Database["public"]["Enums"]["zahlkategorien"] | null
          lastschrift_bestaetigt_am?: string | null
          mietvertrag_id?: string | null
          notiz?: string | null
          ruecklastschrift_gebuehr?: number | null
          verwendungszweck?: string | null
          wertstellungsdatum?: string | null
          zugeordneter_monat?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "zahlungen_aufteilung_id_fkey"
            columns: ["aufteilung_id"]
            isOneToOne: false
            referencedRelation: "zahlungen_aufteilungen"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "zahlungen_beleg_dokument_id_fkey"
            columns: ["beleg_dokument_id"]
            isOneToOne: false
            referencedRelation: "dokumente"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "zahlungen_csv_upload_id_fkey"
            columns: ["csv_upload_id"]
            isOneToOne: false
            referencedRelation: "csv_uploads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "zahlungen_immobilie_id_fkey"
            columns: ["immobilie_id"]
            isOneToOne: false
            referencedRelation: "immobilien"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "zahlungen_mietvertrag_id_fkey"
            columns: ["mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
      zahlungen_aufteilungen: {
        Row: {
          betrag: number
          buchungsdatum: string
          created_at: string
          empfaengername: string
          erstellt_von: string | null
          geaendert_von: string | null
          iban: string
          id: string
          kanal: string
          original: NonNullable<Json>
          original_zahlung_id: string | null
          split_gruppe: string
          teilzahlung_ids: string[]
          updated_at: string
          version: number
          verwendungszweck: string
        }
        ComputedFields: never
        Insert: {
          betrag: number
          buchungsdatum: string
          created_at?: string
          empfaengername?: string
          erstellt_von?: string | null
          geaendert_von?: string | null
          iban?: string
          id?: string
          kanal?: string
          original?: NonNullable<Json>
          original_zahlung_id?: string | null
          split_gruppe: string
          teilzahlung_ids?: string[]
          updated_at?: string
          version?: number
          verwendungszweck?: string
        }
        Update: {
          betrag?: number
          buchungsdatum?: string
          created_at?: string
          empfaengername?: string
          erstellt_von?: string | null
          geaendert_von?: string | null
          iban?: string
          id?: string
          kanal?: string
          original?: NonNullable<Json>
          original_zahlung_id?: string | null
          split_gruppe?: string
          teilzahlung_ids?: string[]
          updated_at?: string
          version?: number
          verwendungszweck?: string
        }
        Relationships: []
      }
      zahlungs_anomalien: {
        Row: {
          begruendung: string
          betrag: number
          created_at: string
          geprueft_am: string | null
          geprueft_von: string | null
          id: string
          regel_typ: string
          status: string
          updated_at: string
          vermuteter_mietvertrag_id: string | null
          vermuteter_vertrag_diff: number
          zahlung_id: string
          zugeordneter_mietvertrag_id: string | null
          zugeordneter_vertrag_diff: number | null
        }
        ComputedFields: never
        Insert: {
          begruendung: string
          betrag: number
          created_at?: string
          geprueft_am?: string | null
          geprueft_von?: string | null
          id?: string
          regel_typ: string
          status?: string
          updated_at?: string
          vermuteter_mietvertrag_id?: string | null
          vermuteter_vertrag_diff: number
          zahlung_id: string
          zugeordneter_mietvertrag_id?: string | null
          zugeordneter_vertrag_diff?: number | null
        }
        Update: {
          begruendung?: string
          betrag?: number
          created_at?: string
          geprueft_am?: string | null
          geprueft_von?: string | null
          id?: string
          regel_typ?: string
          status?: string
          updated_at?: string
          vermuteter_mietvertrag_id?: string | null
          vermuteter_vertrag_diff?: number
          zahlung_id?: string
          zugeordneter_mietvertrag_id?: string | null
          zugeordneter_vertrag_diff?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "zahlungs_anomalien_vermuteter_mietvertrag_id_fkey"
            columns: ["vermuteter_mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "zahlungs_anomalien_zahlung_id_fkey"
            columns: ["zahlung_id"]
            isOneToOne: true
            referencedRelation: "zahlungen"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "zahlungs_anomalien_zugeordneter_mietvertrag_id_fkey"
            columns: ["zugeordneter_mietvertrag_id"]
            isOneToOne: false
            referencedRelation: "mietvertrag"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      aktuelle_marktdaten: {
        Row: {
          abgerufen_am: string | null
          quelle: string | null
          stichtag: string | null
          typ: string | null
          wert: number | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      aktiviere_mietvertrag_entwurf: {
        Args: {
          p_dokumente: Json
          p_entwurf_id: string
          p_neue_mieter: Json
          p_verknuepfungen: Json
          p_vertrag: Json
        }
        Returns: Json
      }
      calculate_zeitanteil: {
        Args: {
          abrechnungs_bis: string
          abrechnungs_von: string
          position_bis: string
          position_von: string
        }
        Returns: number
      }
      calculate_zugeordneter_monat: {
        Args: { buchungsdatum: string }
        Returns: string
      }
      check_zahlungs_anomalien: {
        Args: { p_tage_zurueck?: number }
        Returns: {
          action: string
          regel_typ: string
          zahlung_id: string
        }[]
      }
      dokument_zuordnung_pruefen: {
        Args: {
          p_dokumentart: string
          p_einheit_id: string
          p_immobilie_id: string
          p_kategorie: string
          p_mieter_id: string
          p_mietvertrag_id: string
          p_pfad: string
        }
        Returns: undefined
      }
      dokumentart_aus_pfad: { Args: { p_pfad: string }; Returns: string }
      generate_monthly_mietforderungen: {
        Args: Record<PropertyKey, never>
        Returns: {
          action: string
          mietvertrag_id: string
          sollbetrag: number
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      hat_ki_recht: { Args: { p_recht: string }; Returns: boolean }
      heute_berlin: { Args: Record<PropertyKey, never>; Returns: string }
      hybrid_search: {
        Args: {
          full_text_weight?: number
          match_count: number
          query_embedding: string
          query_text: string
          rrf_k?: number
          semantic_weight?: number
        }
        Returns: {
          content: string
          dense_rank: number
          fts_rank: number
          id: number
          rrf_score: number
        }[]
      }
      is_admin: { Args: { _user_id: string }; Returns: boolean }
      is_hausmeister: { Args: { _user_id: string }; Returns: boolean }
      ist_angespannter_markt: { Args: { _ort: string }; Returns: boolean }
      ist_unterschriebene_fassung: {
        Args: { p_pfad: string }
        Returns: boolean
      }
      kaution_ist_berechnen: {
        Args: { p_grundwert: number; p_mietvertrag_id: string }
        Returns: number
      }
      ki_recht_meldung: { Args: { p_recht: string }; Returns: string }
      ki_zugriff: { Args: Record<PropertyKey, never>; Returns: boolean }
      kostenpositionen_zahlung_speichern: {
        Args: {
          p_immobilie_id: string
          p_loeschen: string[]
          p_positionen: Json
          p_zahlung_id: string
        }
        Returns: number
      }
      lege_benachrichtigung_an: {
        Args: {
          _ausloeser: string
          _empfaenger: string
          _text: string
          _ticket: string
          _titel: string
          _typ: string
        }
        Returns: undefined
      }
      lege_mieter_aus_entwurf_an: {
        Args: { p_entwurf_id: string; p_neue_mieter: Json; p_stand: string }
        Returns: Json
      }
      loesche_mieter_ohne_vertrag: {
        Args: { p_mieter_ids: string[] }
        Returns: Json
      }
      mcp_dokument_upload_abschliessen: {
        Args: {
          p_groesse_bytes: number
          p_sha256?: string
          p_upload_id: string
        }
        Returns: Json
      }
      mein_app_benutzer_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      miete_vor_erhoehung: {
        Args: {
          p_betrag: number
          p_ende: string
          p_monat: string
          p_start: string
          p_vertrag: string
          p_vor: string
        }
        Returns: number
      }
      mieter_kurz_je_einheit: {
        Args: { p_einheit_ids: string[] }
        Returns: {
          einheit_id: string
          mieter_kurz: string
        }[]
      }
      mieterhoehung_anwenden: {
        Args: { p_mieterhoehung_id: string; p_trotz_abweichung?: boolean }
        Returns: Json
      }
      mieterhoehung_anwenden_intern: {
        Args: { p_id: string; p_trotz_abweichung?: boolean }
        Returns: number
      }
      mieterhoehung_zustimmen: {
        Args: { p_mieterhoehung_id: string; p_trotz_abweichung?: boolean }
        Returns: Json
      }
      mieterhoehung_zustimmung_pruefen: {
        Args: {
          p_begruendungsart: string
          p_id: string
          p_mietvertrag_id: string
          p_wirksam_ab: string
        }
        Returns: undefined
      }
      mieterhoehung_zustimmung_zuruecknehmen: {
        Args: { p_mieterhoehung_id: string }
        Returns: Json
      }
      mieterhoehungen_anwenden: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      mietforderungen_nachholen: {
        Args: { p_mietvertrag_id: string }
        Returns: number
      }
      mietvertrag_geruest_aktivieren: {
        Args: { p_stand: string; p_version: number }
        Returns: Json
      }
      mietvertrag_speichern: {
        Args: {
          p_aenderungen: Json
          p_id: string
          p_vor_erhoehung_anpassen?: boolean
        }
        Returns: undefined
      }
      monatsanteil: {
        Args: {
          p_betrag: number
          p_ende: string
          p_monat: string
          p_start: string
        }
        Returns: number
      }
      monatsmiete_am: {
        Args: {
          p_betriebskosten: number
          p_kaltmiete: number
          p_mietanpassung_art: string
          p_monat: string
          p_staffelplan: Json
        }
        Returns: number
      }
      monatstage: {
        Args: { p_ende: string; p_monat: string; p_start: string }
        Returns: number
      }
      replace_kostenposition_anteile: {
        Args: { p_anteile: Json; p_kostenposition_ids: string[] }
        Returns: number
      }
      schreibvorlage_aktivieren: {
        Args: { p_schluessel: string; p_stand: string; p_version: number }
        Returns: Json
      }
      schreibvorlage_stilllegen: {
        Args: { p_schluessel: string; p_version: number }
        Returns: Json
      }
      show_limit: { Args: Record<PropertyKey, never>; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
      staffelmieten_anwenden: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      staffelstufen: {
        Args: { p_plan: Json }
        Returns: {
          gueltig_ab: string
          kaltmiete: number
        }[]
      }
      unterschrift_nachreichen: {
        Args: { p_dokument: Json; p_vertrag_id: string }
        Returns: undefined
      }
      update_expired_terminated_contracts: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      update_faellige_forderungen: {
        Args: Record<PropertyKey, never>
        Returns: {
          faelligkeitsdatum: string
          forderung_id: string
          mietvertrag_id: string
          sollbetrag: number
          sollmonat: string
        }[]
      }
      vermietung_zuruecknehmen: {
        Args: { p_vertrag_id: string }
        Returns: Json
      }
      vertragsdokument_ablegen: {
        Args: {
          p_dateityp: string
          p_dokumentart: string
          p_einheit_id?: string
          p_groesse_bytes: number
          p_immobilie_id?: string
          p_kanal?: string
          p_mieter_id?: string
          p_mietvertrag_id?: string
          p_pfad: string
          p_sha256?: string
          p_titel: string
        }
        Returns: Json
      }
      vertragsdokument_einordnen: {
        Args: {
          p_dateityp: string
          p_dokumentart: string
          p_einheit_id?: string
          p_groesse_bytes: number
          p_kanal?: string
          p_mieter_id?: string
          p_mietvertrag_id: string
          p_pfad: string
          p_quelle_id: string
          p_sha256: string
          p_titel: string
        }
        Returns: Json
      }
      vertragsvorlage_ablegen: {
        Args: {
          p_aktiv?: boolean
          p_beschreibung?: string
          p_dateityp: string
          p_groesse_bytes: number
          p_kanal?: string
          p_pfad: string
          p_sha256: string
          p_titel: string
        }
        Returns: Json
      }
      vertragsvorlage_aktivieren: {
        Args: { p_kanal?: string; p_vorlage_id: string }
        Returns: Json
      }
      zaehlerstand_aktuell_nachziehen: {
        Args: { p_einheit: string; p_immobilie: string; p_typ: string }
        Returns: undefined
      }
      zahlung_aufteilung_art: {
        Args: { p_immobilie_id: string; p_k: Json }
        Returns: string
      }
      zahlung_aufteilung_aufheben: {
        Args: {
          p_abrechnungen_bestaetigt?: boolean
          p_version: number
          p_zahlung_id: string
        }
        Returns: Json
      }
      zahlung_aufteilung_auswerten: {
        Args: {
          p_aufheben: boolean
          p_sperren: boolean
          p_teile: Json
          p_version: number
          p_zahlung_id: string
        }
        Returns: Json
      }
      zahlung_aufteilung_datum: { Args: { p_text: string }; Returns: string }
      zahlung_aufteilung_ist_uuid: {
        Args: { p_text: string }
        Returns: boolean
      }
      zahlung_aufteilung_kanon: {
        Args: { p_monat_vorgabe: string; p_teile: Json }
        Returns: Json
      }
      zahlung_aufteilung_kostenpositionen: {
        Args: { p_bisher: string[]; p_teile: Json }
        Returns: undefined
      }
      zahlung_aufteilung_kp: { Args: { p_teil: Json }; Returns: Json }
      zahlung_aufteilung_laeuft: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      zahlung_aufteilung_lesen: {
        Args: { p_zahlung_id: string }
        Returns: Json
      }
      zahlung_aufteilung_monat: { Args: { p_datum: string }; Returns: string }
      zahlung_aufteilung_protokoll: {
        Args: { p_aktion: string; p_details: Json; p_id: string }
        Returns: undefined
      }
      zahlung_aufteilung_pruefen: {
        Args: { p_teile?: Json; p_version?: number; p_zahlung_id: string }
        Returns: Json
      }
      zahlung_aufteilung_speichern: {
        Args: {
          p_abrechnungen_bestaetigt?: boolean
          p_teile: Json
          p_version?: number
          p_zahlung_id: string
        }
        Returns: Json
      }
      zahlung_aufteilung_uuid: { Args: { p_text: string }; Returns: string }
      zahlung_aufteilung_zustand: { Args: { p_ids: string[] }; Returns: Json }
    }
    Enums: {
      anrede: "Herr" | "Frau" | "Divers" | "Firma"
      app_role: "admin" | "hausmeister"
      befristungsgrund: "eigenbedarf" | "bauliche_massnahme" | "dienstwohnung"
      betriebskosten_modus: "vorauszahlung" | "pauschale" | "inklusiv"
      einheitentyp:
        | "Wohnung"
        | "Gewerbe"
        | "Stellplatz"
        | "Garage"
        | "Haus (Doppelhaushälfte, Reihenhaus)"
        | "Lager"
        | "Sonstiges"
      energieausweis_typ: "bedarf" | "verbrauch"
      kategorie:
        | "Mietvertrag"
        | "Kündigung"
        | "Übergabeprotokoll"
        | "Sonstiges"
        | "Mieterunterlagen"
        | "Schriftverkehr"
        | "Versicherungen"
        | "Betriebskostenabrechnung"
        | "Kaufvertrag"
        | "Grundbuchauszug"
        | "Energieausweis"
        | "Rechnung"
      kaution_art:
        | "barkaution"
        | "buergschaft"
        | "verpfaendung"
        | "sparbuch"
        | "keine"
      mietanpassung_art: "keine" | "staffel" | "index"
      mieterrolle: "Hauptmieter" | "Zweitmieter" | "Drittmieter"
      mietstatus: "aktiv" | "gekuendigt" | "beendet"
      objektrolle: "hauptobjekt" | "nebenobjekt"
      objekttyp: "Wohnhaus" | "Gewerbe" | "Mischnutzung"
      schliessanlage_art: "einzel" | "zentral"
      uebergabezustand: "renoviert" | "teilrenoviert" | "unrenoviert"
      vertragsart: "wohnraum" | "gewerbe" | "stellplatz" | "sonstiges"
      vertretungsart: "einzel" | "gesamt"
      zahlkategorien:
        | "Miete"
        | "Nichtmiete"
        | "Mietkaution"
        | "Ignorieren"
        | "Rücklastschrift"
        | "Nebenkosten"
        | "Betriebskostenabrechnung"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      anrede: ["Herr", "Frau", "Divers", "Firma"],
      app_role: ["admin", "hausmeister"],
      befristungsgrund: ["eigenbedarf", "bauliche_massnahme", "dienstwohnung"],
      betriebskosten_modus: ["vorauszahlung", "pauschale", "inklusiv"],
      einheitentyp: [
        "Wohnung",
        "Gewerbe",
        "Stellplatz",
        "Garage",
        "Haus (Doppelhaushälfte, Reihenhaus)",
        "Lager",
        "Sonstiges",
      ],
      energieausweis_typ: ["bedarf", "verbrauch"],
      kategorie: [
        "Mietvertrag",
        "Kündigung",
        "Übergabeprotokoll",
        "Sonstiges",
        "Mieterunterlagen",
        "Schriftverkehr",
        "Versicherungen",
        "Betriebskostenabrechnung",
        "Kaufvertrag",
        "Grundbuchauszug",
        "Energieausweis",
        "Rechnung",
      ],
      kaution_art: [
        "barkaution",
        "buergschaft",
        "verpfaendung",
        "sparbuch",
        "keine",
      ],
      mietanpassung_art: ["keine", "staffel", "index"],
      mieterrolle: ["Hauptmieter", "Zweitmieter", "Drittmieter"],
      mietstatus: ["aktiv", "gekuendigt", "beendet"],
      objektrolle: ["hauptobjekt", "nebenobjekt"],
      objekttyp: ["Wohnhaus", "Gewerbe", "Mischnutzung"],
      schliessanlage_art: ["einzel", "zentral"],
      uebergabezustand: ["renoviert", "teilrenoviert", "unrenoviert"],
      vertragsart: ["wohnraum", "gewerbe", "stellplatz", "sonstiges"],
      vertretungsart: ["einzel", "gesamt"],
      zahlkategorien: [
        "Miete",
        "Nichtmiete",
        "Mietkaution",
        "Ignorieren",
        "Rücklastschrift",
        "Nebenkosten",
        "Betriebskostenabrechnung",
      ],
    },
  },
} as const
