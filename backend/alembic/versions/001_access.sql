-- Each block is one asyncpg statement. The migration role owns the narrow
-- definer functions; the API role cannot change policies or bypass FORCE RLS.
CREATE SCHEMA clinic
-- next
REVOKE ALL ON SCHEMA clinic FROM PUBLIC
-- next
GRANT USAGE ON SCHEMA clinic TO clinic_runtime
-- next
CREATE FUNCTION clinic.actor() RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$
-- next
CREATE FUNCTION clinic.platform() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM public.users WHERE id=clinic.actor() AND role='superadmin' AND is_active)
$$
-- next
CREATE FUNCTION clinic.member(t uuid, manager boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND EXISTS (SELECT FROM public.users u JOIN public.establishments e ON e.id=u.establishment_id
      WHERE u.id=clinic.actor() AND u.establishment_id=t AND u.is_active AND e.is_active
        AND (NOT manager OR u.role='clinic_owner'))
$$
-- next
CREATE TABLE clinic.login_limits (key text PRIMARY KEY, hits int NOT NULL, expires_at timestamptz NOT NULL)
-- next
CREATE FUNCTION clinic.login_attempt(k text, quota int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n int;
BEGIN
  DELETE FROM clinic.login_limits WHERE expires_at < now();
  INSERT INTO clinic.login_limits VALUES (k,1,now()+interval '5 minutes')
    ON CONFLICT (key) DO UPDATE SET hits=clinic.login_limits.hits+1 RETURNING hits INTO n;
  RETURN n <= quota;
END $$
-- next
CREATE FUNCTION clinic.credentials(login text) RETURNS TABLE(id uuid, hashed_password text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id, u.hashed_password FROM public.users u LEFT JOIN public.establishments e ON e.id=u.establishment_id
    WHERE u.email=login AND u.is_active AND (u.role='superadmin' OR e.is_active)
$$
-- next
CREATE FUNCTION clinic.site(hostname text, root_host text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT e.slug FROM public.establishments e WHERE e.is_active AND e.is_published
   AND CASE WHEN right(hostname,length(root_host)+1)='.' || root_host
     THEN e.slug = left(hostname, length(hostname)-length(root_host)-1)
     ELSE hostname <> root_host AND e.custom_domain=hostname AND e.domain_verified_at IS NOT NULL END
$$
-- next
CREATE FUNCTION clinic.storefront(hostname text, root_host text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'establishment', (SELECT to_jsonb(profile) FROM (SELECT e.slug,e.name_en,e.name_mr,e.name_hi,
      e.facility_type,e.medicine_system,e.registration_status,e.registration_number,
      e.registration_valid_until,e.certificate_file_url,e.address,e.district,e.municipal_body,
      e.phone,e.emergency_phone,e.grievance_officer_name,e.grievance_officer_contact) profile),
    'practitioners', COALESCE((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.display_order,d.full_name)
      FROM (SELECT full_name,qualifications,council_name,council_reg_number,specialization,
        consultation_timings,display_order FROM public.practitioners
        WHERE establishment_id=e.id AND is_active) d),'[]'),
    'tariffs', COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.category,i.code)
      FROM (SELECT category,code,name_en,name_mr,name_hi,description_en,description_mr,description_hi,
        (standard_rate_paise / 100.0)::numeric(12,2)::text AS standard_rate_inr
        FROM public.tariff_items WHERE establishment_id=e.id AND version_id=v.id AND is_active) i),'[]'),
    'tariff_version',v.version,'published_at',v.published_at,
    'compliance',jsonb_build_object('registration_status',CASE
      WHEN e.registration_status='applied' THEN 'applied'
      WHEN e.registration_valid_until < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'expired'
      ELSE 'valid' END, 'translations_complete', v.id IS NOT NULL AND
        trim(e.name_en)<>'' AND trim(e.name_mr)<>'' AND trim(e.name_hi)<>''))
  FROM public.establishments e LEFT JOIN public.tariff_versions v
    ON v.establishment_id=e.id AND v.status='published'
  WHERE e.slug=clinic.site(hostname,root_host)
