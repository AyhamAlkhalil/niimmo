-- Korrespondenzanschriften: Eine deutsche Anschrift braucht eine Postleitzahl (Review 17.12.2026).
-- Der Check aus 20261217130000 ließ plz = null durch (null ~ … ist null, und ein CHECK mit null gilt als erfüllt);
-- App und Claude prüfen es schon, die Datenbank jetzt auch.

alter table public.mieter_korrespondenzanschriften
  drop constraint mieter_korrespondenzanschriften_plz_de,
  add constraint mieter_korrespondenzanschriften_plz_de check (land <> 'DE' or (plz is not null and plz ~ '^[0-9]{5}$'));
