-- @migration-class: data

-- The person type's icon becomes the single figure. Migration 1660 gave it 'Users', the two
-- heads, chosen for the sidebar entry where "People" was a collection; in front of one person
-- in a list or a search hit it read as a group. The sidebar's Assets entry now has its own
-- symbol, so nothing needs the plural here. Only rows still on the shipped value change: a
-- tenant that picked its own icon keeps it.

UPDATE public.resource_types SET icon = 'User' WHERE key = 'person' AND icon = 'Users';
