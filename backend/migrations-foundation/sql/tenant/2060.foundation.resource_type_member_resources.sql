-- @migration-class: expand

-- resource_types.member_resources_enabled is the per-type switch that mirrors every workspace
-- member into one resource of the type (resources.linked_user_id, migration 1700). Off by
-- default everywhere: a tenant migration cannot see the control plane's member list, so the
-- backfill runs when an admin turns the switch on, not here.
--
-- Two invariants live in the database because only the database is race-safe:
--   * the type must carry directory details and must be mobile (no geometry) — a station has
--     a fixed place and cannot stand for a person;
--   * at most one type per tenant has the switch on, because a user links to at most one
--     resource (uq_resources_linked_user).
--
-- Rollback: drop the index, the constraint and the column.

ALTER TABLE public.resource_types
    ADD COLUMN IF NOT EXISTS member_resources_enabled BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.resource_types.member_resources_enabled IS
    'Every workspace member gets one resource of this type, linked to their account. One type per tenant.';

ALTER TABLE public.resource_types
    DROP CONSTRAINT IF EXISTS ck_resource_types_member_resources_need_directory;
ALTER TABLE public.resource_types
    ADD CONSTRAINT ck_resource_types_member_resources_need_directory
    CHECK (NOT member_resources_enabled OR (has_directory_profile AND NOT has_geometry));

CREATE UNIQUE INDEX IF NOT EXISTS uq_resource_types_one_member_type
    ON public.resource_types ((true)) WHERE member_resources_enabled;
