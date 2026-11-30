-- 30.11.2026 (Abnahmeprüfung, Befund 2.1): Ausschlussfrist der Betriebskostenabrechnung am Zeitpunkt der Mitteilung.
--
-- § 556 Abs. 3 S. 2 und 3 BGB: Die Abrechnung muss dem Mieter bis zum Ablauf des 31.12. des Folgejahres mitgeteilt
-- sein, sonst ist eine Nachforderung ausgeschlossen. Bis heute hing der Ausschluss in der App am Tag, an dem jemand
-- „Alle BKA-Salden eintragen“ klickte: Eine am 15.12. rechtzeitig versandte Abrechnung verlor am 04.01. still alle
-- Nachzahlungen. Den Zeitpunkt der Mitteilung kannte die Datenbank nicht verlässlich — versandt_am und pdf_erstellt_am
-- überschreibt jeder erneute Versand (Upsert aus NebenkostenStep3Abrechnung.saveAbrechnungRecord).
--
-- Als Mitteilung zählt (Review 30.11.2026):
--   - ein E-Mail-Versand (versandt_am). Die App schreibt ihn erst, wenn der Mailserver die Mail angenommen hat;
--     Zeitpunkt ist die Serverzeit (now()), nicht die Uhr des Browsers.
--   - der vom Nutzer bestätigte Zugang per Post oder Bote (neu: post_zugestellt_am). Maßgeblich ist das bestätigte
--     Zugangsdatum, nicht der Tag der Bestätigung.
--   Ein bloß erstelltes PDF (pdf_erstellt_am) ist keine Mitteilung — es kann eine Vorschau gewesen sein.
--
-- Neu, nur von diesem Trigger geführt (was ein Aufrufer mitschickt, zählt nicht):
--   erstmals_mitgeteilt_am  früheste Mitteilung, nie später gesetzt
--   fristgerechter_saldo    Saldo der letzten Mitteilung vor Fristende; null = nicht rechtzeitig mitgeteilt.
--                           Die App trägt höchstens diesen Betrag als Nachzahlung ein (utils/nebenkostenFrist.ts).
-- Fristende ist 01.01. des übernächsten Jahres, 0:00 Uhr deutscher Zeit (exklusiv).
--
-- Das alte Frontend schreibt weiter dieselben Felder; der Trigger ergänzt die neuen Spalten. Live ist die Tabelle leer
-- (30.11.2026); der Nachtrag unten gilt für Zeilen, die zwischen Push und Einspielen entstehen.

alter table public.nebenkosten_abrechnungen
  add column if not exists post_zugestellt_am date,
  add column if not exists erstmals_mitgeteilt_am timestamptz,
  add column if not exists fristgerechter_saldo numeric;

comment on column public.nebenkosten_abrechnungen.post_zugestellt_am is
  'Vom Nutzer bestätigter Zugang der Abrechnung per Post oder Bote (Zugangsdatum). Nur einmal setzbar, später nur auf ein späteres Datum.';
comment on column public.nebenkosten_abrechnungen.erstmals_mitgeteilt_am is
  'Erste Mitteilung an den Mieter: angenommener E-Mail-Versand (Serverzeit) oder bestätigter Zugang per Post. Nur der Trigger nebenkosten_abrechnung_mitteilung_merken setzt sie.';
comment on column public.nebenkosten_abrechnungen.fristgerechter_saldo is
  'Saldo der letzten Mitteilung vor Ablauf der Frist (§ 556 Abs. 3 BGB, 31.12. des Folgejahres); null = nicht rechtzeitig mitgeteilt. Obergrenze der eingetragenen Nachzahlung.';

-- Bestand vor dem Trigger nachtragen: nur E-Mail-Versand zählt
update public.nebenkosten_abrechnungen a
   set erstmals_mitgeteilt_am = a.versandt_am,
       fristgerechter_saldo = case
         when a.versandt_am < (make_date(a.abrechnungsjahr + 2, 1, 1)::timestamp at time zone 'Europe/Berlin')
         then a.saldo
       end
 where a.erstmals_mitgeteilt_am is null
   and a.versandt_am is not null;

