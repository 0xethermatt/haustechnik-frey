-- Update 01.12.2026: Alle Mitarbeiter sehen die komplette Kundenliste (Aufträge und Berichte bleiben beschränkt).
-- Beliebig oft ausführbar. Im Supabase SQL Editor komplett einfügen und „Run“ klicken. Erwartet: „Success. No rows returned“.

create or replace function public.darf_kunde_sehen(p_customer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.ist_buero() or public.ist_mitglied()
$$;
