-- 30.11.2026 (Abnahmeprüfung, Befunde 1.4 und 1.5): Forderungstyp „Sonstige“ und Räumungsfrist nach fristloser
-- Kündigung.
--
-- 1. mietforderungen.typ kannte nur 'Miete' und 'BKA'. Eine Schadensersatz- oder Reparaturforderung ließ sich nur als
--    „Miete“ anlegen und zählte für Mahnung und fristlose Kündigung als Mietrückstand (live: Dezember 2025, Handforderung
--    „Miete“ 698,26 € neben der Sollmiete). Neu ist 'Sonstige': zählt zum fälligen Rückstand, aber nie als Miete
--    (Rechenkern istMonatsmiete, supabase/functions/_shared/mietkonto.ts). Alle SQL-Funktionen, die eine Monatsmiete
--    suchen, prüfen coalesce(typ, 'Miete') = 'Miete' und lassen 'Sonstige' damit schon außen vor
--    (update_forderungen_on_rent_change, miete_vor_erhoehung, generate_monthly_mietforderungen,
--    mietforderungen_nachholen, mieterhoehung_anwenden_intern); vermietung_zuruecknehmen sperrt bei typ <> 'Miete'.
--    set_faelligkeitsdatum_trigger gibt 'Sonstige' wie einer Handforderung den 8. des Sollmonats. Bestand bleibt.
--
-- 2. Die Rücklastschriftgebühr (create_ruecklastschrift_forderung) entstand ohne Typ, also als 'Miete'; nur
--    ruecklastschrift_am hielt sie aus Mahnung und Kündigungsschwelle heraus. Neue Gebühren tragen 'Sonstige'.
--    Unverändert sonst; Ausgangspunkt ist der Live-Stand vom 30.11.2026.
--
-- 3. mietvertrag.raeumungsfrist_bis: Mahnstufe 3 (fristlose Kündigung) setzte bis heute ende_datum und
--    kuendigungsdatum auf das Räumungsende. Blieb der Mieter (der Regelfall bis zur Räumungsklage), beendete der
--    Nachtlauf den Vertrag, die Sollstellung endete, seine Zahlungen wurden Guthaben, die Einheit galt als leer — dabei
--    schuldet er bis zur Rückgabe Nutzungsentschädigung in Höhe der Miete (§ 546a BGB). Seither setzt send-mahnung nur
--    status = 'gekuendigt' und raeumungsfrist_bis; ende_datum bleibt leer, bis die Rückgabe eingetragen ist. Die
--    Vertragsansicht weist auf eine abgelaufene Räumungsfrist ohne Rückgabe hin (raeumungsfristAbgelaufen).
--    Geprüft und unverändert: generate_monthly_mietforderungen (stellt gekündigte Verträge ohne Ende weiter soll),
--    update_expired_terminated_contracts und check_contract_status_on_update (beenden nur nach einem Ende).
--    auto_set_beendet_status setzte einen gekündigten Vertrag beim Entfernen des Endes auf 'aktiv', wenn kein
--    kuendigungsdatum steht — mit raeumungsfrist_bis bleibt er jetzt 'gekuendigt'.

alter table public.mietforderungen drop constraint if exists mietforderungen_typ_check;
alter table public.mietforderungen
  add constraint mietforderungen_typ_check check (typ = any (array['Miete'::text, 'BKA'::text, 'Sonstige'::text]));

alter table public.mietvertrag add column if not exists raeumungsfrist_bis date;
comment on column public.mietvertrag.raeumungsfrist_bis is
  'Räumungsfrist einer fristlosen Kündigung (Mahnstufe 3). ende_datum bleibt bis zur tatsächlichen Rückgabe leer; bis dahin läuft die Sollstellung als Nutzungsentschädigung (§ 546a BGB).';

-- ========
-- FUNKTION create_ruecklastschrift_forderung (Live-Stand 30.11.2026, nur das insert geändert)
CREATE OR REPLACE FUNCTION public.create_ruecklastschrift_forderung()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_alt_rl  boolean := false;
  v_neu_rl  boolean := false;
  v_monat   date;
  v_vertrag record;
  v_ende    date;
  v_gebuehr numeric;
  v_bankgebuehr numeric;
