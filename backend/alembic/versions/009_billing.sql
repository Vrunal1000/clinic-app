CREATE TABLE estimates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  establishment_id uuid NOT NULL REFERENCES establishments(id),
  version_id uuid NOT NULL,
  patient_name varchar NOT NULL CHECK (length(trim(patient_name)) BETWEEN 1 AND 160),
  patient_phone varchar NOT NULL DEFAULT '' CHECK (length(patient_phone)<=30),
  reason varchar NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  status varchar NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','consented','declined')),
  number bigint,
  issued_at timestamptz,
  total_paise bigint NOT NULL DEFAULT 0,
  clinic_snapshot jsonb,
  decision_name varchar,
  relation varchar,
  method varchar CHECK (method IN ('signed_screen','signed_paper')),
  decided_at timestamptz,
  FOREIGN KEY(establishment_id,version_id) REFERENCES tariff_versions(establishment_id,id),
  UNIQUE(establishment_id,version_id,id),
  UNIQUE(establishment_id,number)
)
-- next
CREATE INDEX ix_estimates_establishment_id ON estimates(establishment_id)
-- next
CREATE TABLE estimate_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  establishment_id uuid NOT NULL REFERENCES establishments(id),
  version_id uuid NOT NULL,
  estimate_id uuid NOT NULL,
  tariff_item_id uuid,
  description varchar NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 200),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 10000),
  unit_price_paise bigint NOT NULL CHECK (unit_price_paise BETWEEN 0 AND 10000000000),
  FOREIGN KEY(establishment_id,version_id,estimate_id) REFERENCES estimates(establishment_id,version_id,id),
  FOREIGN KEY(establishment_id,version_id,tariff_item_id) REFERENCES tariff_items(establishment_id,version_id,id),
  UNIQUE(establishment_id,version_id,id)
)
-- next
CREATE INDEX ix_estimate_lines_establishment_id ON estimate_lines(establishment_id)
-- next
CREATE INDEX ix_estimate_parent ON estimate_lines(establishment_id,estimate_id)
-- next
ALTER TABLE bills ADD COLUMN clinic_snapshot jsonb, ADD COLUMN idempotency_key uuid,
  ADD COLUMN revision uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD CONSTRAINT uq_finalize_key UNIQUE(establishment_id,idempotency_key)
-- next
ALTER TABLE bill_items ALTER COLUMN tariff_item_id DROP NOT NULL,
  ADD COLUMN kind varchar NOT NULL DEFAULT 'tariff',
  ADD COLUMN description varchar,
  ADD COLUMN estimate_line_id uuid,
  ADD COLUMN emergency_reason varchar,
  ADD FOREIGN KEY(establishment_id,version_id,estimate_line_id)
    REFERENCES estimate_lines(establishment_id,version_id,id),
  ADD CONSTRAINT line_kind CHECK (
    (kind='tariff' AND tariff_item_id IS NOT NULL AND estimate_line_id IS NULL AND emergency_reason IS NULL)
    OR (kind='additional' AND tariff_item_id IS NULL AND estimate_line_id IS NOT NULL AND emergency_reason IS NULL)
    OR (kind='emergency' AND tariff_item_id IS NULL AND estimate_line_id IS NULL
      AND emergency_reason IS NOT NULL AND length(trim(emergency_reason)) BETWEEN 1 AND 1000))
-- next
CREATE INDEX ix_bill_consent ON bill_items(establishment_id,estimate_line_id)
-- next
-- Backfill descriptions from immutable tariffs, never fabricate a historical clinic
-- profile. Pre-migration invoices without a snapshot are not printable.
ALTER TABLE bill_items DISABLE TRIGGER USER
-- next
UPDATE bill_items b SET description=i.name_en FROM tariff_items i
  WHERE i.establishment_id=b.establishment_id AND i.version_id=b.version_id AND i.id=b.tariff_item_id
