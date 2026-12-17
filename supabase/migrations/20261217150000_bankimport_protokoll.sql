-- 17.12.2026: Bankimport nachvollziehbar und idempotent (Bericht docs/bankimport.md).
--
-- Befund: Beim Reimport vom 14.12.2026 (März 2026, 2025, Jan.–Nov. 2026) galten 840 Buchungen als neu. Gut 780 fehlten
-- wirklich, rund 45 standen in anderer Schreibweise schon im Bestand und sind jetzt doppelt. Warum eine Buchung fehlte,
-- ließ sich nur noch indirekt rekonstruieren: zahlungen wusste nicht, aus welcher Datei und von welchem eigenen Konto
-- sie kam, und csv_uploads zählte nur die gespeicherten Zeilen — nicht, wie viele die Datei hatte, wie viele als
-- vorhanden galten und welche nicht lesbar waren. Die Originaldateien liegen nirgends.
--
-- Diese Migration ändert keine Finanzdaten. Sie ergänzt:
--   zahlungen.csv_upload_id      aus welchem Import die Buchung stammt (Altbestand: leer)
--   zahlungen.import_schluessel  SHA-256 über Tag, Cent, IBAN, Text, Name, Auftragskonto und laufende Nummer gleicher
--                                Zeilen (_shared/bankabgleich.ts importSchluessel). Eindeutig: dieselbe Datei zweimal
--                                oder zwei gleichzeitige Übernahmen legen keine Buchung doppelt an. Altbestand: leer —
--                                dort gleicht die App über den Inhalt ab (gleicheAb).
--   zahlungen.auftragskonto      eigenes Konto der Buchung, wenn die CSV es nennt (Exporte über mehrere Konten)
--   zahlungen.wertstellungsdatum Wertstellung aus der CSV (bisher nur für die Duplikatprüfung gelesen, nie gespeichert)
--   csv_uploads.*                Prüfsumme der Datei, Zeilen der Datei, nicht lesbare Zeilen, vorhanden, abweichend
--                                vorhanden, unsicher, neu, Fehler, Protokoll je Zeile; Status „laeuft“, solange die
--                                Übernahme schreibt — bricht sie ab, bleibt der Import sichtbar unvollständig.

alter table public.zahlungen add column if not exists csv_upload_id uuid;
alter table public.zahlungen add column if not exists import_schluessel text;
alter table public.zahlungen add column if not exists auftragskonto text;
alter table public.zahlungen add column if not exists wertstellungsdatum date;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'zahlungen_csv_upload_id_fkey') then
    alter table public.zahlungen
      add constraint zahlungen_csv_upload_id_fkey foreign key (csv_upload_id) references public.csv_uploads (id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'zahlungen_import_schluessel_form') then
    alter table public.zahlungen
      add constraint zahlungen_import_schluessel_form check (import_schluessel is null or import_schluessel ~ '^[0-9a-f]{64}$');
  end if;
end $$;

create unique index if not exists zahlungen_import_schluessel_eindeutig
  on public.zahlungen (import_schluessel) where import_schluessel is not null;
create index if not exists zahlungen_csv_upload_id on public.zahlungen (csv_upload_id) where csv_upload_id is not null;
-- Abgleich und Prüfmodus laden den Bestand je Zeitraum
create index if not exists zahlungen_buchungsdatum on public.zahlungen (buchungsdatum);

comment on column public.zahlungen.csv_upload_id is 'Import (csv_uploads), aus dem die Buchung stammt; Altbestand vor dem 17.12.2026 leer.';
comment on column public.zahlungen.import_schluessel is 'Eindeutiger Schlüssel der Bankbuchung (_shared/bankabgleich.ts importSchluessel); verhindert doppeltes Anlegen.';
comment on column public.zahlungen.auftragskonto is 'Eigenes Konto der Buchung laut CSV (IBAN Auftragskonto), wenn angegeben.';
comment on column public.zahlungen.wertstellungsdatum is 'Wertstellung laut CSV, wenn angegeben.';

alter table public.csv_uploads add column if not exists datei_sha256 text;
alter table public.csv_uploads add column if not exists zeilen_datei integer;
alter table public.csv_uploads add column if not exists zeilen_uebersprungen integer;
alter table public.csv_uploads add column if not exists anzahl_vorhanden integer;
alter table public.csv_uploads add column if not exists anzahl_abweichend integer;
alter table public.csv_uploads add column if not exists anzahl_unsicher integer;
alter table public.csv_uploads add column if not exists anzahl_neu integer;
alter table public.csv_uploads add column if not exists anzahl_fehler integer;
alter table public.csv_uploads add column if not exists protokoll jsonb;
alter table public.csv_uploads add column if not exists abgeschlossen_am timestamptz;
alter table public.csv_uploads add column if not exists hochgeladen_von uuid default auth.uid();

create index if not exists csv_uploads_datei_sha256 on public.csv_uploads (datei_sha256) where datei_sha256 is not null;

comment on column public.csv_uploads.anzahl_datensaetze is 'Gespeicherte Buchungen dieses Imports (unverändert seit 2025).';
comment on column public.csv_uploads.status is 'laeuft | verarbeitet | teilweise_fehlgeschlagen (laeuft ohne abgeschlossen_am = abgebrochen).';
comment on column public.csv_uploads.protokoll is 'Je Dateizeile: Status (vorhanden/abweichend/unsicher/neu/gespeichert/fehler/uebersprungen), Bezug, Grund.';

notify pgrst, 'reload schema';
