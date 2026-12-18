-- Applied after every schema migration. Idempotent: safe to run any number of times.
-- Any public table with an `org_id` column gets row-level security, grants,
-- an audit trigger and a touch trigger without further code.

CREATE SCHEMA IF NOT EXISTS app;

CREATE OR REPLACE FUNCTION app.current_org_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.org_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app.current_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'trackr_app') THEN
    CREATE ROLE trackr_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO trackr_app;
GRANT USAGE ON SCHEMA app TO trackr_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO trackr_app;

-- Sets updated_at / updated_by on every update, created_by on insert.
CREATE OR REPLACE FUNCTION app.touch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := coalesce(NEW.created_by, app.current_user_id());
  END IF;
  NEW.updated_at := now();
  NEW.updated_by := app.current_user_id();
  RETURN NEW;
END $$;

-- One counter per organization, raised by every audited write in the same transaction.
-- The web app compares it before reusing a cached dataset, so a cached page is never older
-- than the last committed change. Kept in the app schema so the loop below leaves it alone.
CREATE TABLE IF NOT EXISTS app.data_version (
  org_id uuid PRIMARY KEY,
  version bigint NOT NULL DEFAULT 0
);
ALTER TABLE app.data_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.data_version FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON app.data_version;
CREATE POLICY org_isolation ON app.data_version FOR SELECT USING (org_id = app.current_org_id());
GRANT SELECT ON app.data_version TO trackr_app;

-- Runs with the owner's rights so the application role can read the counter but never set it.
CREATE OR REPLACE FUNCTION app.bump_version(org uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS $$
  INSERT INTO app.data_version (org_id, version) VALUES (org, 1)
  ON CONFLICT (org_id) DO UPDATE SET version = app.data_version.version + 1;
$$;
REVOKE ALL ON FUNCTION app.bump_version(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.bump_version(uuid) TO trackr_app;

-- Writes one audit_log row per insert or update, in the same transaction.
CREATE OR REPLACE FUNCTION app.audit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  new_row jsonb := to_jsonb(NEW);
  old_row jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END;
  org uuid;
  act text;
BEGIN
  org := CASE WHEN TG_TABLE_NAME = 'organization'
              THEN (new_row->>'id')::uuid
              ELSE (new_row->>'org_id')::uuid END;
  act := CASE
    WHEN TG_OP = 'INSERT' THEN 'insert'
    WHEN old_row->>'deleted_at' IS NULL AND new_row->>'deleted_at' IS NOT NULL THEN 'soft_delete'
    ELSE 'update' END;
  INSERT INTO public.audit_log (org_id, actor_id, entity_type, entity_id, action, before, after)
  VALUES (org, app.current_user_id(), TG_TABLE_NAME, (new_row->>'id')::uuid, act, old_row, new_row);
  PERFORM app.bump_version(org);
  RETURN NULL;
END $$;

DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables tb
      ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'org_id' AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY org_isolation ON public.%I USING (org_id = app.current_org_id()) WITH CHECK (org_id = app.current_org_id())', t);

    IF t = 'audit_log' THEN
      -- Append-only for the application.
      EXECUTE format('GRANT SELECT, INSERT ON public.%I TO trackr_app', t);
    ELSE
      -- No DELETE: rows are soft-deleted through deleted_at.
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO trackr_app', t);
      EXECUTE format('DROP TRIGGER IF EXISTS trg_touch ON public.%I', t);
      EXECUTE format(
        'CREATE TRIGGER trg_touch BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION app.touch()', t);
      EXECUTE format('DROP TRIGGER IF EXISTS trg_audit ON public.%I', t);
      -- Derived data and logs are not audited: they are reproducible or are themselves a log.
      IF t NOT IN ('metric_snapshot', 'raw_payload', 'sync_run', 'import_row_error', 'file_blob',
                   'share_link_access', 'insight_finding_event', 'tenant_message',
                   -- Secrets must never be copied into the audit log; the ANAF call log is itself a log.
                   'connection_secret', 'anaf_log') THEN
        EXECUTE format(
          'CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION app.audit()', t);
      END IF;
    END IF;
  END LOOP;
END $$;

-- organization: the row id is the org id.
ALTER TABLE public.organization ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON public.organization;
CREATE POLICY org_isolation ON public.organization
  USING (id = app.current_org_id()) WITH CHECK (id = app.current_org_id());
GRANT SELECT, INSERT, UPDATE ON public.organization TO trackr_app;
DROP TRIGGER IF EXISTS trg_audit ON public.organization;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE ON public.organization
  FOR EACH ROW EXECUTE FUNCTION app.audit();

-- membership: a signed-in user can also list their own memberships, to pick an organization.
DROP POLICY IF EXISTS own_membership ON public.membership;
CREATE POLICY own_membership ON public.membership FOR SELECT
  USING (user_id = app.current_user_id());

-- app_user is global. A user sees themself and the members of the current organization.
ALTER TABLE public.app_user ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_user FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_select ON public.app_user;
CREATE POLICY user_select ON public.app_user FOR SELECT USING (
  id = app.current_user_id()
  OR EXISTS (SELECT 1 FROM public.membership m WHERE m.user_id = app_user.id)
);
DROP POLICY IF EXISTS user_insert ON public.app_user;
CREATE POLICY user_insert ON public.app_user FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS user_update ON public.app_user;
CREATE POLICY user_update ON public.app_user FOR UPDATE
  USING (id = app.current_user_id()) WITH CHECK (id = app.current_user_id());
GRANT SELECT, INSERT, UPDATE ON public.app_user TO trackr_app;

-- Global reference data (no org_id): readable by everyone, written by the sync worker.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fx_rate', 'reference_rate'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS reference_all ON public.%I', t);
    EXECUTE format('CREATE POLICY reference_all ON public.%I USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO trackr_app', t);
  END LOOP;
END $$;

-- A unit cannot be let twice for overlapping periods (soft-deleted rows excluded).
CREATE EXTENSION IF NOT EXISTS btree_gist;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'lease_unit_no_overlap') THEN
    ALTER TABLE public.lease_unit ADD CONSTRAINT lease_unit_no_overlap
      EXCLUDE USING gist (unit_id WITH =, daterange(from_date, to_date, '[]') WITH &&)
      WHERE (deleted_at IS NULL);
  END IF;
