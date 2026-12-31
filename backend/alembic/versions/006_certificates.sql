-- Keep object identifiers out of the establishment/profile API. Only the current
-- owner can replace a pointer; an invalidated pointer can never reactivate itself.
CREATE TABLE clinic.certificates (
  establishment_id uuid PRIMARY KEY REFERENCES public.establishments(id),
  id uuid NOT NULL UNIQUE,
  content_type text NOT NULL CHECK (content_type IN ('application/pdf','image/png','image/jpeg')),
  invalidated boolean NOT NULL DEFAULT false
)
-- next
ALTER TABLE clinic.certificates ENABLE ROW LEVEL SECURITY
-- next
ALTER TABLE clinic.certificates FORCE ROW LEVEL SECURITY
-- next
CREATE POLICY owner_certificate ON clinic.certificates FOR ALL TO clinic_runtime
  USING (clinic.member(establishment_id,true))
  WITH CHECK (clinic.member(establishment_id,true))
-- next
GRANT SELECT,INSERT,DELETE ON clinic.certificates TO clinic_runtime
-- next
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON clinic.certificates
  FOR EACH ROW EXECUTE FUNCTION clinic.audit_change()
-- next
-- One A4 poster per immutable version; no public request can enqueue a render.
-- Fail oversized jobs instead of truncating rates or failing the publication.
CREATE FUNCTION clinic.limit_poster() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  -- A concurrent profile edit must either commit before this publication, or
  -- see its new poster in invalidate_documents(). Never render an unseen edit.
  IF TG_OP='INSERT' THEN
    PERFORM 1 FROM public.establishments WHERE id=NEW.establishment_id FOR SHARE;
  END IF;
  IF EXISTS(SELECT FROM public.tariff_items WHERE version_id=NEW.version_id AND is_active
            OFFSET 2000 LIMIT 1) THEN
    NEW.status:='failed';
    NEW.error:='ROW_LIMIT';
  END IF;
  RETURN NEW;
END $$
-- next
CREATE TRIGGER limit_poster BEFORE INSERT OR UPDATE OF status ON clinic.tariff_jobs
  FOR EACH ROW WHEN (NEW.kind='poster' AND NEW.status='queued')
  EXECUTE FUNCTION clinic.limit_poster()
-- next
CREATE FUNCTION clinic.invalidate_documents() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF (NEW.registration_number,NEW.registration_status,NEW.registration_issued_on,NEW.registration_valid_until)
       IS DISTINCT FROM
     (OLD.registration_number,OLD.registration_status,OLD.registration_issued_on,OLD.registration_valid_until)
     OR (NEW.certificate_file_url IS NOT NULL AND NEW.certificate_file_url IS DISTINCT FROM OLD.certificate_file_url)
  THEN
    UPDATE clinic.certificates SET invalidated=true WHERE establishment_id=NEW.id AND NOT invalidated;
  END IF;
  -- The other poster inputs (rates, version, publication time and slug) are immutable.
  -- Reset the lease as well so an in-flight render of the old profile cannot win.
  IF (NEW.name_en,NEW.name_mr,NEW.name_hi,NEW.address,NEW.phone) IS DISTINCT FROM
     (OLD.name_en,OLD.name_mr,OLD.name_hi,OLD.address,OLD.phone)
  THEN
    UPDATE clinic.tariff_jobs j SET status='queued',available_at=now(),attempts=0,
      lease=NULL,result=NULL,error=NULL,displayed=false
    FROM public.tariff_versions v WHERE j.establishment_id=NEW.id AND j.kind='poster'
      AND j.version_id=v.id AND v.status='published';
  END IF;
  RETURN NULL;
END $$
-- next
CREATE TRIGGER invalidate_documents AFTER UPDATE ON public.establishments
  FOR EACH ROW EXECUTE FUNCTION clinic.invalidate_documents()
-- next
-- Prior builds did not invalidate the poster on profile edits.
UPDATE clinic.tariff_jobs j SET status='queued',available_at=now(),attempts=0,
  lease=NULL,result=NULL,error=NULL,displayed=false
FROM public.tariff_versions v WHERE j.version_id=v.id AND j.kind='poster' AND v.status='published'
-- next
CREATE FUNCTION clinic.public_certificate(hostname text,root_host text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('slug',e.slug,'tenant',e.id,'id',c.id,'content_type',c.content_type)
    FROM public.establishments e JOIN clinic.certificates c ON c.establishment_id=e.id
    WHERE e.slug=clinic.site(hostname,root_host) AND e.registration_status<>'applied'
      AND NOT c.invalidated AND e.certificate_file_url IS NULL
$$
-- next
CREATE FUNCTION clinic.public_rate_card(hostname text,root_host text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('slug',e.slug,'tenant',e.id,'version',v.version,
    'key',CASE WHEN j.status='ready' THEN j.result->>'key' END)
  FROM public.establishments e
  JOIN public.tariff_versions v ON v.establishment_id=e.id AND v.status='published'
  LEFT JOIN clinic.tariff_jobs j ON j.establishment_id=e.id AND j.kind='poster'
    AND j.version_id=v.id AND j.request_id=v.id
  WHERE e.slug=clinic.site(hostname,root_host)
$$
-- next
REVOKE ALL ON FUNCTION clinic.public_certificate(text,text),clinic.public_rate_card(text,text),
  clinic.invalidate_documents(),clinic.limit_poster() FROM PUBLIC
-- next
GRANT EXECUTE ON FUNCTION clinic.public_certificate(text,text),
  clinic.public_rate_card(text,text) TO clinic_runtime
