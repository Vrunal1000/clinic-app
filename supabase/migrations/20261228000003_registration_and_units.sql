-- Units come from a fixed list so every displayed rate can be shown in all three languages.
alter table public.tariff_items add constraint tariff_unit_known check (unit in
  ('', 'per visit', 'per sitting', 'per test', 'per procedure', 'per day', 'per hour', 'per item'));

-- Replaces the current registration atomically. Runs with the caller's permissions, so RLS applies.
create function public.replace_registration(p_tenant uuid, p_kind public.registration_kind, p_number text,
  p_issued date, p_expires date, p_certificate text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare v_id uuid; v_old text;
begin
  select certificate_path into v_old from public.registrations where tenant_id = p_tenant and is_current and number = p_number;
  update public.registrations set is_current = false where tenant_id = p_tenant and is_current;
  insert into public.registrations (tenant_id, kind, number, issued_on, expires_on, certificate_path)
  values (p_tenant, p_kind, p_number, p_issued, p_expires, coalesce(p_certificate, v_old)) returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.replace_registration(uuid, public.registration_kind, text, date, date, text) from public, anon;
grant execute on function public.replace_registration(uuid, public.registration_kind, text, date, date, text) to authenticated;