END $$;

-- Authentication role. Owns access to the auth schema; the application role has none.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'trackr_auth') THEN
    CREATE ROLE trackr_auth NOLOGIN NOBYPASSRLS;
  END IF;
END $$;
GRANT USAGE ON SCHEMA auth TO trackr_auth;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO trackr_auth;
GRANT USAGE ON SCHEMA public TO trackr_auth;
GRANT SELECT, INSERT, UPDATE ON public.app_user TO trackr_auth;
REVOKE ALL ON SCHEMA auth FROM trackr_app;
DROP POLICY IF EXISTS auth_all ON public.app_user;
CREATE POLICY auth_all ON public.app_user TO trackr_auth USING (true) WITH CHECK (true);

-- Lets background jobs iterate over organizations. Returns ids only.
CREATE OR REPLACE FUNCTION app.list_org_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM public.organization WHERE deleted_at IS NULL
$$;
REVOKE ALL ON FUNCTION app.list_org_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.list_org_ids() TO trackr_app;

-- Currency conversion at the official rate on or before a date (earliest rate if none before).
CREATE OR REPLACE FUNCTION app.ron_per_unit(cur text, d date) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN cur = 'RON' THEN 1::numeric ELSE coalesce(
    (SELECT ron_per_unit FROM public.fx_rate WHERE currency = cur AND rate_date <= d ORDER BY rate_date DESC LIMIT 1),
    (SELECT ron_per_unit FROM public.fx_rate WHERE currency = cur ORDER BY rate_date ASC LIMIT 1)) END