begin
  if TG_OP = 'UPDATE' then
    if NEW.kategorie is not distinct from OLD.kategorie
       and NEW.mietvertrag_id is not distinct from OLD.mietvertrag_id
       and NEW.zugeordneter_monat is not distinct from OLD.zugeordneter_monat
       and NEW.buchungsdatum is not distinct from OLD.buchungsdatum then
      return NEW;
    end if;
  end if;

  -- Verschachtelt statt mit AND: NEW gibt es bei DELETE nicht, OLD nicht bei INSERT
  if TG_OP <> 'INSERT' then
    v_alt_rl := OLD.kategorie = 'Rücklastschrift' and OLD.mietvertrag_id is not null and OLD.buchungsdatum is not null;
  end if;
  if TG_OP <> 'DELETE' then
    v_neu_rl := NEW.kategorie = 'Rücklastschrift' and NEW.mietvertrag_id is not null and NEW.buchungsdatum is not null;
  end if;
  if not v_alt_rl and not v_neu_rl then
    return coalesce(NEW, OLD);
  end if;

  if v_neu_rl then
    -- zugeordneter_monat ist 'YYYY-MM' (TEXT); Unlesbares -> Buchungsmonat
    v_monat := coalesce(
      case when NEW.zugeordneter_monat ~ '^\d{4}-(0[1-9]|1[0-2])$' then (NEW.zugeordneter_monat || '-01')::date end,
      date_trunc('month', NEW.buchungsdatum)::date
    );
  end if;

  -- 1) Dieselbe Rücklastschrift, nur ein anderer Monat: Gebühr umhängen, nie neu anlegen.
  --    Tragen noch andere Rücklastschriften desselben Tages sie (Aufteilung), bleibt der Monat.
  if v_alt_rl and v_neu_rl
     and NEW.mietvertrag_id = OLD.mietvertrag_id
     and NEW.buchungsdatum = OLD.buchungsdatum then
    if not exists (
      select 1 from zahlungen z
       where z.id <> NEW.id
         and z.kategorie = 'Rücklastschrift'
         and z.mietvertrag_id = NEW.mietvertrag_id
         and z.buchungsdatum = NEW.buchungsdatum
    ) then
      update mietforderungen
         set sollmonat = v_monat
       where mietvertrag_id = NEW.mietvertrag_id
         and ruecklastschrift_am = NEW.buchungsdatum
         and sollmonat is distinct from v_monat;
    end if;
    return NEW;
  end if;

  -- 2) Der alte Schlüssel (Vertrag, Buchungstag) verwaist?
  if v_alt_rl and not exists (
    select 1 from zahlungen z
     where z.id <> OLD.id
       and z.kategorie = 'Rücklastschrift'
       and z.mietvertrag_id = OLD.mietvertrag_id
       and z.buchungsdatum = OLD.buchungsdatum
  ) then
    if v_neu_rl
       and NEW.mietvertrag_id = OLD.mietvertrag_id
       and not exists (
         select 1 from mietforderungen
          where mietvertrag_id = NEW.mietvertrag_id
            and ruecklastschrift_am = NEW.buchungsdatum
       ) then
      -- Nur der Buchungstag wurde berichtigt: dieselbe Gebühr wandert mit (kein Neuanlegen)
      update mietforderungen
         set ruecklastschrift_am = NEW.buchungsdatum,
             faelligkeitsdatum   = NEW.buchungsdatum,
             sollmonat           = v_monat
       where mietvertrag_id = OLD.mietvertrag_id
         and ruecklastschrift_am = OLD.buchungsdatum;
      return NEW;
    end if;
    delete from mietforderungen
     where mietvertrag_id = OLD.mietvertrag_id
       and ruecklastschrift_am = OLD.buchungsdatum;
  end if;

  if not v_neu_rl then
    return coalesce(NEW, OLD);
  end if;

  -- 3) Anlegen nur für einen neuen Schlüssel
  if exists (
    select 1 from zahlungen z
     where z.id <> NEW.id
       and z.kategorie = 'Rücklastschrift'
       and z.mietvertrag_id = NEW.mietvertrag_id
       and z.buchungsdatum = NEW.buchungsdatum
  ) then
    return NEW;
  end if;

  select * into v_vertrag from mietvertrag where id = NEW.mietvertrag_id;
  if not found then
    return NEW;
  end if;
  v_ende := coalesce(v_vertrag.ende_datum, v_vertrag.kuendigungsdatum);
  if v_ende is not null and v_monat > date_trunc('month', v_ende)::date then
    return NEW;
  end if;
  -- Nur die Pauschale (Kundenentscheidung 29.10.2026): Die Bank bucht den Rückbetrag samt ihrer Gebühr ab (−503 € für
  -- 500 € Miete). Diese Bankgebühr trägt der Mieter schon über die Rücklastschrift; angelegt wird nur der Rest der
  -- Pauschale. Zurückgebucht ist die jüngste Mietzahlung desselben Vertrags in den 70 Tagen davor, höchstens 15 € unter
  -- dem Rückbetrag (live alle 29 Rücklastschriften so zugeordnet, Bankgebühr 1,80–4,21 €). Ohne Treffer die volle Pauschale.
  select round((-NEW.betrag) - z.betrag, 2) into v_bankgebuehr
    from zahlungen z
   where z.mietvertrag_id = NEW.mietvertrag_id
     and z.kategorie = 'Miete'
     and z.betrag > 0
     and z.buchungsdatum between NEW.buchungsdatum - 70 and NEW.buchungsdatum
     and z.betrag <= -NEW.betrag
     and (-NEW.betrag) - z.betrag <= 15
   order by (-NEW.betrag) - z.betrag, z.buchungsdatum desc
   limit 1;
  v_gebuehr := round(coalesce(v_vertrag.ruecklastschrift_gebuehr, 7.50) - coalesce(v_bankgebuehr, 0), 2);
  if v_gebuehr <= 0 then
    return NEW;
  end if;

  -- Typ „Sonstige“ (30.11.2026, Abnahmeprüfung 1.4): Die Gebühr ist keine Miete. Bis dahin entstand sie ohne Typ, also
  -- als „Miete“; nur ruecklastschrift_am hielt sie aus Mahnung und Kündigungsschwelle heraus.
  insert into mietforderungen (mietvertrag_id, sollmonat, sollbetrag, typ, ist_faellig, faelligkeitsdatum, faellig_seit, ruecklastschrift_am)
  values (NEW.mietvertrag_id, v_monat, v_gebuehr, 'Sonstige', true, NEW.buchungsdatum, current_timestamp, NEW.buchungsdatum)
  on conflict (mietvertrag_id, ruecklastschrift_am) where ruecklastschrift_am is not null do nothing;

  return NEW;
