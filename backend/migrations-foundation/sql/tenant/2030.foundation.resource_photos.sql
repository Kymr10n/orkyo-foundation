-- @migration-class: expand

-- Resource photos: a picture on any resource, stored like a site floorplan (migration 1500).
--
-- Widens the two CHECK constraints: a resource can own assets, and 'photo' is an asset type.
-- The partial unique index that kept one floorplan per site becomes a plain unique index
-- over (tenant, owner, asset type) — one asset of each type per owner — which is what the
-- upsert in AssetRepository relies on for every type, so it needs no per-type predicate.
-- Widening a CHECK and replacing an index leave the previous release working: its
-- ON CONFLICT ... WHERE asset_type = 'floorplan' infers the plain index too.

BEGIN;

ALTER TABLE public.assets DROP CONSTRAINT assets_owner_type_check;
ALTER TABLE public.assets ADD CONSTRAINT assets_owner_type_check
    CHECK (owner_type IN ('site', 'resource'));

ALTER TABLE public.assets DROP CONSTRAINT assets_asset_type_check;
ALTER TABLE public.assets ADD CONSTRAINT assets_asset_type_check
    CHECK (asset_type IN ('floorplan', 'photo'));

COMMIT;

-- After COMMIT, so the index builds run outside a transaction, which CONCURRENTLY requires. The
-- runner does not wrap scripts, so these statements run in autocommit (precedent: 1980).
-- The new unique index exists before the old partial one goes, so the upsert's ON CONFLICT
-- always has an index to infer.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ux_assets_owner_asset_type
    ON public.assets (tenant_id, owner_type, owner_id, asset_type);

DROP INDEX CONCURRENTLY IF EXISTS public.ux_assets_owner_asset_type_floorplan;

-- The resource list and the search join a row to its photo without a tenant in hand (the
-- connection is the tenant's), so the lookup needs an index that does not lead with it.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_assets_owner_asset_type
    ON public.assets (owner_type, owner_id, asset_type);
