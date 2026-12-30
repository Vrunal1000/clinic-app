CREATE FUNCTION clinic.initial_draft() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO public.tariff_versions(establishment_id,version) VALUES (NEW.id,1);
  RETURN NEW;
END $$
-- next
CREATE TRIGGER first_version AFTER INSERT ON establishments FOR EACH ROW EXECUTE FUNCTION clinic.initial_draft()
-- next
CREATE FUNCTION clinic.guard_item() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.establishment_id,NEW.version_id,NEW.id) IS DISTINCT FROM
      (OLD.establishment_id,OLD.version_id,OLD.id) THEN
    RAISE EXCEPTION 'Cannot move a tariff item' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM public.tariff_versions WHERE id=coalesce(NEW.version_id,OLD.version_id)
    AND establishment_id=coalesce(NEW.establishment_id,OLD.establishment_id) AND status='draft' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tariff is immutable' USING ERRCODE='23514'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  NEW.updated_at:=now();
  RETURN NEW;
END $$
-- next
CREATE TRIGGER guard_item BEFORE INSERT OR UPDATE OR DELETE ON tariff_items FOR EACH ROW EXECUTE FUNCTION clinic.guard_item()
-- next
CREATE FUNCTION clinic.publish(t uuid) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.tariff_versions; next_id uuid;
BEGIN
  IF clinic.member(t,true) IS NOT TRUE THEN RAISE EXCEPTION 'Owner required' USING ERRCODE='42501'; END IF;
  SELECT * INTO d FROM public.tariff_versions WHERE establishment_id=t AND status='draft' FOR UPDATE;
  IF d.id IS NULL OR NOT EXISTS(SELECT FROM public.tariff_items WHERE version_id=d.id AND is_active)
    OR EXISTS(SELECT FROM public.tariff_items WHERE version_id=d.id AND is_active
      AND (trim(name_en)='' OR trim(name_mr)='' OR trim(name_hi)='')) THEN
    RAISE EXCEPTION 'Active rates need all three names' USING ERRCODE='P1001';
  END IF;
  UPDATE public.tariff_versions SET status='superseded' WHERE establishment_id=t AND status='published';
  UPDATE public.tariff_versions SET status='published',published_at=now() WHERE id=d.id;
  INSERT INTO public.tariff_versions(establishment_id,version) VALUES(t,d.version+1) RETURNING id INTO next_id;
  INSERT INTO public.tariff_items(establishment_id,version_id,category,code,name_en,name_mr,name_hi,
    description_en,description_mr,description_hi,standard_rate_paise,min_rate_paise,max_rate_paise,is_active)
  SELECT t,next_id,category,code,name_en,name_mr,name_hi,description_en,description_mr,description_hi,
    standard_rate_paise,min_rate_paise,max_rate_paise,is_active FROM public.tariff_items WHERE version_id=d.id;
  RETURN d.version;
END $$
-- next
CREATE FUNCTION clinic.guard_line() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.establishment_id,NEW.bill_id,NEW.version_id) IS DISTINCT FROM
      (OLD.establishment_id,OLD.bill_id,OLD.version_id) THEN
    RAISE EXCEPTION 'Cannot move a bill line' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM public.bills WHERE id=coalesce(NEW.bill_id,OLD.bill_id)
    AND establishment_id=coalesce(NEW.establishment_id,OLD.establishment_id) AND status='draft' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bill is not editable' USING ERRCODE='23514'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  SELECT i.standard_rate_paise INTO NEW.published_rate_paise FROM public.tariff_items i
    JOIN public.tariff_versions v ON v.id=i.version_id
    WHERE i.establishment_id=NEW.establishment_id AND i.id=NEW.tariff_item_id
      AND i.version_id=NEW.version_id AND i.is_active AND v.status='published' FOR SHARE OF v;
  IF NOT FOUND OR NEW.billed_rate_paise>NEW.published_rate_paise THEN
    RAISE EXCEPTION 'A current published rate is required and cannot be exceeded' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$
-- next
CREATE TRIGGER guard_line BEFORE INSERT OR UPDATE OR DELETE ON bill_items FOR EACH ROW EXECUTE FUNCTION clinic.guard_line()
-- next
CREATE FUNCTION clinic.guard_bill() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='DELETE' OR (TG_OP='INSERT' AND NEW.status<>'draft') THEN
    RAISE EXCEPTION 'Keep bill history and start as draft' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.status='finalized' AND NEW.status='cancelled' AND length(trim(NEW.cancel_reason))>=3
      AND to_jsonb(NEW)-ARRAY['status','cancel_reason']=to_jsonb(OLD)-ARRAY['status','cancel_reason'] THEN
      RETURN NEW;
    END IF;
    IF OLD.status<>'draft' OR NEW.status='cancelled' OR
      (NEW.id,NEW.establishment_id,NEW.version_id,NEW.created_at,NEW.replaces_bill_id) IS DISTINCT FROM
      (OLD.id,OLD.establishment_id,OLD.version_id,OLD.created_at,OLD.replaces_bill_id) THEN
      RAISE EXCEPTION 'Bill cannot be changed' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW.replaces_bill_id IS NOT NULL AND NOT EXISTS(SELECT FROM public.bills
    WHERE establishment_id=NEW.establishment_id AND id=NEW.replaces_bill_id AND status='cancelled') THEN
    RAISE EXCEPTION 'Only cancelled bills can be replaced' USING ERRCODE='23514';
  END IF;
  -- Serialize per-clinic numbering, then hold the publication stable until commit.
  PERFORM 1 FROM public.establishments WHERE id=NEW.establishment_id AND is_active
    AND subscription_tier IN ('practice','hospital') FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Billing plan required' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM public.tariff_versions WHERE id=NEW.version_id AND establishment_id=NEW.establishment_id
    AND status='published' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stale tariff' USING ERRCODE='23514'; END IF;
  NEW.cancel_reason:=NULL;
  IF NEW.status='finalized' THEN
    SELECT sum(quantity*billed_rate_paise) INTO NEW.total_paise FROM public.bill_items
      WHERE establishment_id=NEW.establishment_id AND bill_id=NEW.id;
    IF NEW.total_paise IS NULL THEN RAISE EXCEPTION 'Empty invoice' USING ERRCODE='23514'; END IF;
    SELECT coalesce(max(invoice_number),0)+1 INTO NEW.invoice_number FROM public.bills WHERE establishment_id=NEW.establishment_id;
    NEW.finalized_at:=now();
  ELSE
    NEW.total_paise:=0;
    NEW.invoice_number:=NULL;
    NEW.finalized_at:=NULL;
  END IF;
  RETURN NEW;
END $$
-- next
CREATE TRIGGER guard_bill BEFORE INSERT OR UPDATE OR DELETE ON bills FOR EACH ROW EXECUTE FUNCTION clinic.guard_bill()
-- next
GRANT INSERT,UPDATE ON bills,bill_items TO clinic_runtime
-- next
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA clinic FROM PUBLIC
-- next
GRANT EXECUTE ON FUNCTION clinic.actor(),clinic.member(uuid,boolean),clinic.platform(),
  clinic.credentials(text),clinic.login_attempt(text,int),clinic.site(text,text),clinic.storefront(text,text),
  clinic.publish(uuid),clinic.verify_domain(uuid,text,uuid) TO clinic_runtime
