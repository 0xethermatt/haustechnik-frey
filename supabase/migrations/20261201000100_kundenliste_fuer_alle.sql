-- Kundenliste für alle Mitarbeiter: Jedes aktive Teammitglied sieht alle Kunden und deren Einsatzorte
-- (Name, Adresse, Telefon, E-Mail, Notiz). Aufträge, Berichte, Zeiten und Fotos bleiben wie bisher auf
-- zugewiesene bzw. selbst angelegte Aufträge beschränkt. Ändern und Archivieren darf weiterhin nur das Büro.
create or replace function public.darf_kunde_sehen(p_customer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.ist_buero() or public.ist_mitglied()
$$;