end;
$function$
;

-- ========
-- FUNKTION auto_set_beendet_status (Live-Stand 30.11.2026, nur der dritte Zweig geändert)
CREATE OR REPLACE FUNCTION public.auto_set_beendet_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  -- Vertragsende wie getVertragsende(): ende_datum führt, kuendigungsdatum nur als Ersatz (30.10.2026, L1)
  v_ende  date := coalesce(new.ende_datum, new.kuendigungsdatum);
  v_heute date := public.heute_berlin();
begin
  -- Ende liegt in der Vergangenheit -> beendet, gleich ob Befristung oder Kuendigung.
  if v_ende is not null and v_ende < v_heute then
    new.status := 'beendet';

  -- Ende liegt in der Zukunft: nur eine belegte Kuendigung macht aus einem
  -- aktiven Vertrag einen gekuendigten. Eine Befristung laesst ihn aktiv.
  elsif new.ende_datum is not null
        and new.ende_datum >= v_heute
        and new.kuendigungsdatum is not null
        and new.status = 'aktiv' then
    new.status := 'gekuendigt';

  -- Ende entfernt: nur zuruecksetzen, solange keine Kuendigung vorliegt. Eine fristlose Kuendigung der Mahnstufe 3
  -- steht seit 30.11.2026 nur in raeumungsfrist_bis (ende_datum bleibt bis zur Rueckgabe leer, § 546a BGB) und haelt
  -- den Vertrag ebenso auf „gekuendigt“.
  elsif tg_op = 'UPDATE'
        and new.ende_datum is null
        and old.ende_datum is not null
        and new.status = 'gekuendigt'
        and new.kuendigungsdatum is null
        and new.raeumungsfrist_bis is null then
    new.status := 'aktiv';
  end if;

  return new;
end;
$function$
;
