-- @migration-class: expand

-- resource_types.photos_enabled is the per-type switch for the photo migration 2030 added.
-- Off by default: a machine type rarely wants a portrait column. Types with directory
-- details (people) get it on, which is where the demo and most tenants want faces. Switching
-- it off keeps a stored photo but hides it: reads report no photo and an upload is refused.
--
-- Rollback: drop the column.

ALTER TABLE public.resource_types
    ADD COLUMN IF NOT EXISTS photos_enabled BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.resource_types.photos_enabled IS
    'Resources of this type carry a photo, shown in lists and search; uploads are refused when off.';

UPDATE public.resource_types SET photos_enabled = true WHERE has_directory_profile;