-- next
ALTER TABLE bill_items ENABLE TRIGGER USER
-- next
ALTER TABLE bill_items ALTER COLUMN description SET NOT NULL
-- next
CREATE FUNCTION clinic.billing_allowed(t uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT clinic.member(t) AND EXISTS (SELECT FROM public.establishments
    WHERE id=t AND is_active AND subscription_tier IN ('practice','hospital'))
$$
-- next
DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['estimates','estimate_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tab);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',tab);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,clinic_runtime',tab);
    EXECUTE format('GRANT SELECT ON public.%I TO clinic_runtime',tab);
    EXECUTE format('CREATE POLICY tenant_read ON public.%I FOR SELECT TO clinic_runtime
                    USING (clinic.billing_allowed(establishment_id))',tab);
    EXECUTE format('CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION clinic.audit_change()',tab);
  END LOOP;
  -- A restrictive policy also applies to the pre-existing owner FOR ALL policy.
  FOREACH tab IN ARRAY ARRAY['bills','bill_items'] LOOP
    EXECUTE format('CREATE POLICY paid_plan ON public.%I AS RESTRICTIVE TO clinic_runtime
                    USING (clinic.billing_allowed(establishment_id))',tab);
  END LOOP;
END $$
-- next
-- Serialize number assignment, finalization and cancellation per clinic. Read
-- committed gets a fresh snapshot after the lock, including other invoices.
CREATE FUNCTION clinic.billing_lock(t uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE profile jsonb;
BEGIN
  IF clinic.member(t) IS NOT TRUE THEN
    RAISE EXCEPTION 'Clinic member required' USING ERRCODE='42501';
  END IF;
  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'Billing requires read committed' USING ERRCODE='40001';
  END IF;
  PERFORM 1 FROM public.users WHERE id=clinic.actor() AND is_active AND establishment_id=t FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inactive actor' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object('name_en',name_en,'address',address,'phone',phone,
                           'registration_number',registration_number)
    INTO profile FROM public.establishments WHERE id=t AND is_active
      AND subscription_tier IN ('practice','hospital') FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Billing plan required' USING ERRCODE='23514',CONSTRAINT='PLAN_REQUIRED'; END IF;
  RETURN profile;
END $$
-- next
CREATE FUNCTION clinic.current_tariff(t uuid,v uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE current_id uuid;
BEGIN
  SELECT id INTO current_id FROM public.tariff_versions WHERE establishment_id=t
    AND status='published' AND (v IS NULL OR id=v) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stale tariff' USING ERRCODE='23514',CONSTRAINT='TARIFF_SUPERSEDED'; END IF;
  RETURN current_id;
END $$
-- next
CREATE FUNCTION clinic.billing_name(label text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  -- Ignore spacing, invisible format characters and label separators, but
  -- preserve punctuation between digits (e.g. a decimal dose or a range).
  SELECT regexp_replace(lower(regexp_replace(normalize(label,NFKC),
    U&'[[:space:]\00AD\200B-\200F\202A-\202E\2060-\206F\FEFF]+','','g')),
    U&'(?<![0-9])[._,\2010-\2015-]|[._,\2010-\2015-](?![0-9])','','g')
$$
-- next
-- An explicit link and a free-text name can point to different rates. Apply
-- both caps; use the lowest match across active translations, never max_rate.
CREATE FUNCTION clinic.billing_cap(t uuid,v uuid,label text,item uuid,price bigint) RETURNS bigint
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE cap bigint; linked bigint; normalized text:=clinic.billing_name(label);
BEGIN
  IF item IS NOT NULL THEN
    SELECT standard_rate_paise INTO linked FROM public.tariff_items
      WHERE establishment_id=t AND id=item AND version_id=v AND is_active;
    IF NOT FOUND THEN
      IF EXISTS(SELECT FROM public.tariff_items WHERE establishment_id=t AND id=item AND version_id<>v) THEN
        RAISE EXCEPTION 'Stale tariff' USING ERRCODE='23514',CONSTRAINT='TARIFF_SUPERSEDED';
      END IF;
      RAISE EXCEPTION 'Unknown tariff item' USING ERRCODE='23514',CONSTRAINT='NOT_FOUND';
    END IF;
  END IF;
  IF label IS NOT NULL THEN
    IF normalized='' THEN RAISE EXCEPTION 'Description required' USING ERRCODE='23514'; END IF;
    SELECT min(standard_rate_paise) INTO cap FROM public.tariff_items
      WHERE establishment_id=t AND version_id=v AND is_active AND normalized IN
        (clinic.billing_name(name_en),clinic.billing_name(name_mr),clinic.billing_name(name_hi));
  END IF;
  cap:=least(linked,cap,10000000000);
  IF price>cap THEN
    RAISE EXCEPTION 'Price exceeds published tariff' USING ERRCODE='23514',CONSTRAINT='RATE_EXCEEDS_TARIFF';
  END IF;
  RETURN cap;
END $$
-- next
CREATE FUNCTION clinic.guard_estimate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE profile jsonb;
BEGIN
  IF TG_OP='DELETE' OR (TG_OP='INSERT' AND NEW.status<>'draft') THEN
    RAISE EXCEPTION 'Estimate history is immutable' USING ERRCODE='23514',CONSTRAINT='DOCUMENT_LOCKED';
  END IF;
  profile:=clinic.billing_lock(NEW.establishment_id);
  IF TG_OP='INSERT' THEN
    IF clinic.billing_name(NEW.patient_name)='' OR clinic.billing_name(NEW.reason)='' THEN
      RAISE EXCEPTION 'Patient and reason required' USING ERRCODE='23514';
    END IF;
    PERFORM clinic.current_tariff(NEW.establishment_id,NEW.version_id);
    NEW.total_paise:=0;
    NEW.number:=NULL;
    NEW.issued_at:=NULL;
    NEW.clinic_snapshot:=NULL;
    NEW.decision_name:=NULL;
    NEW.relation:=NULL;
    NEW.method:=NULL;
    NEW.decided_at:=NULL;
  ELSIF OLD.status='draft' AND NEW.revision IS DISTINCT FROM OLD.revision AND
      to_jsonb(NEW)-'revision'=to_jsonb(OLD)-'revision' THEN
    -- Only the revision may change when the line trigger touches the parent.
    NEW.revision:=gen_random_uuid();
  ELSIF OLD.status='draft' AND NEW.status='issued' AND
      to_jsonb(NEW)-'status'=to_jsonb(OLD)-'status' THEN
    PERFORM clinic.current_tariff(NEW.establishment_id,NEW.version_id);
    SELECT sum(quantity*unit_price_paise) INTO NEW.total_paise FROM public.estimate_lines
      WHERE establishment_id=NEW.establishment_id AND estimate_id=NEW.id;
    IF NEW.total_paise IS NULL THEN RAISE EXCEPTION 'Empty estimate' USING ERRCODE='23514'; END IF;
    SELECT coalesce(max(number),0)+1 INTO NEW.number FROM public.estimates
      WHERE establishment_id=NEW.establishment_id;
    NEW.issued_at:=clock_timestamp();
    NEW.clinic_snapshot:=profile;
  ELSIF OLD.status='issued' AND NEW.status IN ('consented','declined') AND
      to_jsonb(NEW)-ARRAY['status','decision_name','relation','method']=
      to_jsonb(OLD)-ARRAY['status','decision_name','relation','method'] THEN
    IF coalesce(length(trim(NEW.decision_name)),0) NOT BETWEEN 1 AND 160 OR
       coalesce(length(trim(NEW.relation)),0) NOT BETWEEN 1 AND 100 OR NEW.method IS NULL OR
       clinic.billing_name(NEW.decision_name)='' OR clinic.billing_name(NEW.relation)='' THEN
      RAISE EXCEPTION 'Incomplete decision' USING ERRCODE='23514';
    END IF;
    NEW.decided_at:=clock_timestamp();
  ELSE
    RAISE EXCEPTION 'Estimate locked' USING ERRCODE='23514',CONSTRAINT='DOCUMENT_LOCKED';
  END IF;
  RETURN NEW;
END $$
-- next
CREATE TRIGGER guard_estimate BEFORE INSERT OR UPDATE OR DELETE ON estimates
  FOR EACH ROW EXECUTE FUNCTION clinic.guard_estimate()
-- next
CREATE FUNCTION clinic.guard_estimate_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE row_data public.estimate_lines:=coalesce(NEW,OLD);
BEGIN
  PERFORM clinic.billing_lock(row_data.establishment_id);
  UPDATE public.estimates SET revision=DEFAULT WHERE establishment_id=row_data.establishment_id
    AND id=row_data.estimate_id AND version_id=row_data.version_id AND status='draft';
  IF NOT FOUND OR TG_OP='UPDATE' THEN
    RAISE EXCEPTION 'Estimate locked' USING ERRCODE='23514',CONSTRAINT='DOCUMENT_LOCKED';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  PERFORM clinic.current_tariff(NEW.establishment_id,NEW.version_id);
  PERFORM clinic.billing_cap(NEW.establishment_id,NEW.version_id,NEW.description,
                             NEW.tariff_item_id,NEW.unit_price_paise);
  IF (SELECT coalesce(sum(quantity*unit_price_paise),0) FROM public.estimate_lines
      WHERE establishment_id=NEW.establishment_id AND estimate_id=NEW.estimate_id)
      + NEW.quantity*NEW.unit_price_paise > 9007199254740991 THEN
    RAISE EXCEPTION 'Total too large' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$
-- next
CREATE TRIGGER guard_estimate_line BEFORE INSERT OR UPDATE OR DELETE ON estimate_lines
  FOR EACH ROW EXECUTE FUNCTION clinic.guard_estimate_line()
-- next
-- Drafts do not reserve consent. Count the proposed line, its siblings and all
-- finalized invoices, excluding this line during edits / final validation.
CREATE FUNCTION clinic.check_consent(t uuid,v uuid,b uuid,line uuid,ref uuid,
    patient text,phone text,qty integer,price bigint) RETURNS public.estimate_lines
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE accepted public.estimate_lines; used bigint;
BEGIN
  SELECT * INTO accepted FROM public.estimate_lines WHERE establishment_id=t AND id=ref;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown estimate line' USING ERRCODE='23514',CONSTRAINT='NOT_FOUND'; END IF;
  IF accepted.version_id<>v THEN
    RAISE EXCEPTION 'Stale tariff' USING ERRCODE='23514',CONSTRAINT='TARIFF_SUPERSEDED';
  END IF;
  IF NOT EXISTS (SELECT FROM public.estimates WHERE establishment_id=t AND id=accepted.estimate_id
      AND status='consented' AND patient_name=patient AND patient_phone=phone) THEN
    RAISE EXCEPTION 'No matching consent' USING ERRCODE='23514',CONSTRAINT='CONSENT_REQUIRED';
  END IF;
  SELECT coalesce(sum(i.quantity),0) INTO used FROM public.bill_items i
    JOIN public.bills h ON h.establishment_id=i.establishment_id AND h.id=i.bill_id
    WHERE i.establishment_id=t AND i.estimate_line_id=ref AND i.id IS DISTINCT FROM line
      AND (i.bill_id=b OR h.status='finalized');
  IF price>accepted.unit_price_paise OR used+qty>accepted.quantity THEN
    RAISE EXCEPTION 'Estimate exceeded' USING ERRCODE='23514',CONSTRAINT='ESTIMATE_EXCEEDED';
  END IF;
  RETURN accepted;
END $$
-- next
CREATE OR REPLACE FUNCTION clinic.guard_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE row_data public.bill_items:=coalesce(NEW,OLD); parent public.bills; accepted public.estimate_lines;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.id,NEW.establishment_id,NEW.bill_id,NEW.version_id,NEW.created_at)
      IS DISTINCT FROM (OLD.id,OLD.establishment_id,OLD.bill_id,OLD.version_id,OLD.created_at) THEN
    RAISE EXCEPTION 'Cannot move a bill line' USING ERRCODE='23514';
  END IF;
  PERFORM clinic.billing_lock(row_data.establishment_id);
  -- Lock and invalidate the review in the same transaction as every line write,
  -- including direct owner edits. A rejected line rolls back the revision too.
  UPDATE public.bills SET revision=DEFAULT WHERE establishment_id=row_data.establishment_id
    AND id=row_data.bill_id AND version_id=row_data.version_id AND status='draft'
    RETURNING * INTO parent;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bill locked' USING ERRCODE='23514',CONSTRAINT='DOCUMENT_LOCKED'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  PERFORM clinic.current_tariff(NEW.establishment_id,NEW.version_id);
  IF NEW.kind='tariff' THEN
    NEW.published_rate_paise:=clinic.billing_cap(NEW.establishment_id,NEW.version_id,NULL,
                                                 NEW.tariff_item_id,NEW.billed_rate_paise);
    SELECT name_en INTO NEW.description FROM public.tariff_items WHERE establishment_id=NEW.establishment_id
      AND version_id=NEW.version_id AND id=NEW.tariff_item_id;
  ELSIF NEW.kind='additional' THEN
    accepted:=clinic.check_consent(NEW.establishment_id,NEW.version_id,NEW.bill_id,NEW.id,
      NEW.estimate_line_id,parent.patient_name,parent.patient_phone,NEW.quantity,NEW.billed_rate_paise);
    NEW.description:=accepted.description;
    NEW.published_rate_paise:=accepted.unit_price_paise;
  ELSIF NEW.kind='emergency' THEN
    IF length(NEW.description)>200 OR coalesce(clinic.billing_name(NEW.emergency_reason),'')='' THEN
      RAISE EXCEPTION 'Emergency details required' USING ERRCODE='23514';
    END IF;
    NEW.published_rate_paise:=clinic.billing_cap(NEW.establishment_id,NEW.version_id,
                                                 NEW.description,NULL,NEW.billed_rate_paise);
  END IF;
  IF (SELECT coalesce(sum(quantity*billed_rate_paise),0) FROM public.bill_items
      WHERE establishment_id=NEW.establishment_id AND bill_id=NEW.bill_id AND id<>NEW.id)
      + NEW.quantity*NEW.billed_rate_paise > 9007199254740991 THEN
    RAISE EXCEPTION 'Total too large' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$
-- next
CREATE OR REPLACE FUNCTION clinic.guard_bill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE profile jsonb;
BEGIN
  IF TG_OP='DELETE' OR (TG_OP='INSERT' AND NEW.status<>'draft') THEN
    RAISE EXCEPTION 'Keep bill history' USING ERRCODE='23514',CONSTRAINT='DOCUMENT_LOCKED';
  END IF;
  profile:=clinic.billing_lock(NEW.establishment_id);
  IF TG_OP='UPDATE' THEN
    IF OLD.status='draft' AND NEW.revision IS DISTINCT FROM OLD.revision AND
       to_jsonb(NEW)-'revision'=to_jsonb(OLD)-'revision' THEN
      -- A line deletion must still be possible after the tariff changes.
      -- Never let even a direct owner write restore an old review token.
      NEW.revision:=gen_random_uuid();
      RETURN NEW;
    END IF;
    -- The sole tariff change allowed is an empty, stale replacement moving
    -- to the current version. Keep its identity, predecessor and patient.
    IF OLD.status='draft' AND OLD.replaces_bill_id IS NOT NULL AND NEW.version_id<>OLD.version_id
       AND to_jsonb(NEW)-'version_id'=to_jsonb(OLD)-'version_id'
       AND clinic.tariff_manager(OLD.establishment_id)
       AND NOT EXISTS(SELECT FROM public.bill_items WHERE establishment_id=OLD.establishment_id
                      AND bill_id=OLD.id) THEN
      PERFORM clinic.current_tariff(OLD.establishment_id,NEW.version_id);
      NEW.revision:=gen_random_uuid();
      INSERT INTO public.audit_log(establishment_id,actor_id,entity,entity_id,action)
        VALUES(OLD.establishment_id,clinic.actor(),'bills',OLD.id,'RESTART_REPLACEMENT');
      RETURN NEW;
    END IF;
    IF OLD.status='finalized' AND NEW.status='cancelled' AND length(trim(NEW.cancel_reason))>=3
       AND clinic.billing_name(NEW.cancel_reason)<>''
       AND to_jsonb(NEW)-ARRAY['status','cancel_reason']=to_jsonb(OLD)-ARRAY['status','cancel_reason'] THEN
      IF clinic.tariff_manager(NEW.establishment_id) IS NOT TRUE THEN
        RAISE EXCEPTION 'Admin required' USING ERRCODE='42501';
      END IF;
      RETURN NEW;
    END IF;
    IF OLD.status<>'draft' OR NEW.status='cancelled' OR
       (NEW.id,NEW.establishment_id,NEW.version_id,NEW.created_at,NEW.replaces_bill_id) IS DISTINCT FROM
       (OLD.id,OLD.establishment_id,OLD.version_id,OLD.created_at,OLD.replaces_bill_id) THEN
      RAISE EXCEPTION 'Bill locked' USING ERRCODE='23514',CONSTRAINT='DOCUMENT_LOCKED';
    END IF;
    NEW.revision:=OLD.revision;
    IF (NEW.patient_name,NEW.patient_phone) IS DISTINCT FROM (OLD.patient_name,OLD.patient_phone) THEN
      NEW.revision:=gen_random_uuid();
    END IF;
  ELSE
    NEW.revision:=gen_random_uuid();
  END IF;
  IF TG_OP='INSERT' AND NEW.replaces_bill_id IS NOT NULL AND
      (clinic.tariff_manager(NEW.establishment_id) IS NOT TRUE OR NOT EXISTS(SELECT FROM public.bills
        WHERE establishment_id=NEW.establishment_id AND id=NEW.replaces_bill_id AND status='cancelled')) THEN
    RAISE EXCEPTION 'Only cancelled bills can be replaced' USING ERRCODE='23514',CONSTRAINT='DOCUMENT_LOCKED';
  END IF;
  IF clinic.billing_name(NEW.patient_name)='' OR length(NEW.patient_phone)>30 THEN
    RAISE EXCEPTION 'Invalid patient details' USING ERRCODE='23514';
  END IF;
  PERFORM clinic.current_tariff(NEW.establishment_id,NEW.version_id);
  -- Recheck on patient edits and after waiting behind another finalizer.
  PERFORM clinic.check_consent(NEW.establishment_id,NEW.version_id,NEW.id,i.id,i.estimate_line_id,
      NEW.patient_name,NEW.patient_phone,i.quantity,i.billed_rate_paise)
    FROM public.bill_items i WHERE i.establishment_id=NEW.establishment_id AND i.bill_id=NEW.id
      AND i.kind='additional';
  NEW.cancel_reason:=NULL;
  IF NEW.status='finalized' THEN
    SELECT sum(quantity*billed_rate_paise) INTO NEW.total_paise FROM public.bill_items
      WHERE establishment_id=NEW.establishment_id AND bill_id=NEW.id;
    IF NEW.total_paise IS NULL THEN RAISE EXCEPTION 'Empty invoice' USING ERRCODE='23514'; END IF;
    SELECT coalesce(max(invoice_number),0)+1 INTO NEW.invoice_number FROM public.bills
      WHERE establishment_id=NEW.establishment_id;
    NEW.finalized_at:=clock_timestamp();
    NEW.clinic_snapshot:=profile;
  ELSE
    NEW.total_paise:=0;
    NEW.invoice_number:=NULL;
    NEW.finalized_at:=NULL;
    NEW.clinic_snapshot:=NULL;
    NEW.idempotency_key:=NULL;
  END IF;
  RETURN NEW;
END $$
-- next
-- One allowlisted command boundary. No dynamic SQL, caller-specified status,
-- prices derived from client totals, snapshot data or cross-clinic lookups.
CREATE FUNCTION clinic.billing_command(t uuid,op text,r uuid,p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v uuid; result uuid; b public.bills; e public.estimates; request_key uuid;
BEGIN
  PERFORM clinic.billing_lock(t);
  IF op IN ('cancel','reissue') AND clinic.tariff_manager(t) IS NOT TRUE THEN
    RAISE EXCEPTION 'Admin required' USING ERRCODE='42501';
  END IF;
  IF op IN ('create_bill','create_estimate') THEN
    v:=clinic.current_tariff(t,NULL);
    IF op='create_bill' THEN
      INSERT INTO public.bills(establishment_id,version_id,patient_name,patient_phone)
        VALUES(t,v,p->>'patient_name',coalesce(p->>'patient_phone','')) RETURNING id INTO result;
    ELSE
      INSERT INTO public.estimates(establishment_id,version_id,patient_name,patient_phone,reason)
        VALUES(t,v,p->>'patient_name',coalesce(p->>'patient_phone',''),p->>'reason') RETURNING id INTO result;
    END IF;
    RETURN result;
  END IF;
  IF op IN ('issue','decision','add_estimate_line','remove_estimate_line') THEN
    SELECT * INTO e FROM public.estimates WHERE establishment_id=t AND id=r FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF op='issue' THEN
      IF e.revision IS DISTINCT FROM (p->>'revision')::uuid THEN
        RAISE EXCEPTION 'Review changed estimate' USING ERRCODE='23514',CONSTRAINT='DOCUMENT_LOCKED';
      END IF;
      UPDATE public.estimates SET status='issued' WHERE establishment_id=t AND id=r;
    ELSIF op='decision' THEN
      IF (p->>'decision') NOT IN ('consented','declined') THEN
        RAISE EXCEPTION 'Invalid decision' USING ERRCODE='23514';
      END IF;
      UPDATE public.estimates SET status=p->>'decision',decision_name=p->>'name',
        relation=p->>'relation',method=p->>'method' WHERE establishment_id=t AND id=r;
    ELSIF op='add_estimate_line' THEN
      INSERT INTO public.estimate_lines(establishment_id,version_id,estimate_id,description,
                                        quantity,unit_price_paise,tariff_item_id)
        VALUES(t,e.version_id,r,p->>'description',(p->>'quantity')::int,
               (p->>'unit_price_paise')::bigint,(p->>'tariff_item_id')::uuid);
    ELSE
      DELETE FROM public.estimate_lines WHERE establishment_id=t AND estimate_id=r AND id=(p->>'line_id')::uuid;
      IF NOT FOUND THEN RETURN NULL; END IF;
    END IF;
    RETURN r;
  END IF;
  SELECT * INTO b FROM public.bills WHERE establishment_id=t AND id=r FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  CASE op
    WHEN 'patch' THEN
      UPDATE public.bills SET patient_name=coalesce(p->>'patient_name',patient_name),
        patient_phone=coalesce(p->>'patient_phone',patient_phone) WHERE establishment_id=t AND id=r;
    WHEN 'add_bill_line' THEN
      INSERT INTO public.bill_items(establishment_id,version_id,bill_id,kind,quantity,billed_rate_paise,
                                    tariff_item_id,estimate_line_id,description,emergency_reason)
        VALUES(t,b.version_id,r,p->>'kind',(p->>'quantity')::int,(p->>'unit_price_paise')::bigint,
          (p->>'tariff_item_id')::uuid,(p->>'estimate_line_id')::uuid,p->>'description',p->>'emergency_reason');
    WHEN 'remove_bill_line' THEN
      DELETE FROM public.bill_items WHERE establishment_id=t AND bill_id=r AND id=(p->>'line_id')::uuid;
      IF NOT FOUND THEN RETURN NULL; END IF;
    WHEN 'finalize' THEN
      request_key:=(p->>'key')::uuid;
      IF request_key IS NULL THEN RAISE EXCEPTION 'Missing key' USING ERRCODE='23514'; END IF;
      IF b.status='finalized' AND b.idempotency_key=request_key THEN RETURN r; END IF;
      IF b.revision IS DISTINCT FROM (p->>'revision')::uuid THEN
        RAISE EXCEPTION 'Review changed bill' USING ERRCODE='23514',CONSTRAINT='DOCUMENT_LOCKED';
      END IF;
      IF EXISTS(SELECT FROM public.bills WHERE establishment_id=t AND id<>r AND idempotency_key=request_key) THEN
        RAISE EXCEPTION 'Request key in use' USING ERRCODE='23505';
      END IF;
      UPDATE public.bills SET status='finalized',idempotency_key=request_key WHERE establishment_id=t AND id=r;
    WHEN 'cancel' THEN
      UPDATE public.bills SET status='cancelled',cancel_reason=p->>'reason' WHERE establishment_id=t AND id=r;
    WHEN 'reissue' THEN
      IF b.status<>'cancelled' THEN
        RAISE EXCEPTION 'Cancel before reissuing' USING ERRCODE='23514',CONSTRAINT='DOCUMENT_LOCKED';
      END IF;
      v:=clinic.current_tariff(t,NULL);
      SELECT id INTO result FROM public.bills WHERE establishment_id=t AND replaces_bill_id=r
        AND status='draft' AND version_id<>v FOR UPDATE;
      IF FOUND THEN
        -- Only an explicit reissue on the original resets a stale replacement.
        -- The line triggers preserve deletion audits; rollback restores all lines.
        DELETE FROM public.bill_items WHERE establishment_id=t AND bill_id=result;
        UPDATE public.bills SET version_id=v WHERE establishment_id=t AND id=result;
        RETURN result;
      END IF;
      INSERT INTO public.bills(establishment_id,version_id,patient_name,patient_phone,replaces_bill_id)
        VALUES(t,v,b.patient_name,b.patient_phone,r) RETURNING id INTO result;
      RETURN result;
    ELSE RAISE EXCEPTION 'Unknown command' USING ERRCODE='42501';
  END CASE;
  RETURN r;
END $$
-- next
-- Invoker privileges: API reads are subject to the same forced RLS as the
-- parent. Worker functions can reuse the projection without a request context.
CREATE FUNCTION clinic.billing_lines(t uuid,k text,r uuid) RETURNS TABLE(lines jsonb,total bigint)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(i)-'created_at' ORDER BY i.created_at,i.id),'[]'::jsonb),
         coalesce(sum(i.quantity*i.unit_price_paise),0)::bigint
  FROM (
    SELECT created_at,id,description,quantity,billed_rate_paise AS unit_price_paise,
           kind,estimate_line_id,tariff_item_id,emergency_reason
      FROM public.bill_items WHERE k='bill' AND establishment_id=t AND bill_id=r
    UNION ALL
    SELECT created_at,id,description,quantity,unit_price_paise,NULL,NULL,tariff_item_id,NULL
      FROM public.estimate_lines WHERE k='estimate' AND establishment_id=t AND estimate_id=r
  ) i
$$
-- next
CREATE FUNCTION clinic.patient_source(t uuid,k text,r uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
  SELECT jsonb_build_object('clinic',h.clinic_snapshot,'number',h.number,'issued_at',h.issued_at,
    'patient_name',h.patient_name,'patient_phone',h.patient_phone,'status',h.status,
    'total_paise',h.total_paise,'version',v.version,'lines',i.lines) || h.extra
  FROM (
    SELECT version_id,clinic_snapshot,invoice_number AS number,finalized_at AS issued_at,
           patient_name,patient_phone,status,total_paise,'{}'::jsonb AS extra
      FROM public.bills WHERE k='bill' AND establishment_id=t AND id=r AND status='finalized'
    UNION ALL
    SELECT version_id,clinic_snapshot,number,issued_at,patient_name,patient_phone,status,total_paise,
           jsonb_build_object('reason',reason,'decision',CASE WHEN decided_at IS NOT NULL THEN
             jsonb_build_object('name',decision_name,'relation',relation,'method',method,'decided_at',decided_at) END)
      FROM public.estimates WHERE k='estimate' AND establishment_id=t AND id=r
        AND status IN ('issued','consented','declined')
  ) h JOIN public.tariff_versions v ON v.establishment_id=t AND v.id=h.version_id
  CROSS JOIN clinic.billing_lines(t,k,r) i
  WHERE h.clinic_snapshot IS NOT NULL AND EXISTS (SELECT FROM public.establishments
    WHERE id=t AND is_active AND subscription_tier IN ('practice','hospital'))
$$
-- next
REVOKE ALL ON FUNCTION clinic.patient_source(uuid,text,uuid),clinic.billing_command(uuid,text,uuid,jsonb),
  clinic.billing_lines(uuid,text,uuid),clinic.billing_allowed(uuid),clinic.billing_lock(uuid),
  clinic.current_tariff(uuid,uuid),clinic.billing_name(text),clinic.billing_cap(uuid,uuid,text,uuid,bigint),
  clinic.check_consent(uuid,uuid,uuid,uuid,uuid,text,text,integer,bigint),
  clinic.guard_estimate(),clinic.guard_estimate_line() FROM PUBLIC,clinic_runtime
-- next
GRANT EXECUTE ON FUNCTION clinic.billing_command(uuid,text,uuid,jsonb),
  clinic.billing_lines(uuid,text,uuid),clinic.billing_allowed(uuid) TO clinic_runtime