create or replace function public.nebenkosten_abrechnung_mitteilung_merken()
returns trigger
language plpgsql
set search_path = public
as $function$
declare
  -- Ablauf des 31.12. des Folgejahres in deutscher Zeit (exklusiv: 01.01. des übernächsten Jahres, 0:00 Uhr)
  v_frist_ende timestamptz := (make_date(new.abrechnungsjahr + 2, 1, 1)::timestamp at time zone 'Europe/Berlin');
  v_mail       timestamptz;
  v_post       timestamptz;
  v_zeitpunkt  timestamptz;
begin
  if tg_op = 'INSERT' then
    new.erstmals_mitgeteilt_am := null;
    new.fristgerechter_saldo := null;
    if new.versandt_am is not null then
      v_mail := now();
    end if;
    if new.post_zugestellt_am is not null then
      v_post := new.post_zugestellt_am::timestamp at time zone 'Europe/Berlin';
    end if;
  else
    new.erstmals_mitgeteilt_am := old.erstmals_mitgeteilt_am;
    new.fristgerechter_saldo := old.fristgerechter_saldo;
    if new.versandt_am is not null and new.versandt_am is distinct from old.versandt_am then
      v_mail := now();
    end if;
    if new.post_zugestellt_am is distinct from old.post_zugestellt_am then
      -- Ein bestätigter Zugang lässt sich nicht zurücknehmen oder vorverlegen — sonst ließe sich die Frist nachträglich
      -- „retten“. Ein späteres Datum (erneuter Postversand einer geänderten Abrechnung) ist eine neue Mitteilung.
      if old.post_zugestellt_am is not null
         and (new.post_zugestellt_am is null or new.post_zugestellt_am < old.post_zugestellt_am) then
        raise exception 'Der bestätigte Zugang per Post lässt sich nicht zurücknehmen oder vorverlegen.' using errcode = 'P0001';
      end if;
      v_post := new.post_zugestellt_am::timestamp at time zone 'Europe/Berlin';
    end if;
  end if;

  if v_post is not null then
    if new.post_zugestellt_am > public.heute_berlin() then
      raise exception 'Der Zugang kann nicht in der Zukunft liegen.' using errcode = 'P0001';
    end if;
    if new.post_zugestellt_am < make_date(new.abrechnungsjahr + 1, 1, 1) then
      raise exception 'Der Zugang muss nach dem Ende des Abrechnungsjahres liegen.' using errcode = 'P0001';
    end if;
    if new.pdf_erstellt_am is null then
      raise exception 'Ohne erstelltes PDF gibt es keinen Postversand zu bestätigen.' using errcode = 'P0001';
    end if;
  end if;

  -- Jede Mitteilung vor Fristende ersetzt den rechtzeitigen Saldo (auch eine Korrektur zugunsten des Mieters); danach
  -- bleibt der zuletzt rechtzeitig mitgeteilte stehen. Die früheste Mitteilung bleibt die früheste.
  foreach v_zeitpunkt in array array_remove(array[v_post, v_mail], null) loop
    new.erstmals_mitgeteilt_am := least(coalesce(new.erstmals_mitgeteilt_am, v_zeitpunkt), v_zeitpunkt);
    if v_zeitpunkt < v_frist_ende then
      new.fristgerechter_saldo := new.saldo;
    end if;
  end loop;
  return new;
end;
$function$;

drop trigger if exists nebenkosten_abrechnung_mitteilung_merken on public.nebenkosten_abrechnungen;
create trigger nebenkosten_abrechnung_mitteilung_merken
  before insert or update on public.nebenkosten_abrechnungen
  for each row execute function public.nebenkosten_abrechnung_mitteilung_merken();
