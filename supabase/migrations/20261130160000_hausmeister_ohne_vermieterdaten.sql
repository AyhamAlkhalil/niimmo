-- Hausmeister ohne Vermieter-Bankdaten und Vertragszuordnungen (30.11.2026, Nachtrag zur Abnahmeprüfung)
--
-- Nach 20261130140000 las das Hausmeister-Konto (externe Firma) per REST weiterhin `vermieter` (Miet- und
-- Kautions-IBAN, Steuernummer der Gesellschaften), `mietvertrag_einheiten` (Teilmieten, Bemerkungen) und
-- `betriebskosten_verlauf`. Weder die Hausmeister-Ansicht noch seine vier MCP-Zählerwerkzeuge lesen diese Tabellen
-- (geprüft am 30.11.2026); sie dienen nur Vertragsentwurf, Vertrags-PDF und Betriebskostenabrechnung der Admins.
-- Lesen daher nur noch für Admins. Schreibrechte waren schon admin-only bzw. laufen über Trigger.
-- Wiederholbar: jede Policy wird vorher entfernt.

drop policy if exists "Authenticated users can read vermieter" on public.vermieter;
drop policy if exists "Nur Admin liest Vermieter" on public.vermieter;
create policy "Nur Admin liest Vermieter" on public.vermieter
  for select to authenticated using (public.is_admin(auth.uid()));

drop policy if exists "Authenticated users can read mietvertrag_einheiten" on public.mietvertrag_einheiten;
drop policy if exists "Nur Admin liest Vertragseinheiten" on public.mietvertrag_einheiten;
create policy "Nur Admin liest Vertragseinheiten" on public.mietvertrag_einheiten
  for select to authenticated using (public.is_admin(auth.uid()));

drop policy if exists "Angemeldete lesen den Betriebskostenverlauf" on public.betriebskosten_verlauf;
drop policy if exists "Nur Admin liest den Betriebskostenverlauf" on public.betriebskosten_verlauf;
create policy "Nur Admin liest den Betriebskostenverlauf" on public.betriebskosten_verlauf
  for select to authenticated using (public.is_admin(auth.uid()));