$$
-- next
CREATE FUNCTION clinic.audit_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r jsonb := to_jsonb(coalesce(NEW,OLD));
BEGIN
  INSERT INTO public.audit_log(establishment_id,actor_id,action,entity,entity_id)
    VALUES (CASE WHEN TG_TABLE_NAME='establishments' THEN (r->>'id')::uuid
                 ELSE (r->>'establishment_id')::uuid END, clinic.actor(), TG_OP,TG_TABLE_NAME,(r->>'id')::uuid);
  RETURN NULL;
END $$
-- next
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['establishments','users','practitioners','tariff_versions','tariff_items','bills','bill_items','audit_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,clinic_runtime',t);
    IF t <> 'audit_log' THEN
      EXECUTE format('CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON public.%I
                      FOR EACH ROW EXECUTE FUNCTION clinic.audit_change()',t);
    END IF;
    IF t IN ('practitioners','tariff_versions','tariff_items','bills','bill_items') THEN
      EXECUTE format('CREATE POLICY tenant_read ON public.%I FOR SELECT TO clinic_runtime
                      USING (clinic.member(establishment_id))',t);
      EXECUTE format('CREATE POLICY tenant_write ON public.%I FOR ALL TO clinic_runtime
                      USING (clinic.member(establishment_id,true)) WITH CHECK (clinic.member(establishment_id,true))',t);
    END IF;
  END LOOP;
END $$
-- next
CREATE POLICY read_actor ON users FOR SELECT TO clinic_runtime USING (id=clinic.actor() AND is_active)
-- next
CREATE POLICY provision_owner ON users FOR INSERT TO clinic_runtime WITH CHECK (clinic.platform() AND role='clinic_owner')
-- next
CREATE POLICY platform_directory ON establishments FOR ALL TO clinic_runtime USING (clinic.platform()) WITH CHECK (clinic.platform())
-- next
CREATE POLICY own_profile ON establishments FOR SELECT TO clinic_runtime USING (clinic.member(id))
-- next
CREATE POLICY edit_profile ON establishments FOR UPDATE TO clinic_runtime USING (clinic.member(id,true)) WITH CHECK (clinic.member(id,true))
-- next
CREATE POLICY audit_read ON audit_log FOR SELECT TO clinic_runtime USING (clinic.member(establishment_id,true))
-- next
GRANT SELECT (id,email,full_name,role,establishment_id,is_active,created_at), INSERT (email,full_name,hashed_password,role,establishment_id) ON users TO clinic_runtime
-- next
GRANT SELECT,INSERT,UPDATE ON establishments TO clinic_runtime
-- next
GRANT SELECT,INSERT,UPDATE ON practitioners,tariff_items TO clinic_runtime
-- next
GRANT SELECT ON tariff_versions,bills,bill_items,audit_log TO clinic_runtime
-- next
CREATE FUNCTION clinic.protect_profile() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NEW.id<>OLD.id OR NEW.slug<>OLD.slug OR NEW.created_at<>OLD.created_at THEN
    RAISE EXCEPTION 'Immutable establishment identity' USING ERRCODE='23514';
  END IF;
  IF current_user='clinic_runtime' AND NOT clinic.platform() AND
    (NEW.subscription_tier,NEW.is_active) IS DISTINCT FROM (OLD.subscription_tier,OLD.is_active) THEN
    RAISE EXCEPTION 'Platform operation required' USING ERRCODE='42501';
  END IF;
  IF NEW.custom_domain IS DISTINCT FROM OLD.custom_domain THEN
    NEW.domain_verified_at := NULL;
    NEW.domain_token := gen_random_uuid();
  ELSIF current_user='clinic_runtime' AND
      (NEW.domain_verified_at,NEW.domain_token) IS DISTINCT FROM (OLD.domain_verified_at,OLD.domain_token) THEN
    RAISE EXCEPTION 'Domain verification required' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$
-- next
CREATE TRIGGER protect_profile BEFORE UPDATE ON establishments FOR EACH ROW EXECUTE FUNCTION clinic.protect_profile()
-- next
CREATE FUNCTION clinic.verify_domain(t uuid, host text, challenge uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.establishments SET domain_verified_at=now()
    WHERE id=t AND clinic.member(t,true) AND custom_domain=host AND domain_token=challenge;
  RETURN FOUND;
END $$