$$;
CREATE OR REPLACE FUNCTION app.convert(amount numeric, cur text, target text, d date) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN cur = target OR amount IS NULL THEN amount
              ELSE amount * app.ron_per_unit(cur, d) / app.ron_per_unit(target, d) END
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO trackr_app;
REVOKE EXECUTE ON FUNCTION app.list_org_ids() FROM PUBLIC;

-- Share links: resolves a token hash to its organization and scope without an org context.
-- Returns nothing for a revoked, expired or unknown link.
CREATE OR REPLACE FUNCTION app.resolve_share_link(hash text)
RETURNS TABLE (id uuid, org_id uuid, scope_type text, scope_id uuid, mask_tenant_names boolean, expires_at timestamptz, label text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id, s.org_id, s.scope_type, s.scope_id, s.mask_tenant_names, s.expires_at, s.label
  FROM public.share_link s
  WHERE s.token_hash = hash AND s.revoked_at IS NULL AND s.deleted_at IS NULL AND s.expires_at > now()
$$;
REVOKE ALL ON FUNCTION app.resolve_share_link(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_share_link(text) TO trackr_app;

-- GDPR erasure for a tenant who is a natural person: the financial records stay,
-- the person does not. Also scrubs the person's details from the audit trail.
CREATE OR REPLACE FUNCTION app.anonymise_tenant(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  org uuid := app.current_org_id();
BEGIN
  IF org IS NULL THEN RAISE EXCEPTION 'no organization context'; END IF;
  IF NOT EXISTS (SELECT 1 FROM tenant WHERE id = target AND org_id = org) THEN
    RAISE EXCEPTION 'tenant not found';
  END IF;
  UPDATE tenant SET name = 'Anonymised tenant', tax_id = NULL, address = NULL, notes = NULL WHERE id = target AND org_id = org;
  UPDATE tenant_note SET body = 'Anonymised', deleted_at = now() WHERE tenant_id = target AND org_id = org;
  UPDATE tenant_message SET to_email = 'anonymised', body = 'Anonymised', subject = 'Anonymised' WHERE tenant_id = target AND org_id = org;
  UPDATE contact SET name = 'Anonymised', email = NULL, phone = NULL, deleted_at = now()
    WHERE tenant_id = target AND org_id = org;
  UPDATE payment SET payer_name = NULL, payer_iban = NULL WHERE tenant_id = target AND org_id = org;
  UPDATE audit_log
    SET before = CASE WHEN before IS NULL THEN NULL ELSE before - 'name' - 'tax_id' - 'email' - 'phone' - 'payer_name' - 'payer_iban' - 'address' - 'notes' - 'body' END,
        after  = CASE WHEN after  IS NULL THEN NULL ELSE after  - 'name' - 'tax_id' - 'email' - 'phone' - 'payer_name' - 'payer_iban' - 'address' - 'notes' - 'body' END
    WHERE org_id = org AND (
      (entity_type = 'tenant' AND entity_id = target)
      OR (entity_type = 'contact' AND entity_id IN (SELECT id FROM contact WHERE tenant_id = target))
      OR (entity_type = 'tenant_note' AND entity_id IN (SELECT id FROM tenant_note WHERE tenant_id = target))
      OR (entity_type = 'payment' AND entity_id IN (SELECT id FROM payment WHERE tenant_id = target)));
  INSERT INTO audit_log (org_id, actor_id, entity_type, entity_id, action)
    VALUES (org, app.current_user_id(), 'tenant', target, 'anonymise');
END $$;
REVOKE ALL ON FUNCTION app.anonymise_tenant(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.anonymise_tenant(uuid) TO trackr_app;

-- The two SECURITY DEFINER lookups above run as the migration role. Row-level security is
-- forced for that role too, so it needs an explicit, read-only policy on exactly the two
-- tables those functions read. The application role is not affected.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['organization', 'share_link'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS definer_read ON public.%I', t);
    EXECUTE format('CREATE POLICY definer_read ON public.%I FOR SELECT TO %I USING (true)', t, current_user);
  END LOOP;
END $$;
