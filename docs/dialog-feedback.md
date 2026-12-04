# Dialog & mutation feedback

Single source of truth for how a save/create/update/delete reports back to the user (success toast,
error toast) and refreshes the UI (react-query cache invalidation). **Do not hand-roll `toast.*` or
`invalidateQueries` in a dialog's `onSuccess`/`onError`** — declare intent via `meta` and let the
central `MutationCache` do it once, in one place.

## Shared dialog scaffolds (don't hand-roll the shell)

- **Simple form dialogs** use [`FormDialog`](../frontend/src/components/ui/FormDialog.tsx): it owns the
  Dialog shell, header, scrollable body, inline `ErrorAlert`, and the Cancel/Submit footer with
  `canEdit` gating (via [`DialogFormFooter`](../frontend/src/components/ui/DialogFormFooter.tsx)). Pass
  `title`/`description` (ReactNode), the fields as `children`, and
  `onSubmit`/`isSubmitting`/`submitLabel`/`submitDisabled`/`error`. Don't re-create `Dialog` +
  `DialogFooter` + Save button by hand. Examples: Department/JobTitle/Site/Criterion/User dialogs.
- **Criterion/skill/capability assignment editors** use the shared
  [`CriterionAssignmentEditor`](../frontend/src/components/capabilities/CriterionAssignmentEditor.tsx)
  (PersonSkillsEditor, SpaceCapabilitiesEditor, GroupCapabilitiesEditor are thin wrappers). The
  diff-and-batch save logic lives in [`capability-diff.ts`](../frontend/src/components/capabilities/capability-diff.ts)
  (`diffCapabilityAssignments(existing, desired, mode)`); `mode` is `upsert` (person/space) or
  `add-new` (group, backend insert-only).
- **Genuinely special dialogs are exempt.** The `frontend/eslint.config.js` allowlist of the
  raw-`Dialog` ban is the exemption list. This list copies it:
  - Command palette: `CommandPalette`.
  - Shared assignment editor: `CriterionAssignmentEditor`.
  - List pickers: `ResourceGroupMembersEditor`.
  - Read-only or per-item state-machine views: `ResourceAssignmentDialog`, `ScheduleSlotDialog`,
    `RawTokenDialog` in `api-tokens/token-ui.tsx`, the feedback detail view in `FeedbackTab`, and
    the zoomed floorplan in `CollapsibleFloorplan`.
  - Compound sub-forms and special flows: `FeedbackButton`, `PasswordSection`, `PresetSettings`,
    `ImportExportDialog` and `FloorplanUploadDialog`.

  A new exemption needs the same triage and an entry in both lists. A dialog with a title,
  fields, an inline error and a Cancel/Save footer is not exempt. It uses `FormDialog`.

## The mechanism

The shared `queryClient` ([query-client.ts](../frontend/src/lib/core/query-client.ts)) has a
`MutationCache` (`createFeedbackMutationCache`) that reads each mutation's `meta`:

```ts
useMutation({
  mutationFn: () => saveThing(...),
  meta: {
    successMessage: 'Thing saved',          // success toast (omit to stay silent)
    errorMessage: 'Failed to save thing',   // error toast title (defaults to "Something went wrong")
    invalidates: [['things'], ['thing', id]], // query keys to refetch, prefix-style (exact:false)
  },
  // onSuccess/onError are ONLY for non-feedback side-effects:
  onSuccess: () => onOpenChange(false),     // close dialog, reset form, call onSaved()
  onError: (err) => setError(err.message),  // inline ErrorAlert; see rule 4 on the toast
});
```

The `mutationMeta` shape is typed via a `declare module '@tanstack/react-query'` augmentation in
`query-client.ts`, so `meta` is checked at compile time.

`successMessage` may be a **function** `(data, variables) => string` when the toast text depends on
the mutation result or its input — so a dynamic message still lives in `meta` rather than a
hand-rolled `onSuccess` toast:

```ts
meta: { successMessage: (_data, email) => `Confirmation email sent to ${email}. Check your inbox.` },
```

`errorMessage` can also be a function `(variables) => string`. The error toast title then names
the item that failed, for example one queued child request of a new group.

## Rules

1. A mutation that wants feedback declares `meta`; it must **not** also call `toast.*` itself
   (that would double-fire — the cache runs in addition to per-mutation callbacks).
2. The global **error** toast only fires when a mutation opted in (`successMessage` or `errorMessage`
   present). Mutations with no `meta` are untouched — safe to leave legacy/silent mutations alone.
3. Set `meta.invalidates` to the query key(s) the data is actually read under — grep the consuming
   `useQuery` before guessing. Editors that load via `useEffect` (not `useQuery`) have no cached
   consumer; omit `invalidates` (the toast is the only feedback).
4. **One surface per error.** A failure is reported inline or by toast, never both. A dialog
   that stays open on failure shows the message in its own `ErrorAlert` and declares
   `meta.suppressErrorToast: true`, because the person is already looking at the dialog;
   its `onError` keeps `setError(...)` and drops nothing else. A dialog that closes itself
   on failure keeps the toast, because its inline alert goes away with it.
   A dialog on `useEntityFormDialog` gets its save mutation from a domain hook. That hook
   declares the suppression. The full rule,
   including the query case, is in [frontend/ARCHITECTURE.md](../frontend/ARCHITECTURE.md).
5. Client-side validation that never calls the mutation (e.g. "email required") may toast directly —
   it isn't a mutation result.

## Exceptions

- **None for page-level CRUD.** `RequestsPage` was the documented exception (callback handlers with
  manual toasts and reloads); its move, delete and save are `useMutation` with `meta` since 2026-09,
  with `REQUEST_DERIVED_QUERY_KEYS` as the invalidation set.
- **A result the server reports as success but the person reads as failure** — the AI key test
  returning `ok: false` with a reason — toasts from the handler, because `meta` cannot turn a
  resolved mutation into an error toast.

Full-CRUD entities (criteria, sites) are NOT an exception: their hooks ([useCriteria.ts](../frontend/src/hooks/useCriteria.ts),
[useSites.ts](../frontend/src/hooks/useSites.ts)) declare `meta` per mutation like everything else.
(A `createCrudHooks` factory was once planned for these but never built — `meta` is the single
mechanism.)

## Tests

Components whose save flows through `useMutation` must render under
`createTestQueryWrapper({ feedback: true })` ([test-utils.tsx](../frontend/src/test-utils.tsx)) so the
MutationCache fires in tests exactly as in production. Mock `sonner` and assert `toast.success`/
`toast.error` as before — the toast now originates from the cache, not the component. The mechanism
itself is covered by [query-client.test.ts](../frontend/src/lib/core/query-client.test.ts).
