# Changelog

Notable changes to the shared **Orkyo Foundation** packages (`Orkyo.Foundation.*` on NuGet,
`@kymr10n/foundation` on npm). Because foundation has no runtime of its own, these entries describe
behaviour delivered to the consuming editions ([orkyo-community](https://github.com/Kymr10n/orkyo-community),
orkyo-saas). The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **First-login setup.** The administrator of a workspace that has no resource types sees "Set up
  your organization" in place of the app. The page lists the type catalog, grouped as on the Type
  catalog page, with a checkbox per type and **Select all**; **Start empty** activates nothing.
  Either choice closes the step for good (marker `onboarding.workspace_setup_completed` in
  `tenant_settings`; no migration). Members without the administrator role and break-glass sessions
  go straight in, as does everyone in a workspace that already has types. New endpoints
  `GET` and `POST /api/workspace-setup`, administrators only.

## [2.4.2] — 2026-12-29

### Security
- **`es-toolkit` 1.54.0 in the frontend lock file.** Closes CVE-2026-144776.

## [2.4.1] — 2026-12-23

### Changed
- **Demo seed: the member works at the site the app opens on.** The seeded person that carries the
  demo account's email now joins the "Assembly & Test" cohort — the first site by name, which is the
  site the app selects when none is stored — instead of Machining. The Calendar's **My tasks**
  toggle therefore changes the view a demo visitor lands on. Two seeded people swap cohorts; the
  rest of the roster, and the position-based personas, are unchanged.

## [2.4.0] — 2026-12-20

### Added
- **"My tasks" on the Calendar.** When a resource type carries the switch "Members are listed here"
  and the signed-in account has its linked resource, the Calendar tab's filter bar offers a
  **My tasks** toggle that narrows the view to the requests assigned to that resource. The choice
  is held in the URL (`?mine=1`), so a bookmark opens the member's own week. Without the switch,
  or without a linked resource, the toggle is absent.

## [2.3.0] — 2026-12-13

### Added
- **Per-type switch "Members are listed here".** `memberResourcesEnabled` on a resource type gives
  every member of the workspace one resource of that type, linked to their account through
  `resources.linked_user_id` — the column migration 1700 added and nothing wrote until now.
  Migration 2060 (expand) adds the column, a CHECK that the type carries directory details and
  cannot be placed on a floorplan, and a partial unique index so at most one type per tenant has
  the switch on. Turning it on backfills every active member: a resource of the type with the
  member's email (case-insensitive) is linked and reactivated, otherwise one is created with the
  member's name and email. A second flagged type is a 409; a station or a type without directory
  details is a 400. Turning it off releases the links and leaves the rows as they are.
- **Members stay in sync.** A member's first request to a workspace, an accepted invitation and a
  directly added account each run the sync (`ITenantUserService.EnsureMemberAsync`), so a new member
  appears in the list without an admin's hand. The resource follows the member's display name until
  an admin renames it. A member removed from the workspace leaves an inactive, unlinked resource
  with its history; a rejoin adopts it again. API tokens and break-glass site admins are not members
  and get no resource. The erasure purge deactivates the resource before the user row goes.
- **Seed:** the demo People type ships with the switch on, and `--member-email` makes one seeded
  person carry the given address, so the account behind it becomes that person on first sign-in.
- **Frontend:** the switch sits with the other behaviour flags in the type's edit dialog, locked
  until the type has directory details and no floorplan placement.

### Fixed
- **Admin API calls against Keycloak 26.8.2 answered 401.** Keycloak 26.8.2 checks that a token
  used on the Admin REST API was issued for it (RFC 9700) and requires the realm's built-in
  `kc-admin-api` scope. The service-account token request now asks for that scope, which the
  realm assigns to `orkyo-backend` as an optional scope — so a user's BFF token never carries the
  admin audience. Without it every lookup, session list, invitation account creation and password
  reset through the Admin API failed with "User not found in Keycloak".


## [2.2.0] — 2026-12-07

### Added
- **A photo on every resource.** `POST`, `GET`, `GET /metadata` and `DELETE` on
  `/api/resources/{id}/photo` store, serve and remove one picture per resource — a person's
  portrait, a machine, a tool — in the same encrypted asset store as site floorplans, counted
  against the tenant's storage quota. A photo is capped at 2 MB below the general upload limit.
  Resource reads and search hits carry `photoChecksum` (null without a photo), so a client
  knows when to show the picture and when its cache is stale. Migration 2030 (expand) widens
  the asset owner and type checks and replaces the floorplan-only unique index with one over
  every asset type.
- **Per-type switch "Can have a photo".** `photosEnabled` on a resource type decides whether its
  resources carry a photo. Migration 2050 (expand) adds the column, off by default and on for
  directory types (people); the catalog ships it on for People only and the seed does the same.
  Off, an upload is refused with 409, and a photo stored earlier is kept but no longer reported
  or shown. The flag sits with the other behaviour flags in the type's edit dialog.
- **Frontend: upload a photo from the edit dialog; see it in the list and the search.** An
  existing resource's edit dialog opens with a photo section: editors upload, replace or remove
  the picture, readers see it. The browser scales the picture down to 512 px before upload, so
  a phone photo costs a few tens of KB. The resource list shows the photo in front of the name,
  and a search hit shows it in place of the type icon.
- **Icons: a person is one figure, Assets is a briefcase.** The person type's icon is `User`
  (one figure) instead of `Users` (two heads): in front of one person in a list or a search hit
  the pair read as a group. Migration 2040 (data) flips tenants still on the shipped value; the
  catalog, the seed and the icon picker follow. The sidebar's **Assets** entry shows a briefcase,
  the class rather than its best-known member.
- **Demo seed: every person has a face.** The seed gives each person one of 48 comic-style
  avatars (DiceBear Open Peeps, CC0) as their photo, round-robin, so the list and the search
  show pictures on a fresh demo. The PNGs are generated by `backend/seeding/Avatars/generate.mjs`.

### Fixed
- **Search: a resource hit shows its type's icon.** The command palette passed the type key to
  the icon resolver, so every resource fell back to the default box. It now looks the type up
  and uses the icon the type declares.

## [2.1.0] — 2026-12-04

### Added
- **Utilization: the floorplan preview zooms.** A click on the floorplan panel opens it
  enlarged; 100 % fits the screen, and the reader zooms in to 400 % with the buttons, Ctrl/⌘ +
  wheel or a trackpad pinch, anchored on the pointer, and moves the view with a right-button
  drag.

### Changed
- **Frontend: a suspended or deleting organization cannot be entered on its subdomain.**
  `TenantApp` sends the browser to the apex selector (`/login?auto=1`) when the resolved
  membership is blocked, instead of rendering a page inside the organization. Reactivation is a
  product concern: the SaaS selector calls its own control-plane endpoint and sends
  `AUTH_EVENTS.REACTIVATE`, which `selecting_tenant` still handles. Community never has a blocked
  organization and is unaffected.

### Removed
- `pages/TenantSuspendedPage`. Only `TenantApp` rendered it; no product imported it.

### Fixed
- **Stations → Floorplan: the plan can be zoomed out and moved again.** The tab's zoom controls
  sat in a toolbar that did not wrap, so on a narrow panel they were cut off, and the plan grew
  the page instead of scrolling inside its own viewport, so its scrollbars were below the fold.
  The toolbar wraps, the canvas is the one scroll owner, and the zoom is the shared anchored
  control of the planner and the utilization view: buttons, Ctrl/⌘ + wheel and trackpad pinch,
  kept on what the reader looks at. On the floorplan tab and in the utilization zoom dialog a
  drag with the right or middle mouse button moves the view; a right click without travel
  still opens the context menu. The canvas edits with the primary button only.
- **Sign In after a demo session reaches Keycloak again.** The ephemeral-session marker the
  public demo leaves in the tab sent every later sign-in in that tab back to the marketing
  site, because it was cleared only by a successful bootstrap that the marker itself
  prevented. On the login route the marker is now cleared and the BFF login proceeds; an ended
  demo elsewhere still returns to the marketing site.

## [2.0.1] — 2026-11-29

> This section covers 0.7.0 to 2.0.1. Per-version notes are on the Releases page.

> 2.0.0 is tagged and its NuGet and npm packages are published, but it has no Keycloak image:
> the first release on a new `-orkyo-<major>` line must change `keycloak/**` (see
> `keycloak/Dockerfile`), and 2.0.0 did not. 2.0.1 is the release to pin.

### Breaking
- **`TenantRole` is the only role enum.** `UserRole` is removed; `User.Role`, `Invitation.Role`,
  `InviteUserRequest.Role`, `UpdateUserRoleRequest.Role`, `IInvitationService.InviteAsync` and
  `IUserManagementService.UpdateUserRoleAsync` take `TenantRole`. The stored and wire string of a
  role comes from `RoleConstants.ToDbValue`, never from the enum member name; reads go through
  `RoleConstants.ParseRoleString`. `UserHelper.ParseUserRole` is removed. The request validators
  reject `TenantRole.None`. The wire contract (`"admin"`, `"editor"`, `"viewer"`) is unchanged.
- **Every last-active-admin refusal is `409 Conflict`.** Demoting or removing the last active
  admin (`PATCH /api/users/{id}/role`, `DELETE /api/users/{id}`) and the last admin leaving a tenant
  all answer 409 with the same message; before, the first two answered 400 and the leave path
  answered 400 or 409 depending on a race. `IUserManagementService.UpdateUserRoleAsync` and
  `DeleteUserAsync` return `Task` and throw `ConflictException` / `NotFoundException`.
  `Orkyo.Shared.Result` (their only use) is removed. `LastActiveAdminPolicy` is removed — the rule
  lives in `ActiveAdminGuard`, inside the locked write. `TenantLeaveMembershipPolicy.Evaluate`
  lost its `activeAdminCount` parameter and the `LastAdminCannotLeave` decision;
  `TenantLeaveLookup` lost `ActiveAdminCount`.
- **Frontend: `TenantApp` takes one `upgradeHref` slot prop.** `reportingApiUnavailableRedirectTo`
  and `aiAssistantUnavailableRedirectTo` are gone, and so is the per-component `upgradeHref` prop
  on `AppLayout`, `TopBar`, `TokenSettingsPage`, `AiAssistantSettings`, `OrganizationSettings`,
  `PlatformApiSettings`, `ReportingApiSettings`, `AuditLogTab`, `CalendarFeedDialog`,
  `ImportExportDialog`, `SpreadsheetImportWizard` and `FeatureUpsell`. `TenantApp` provides the
  link once through `UpgradeHrefContext`; `FeatureUpsell` reads it with `useUpgradeHref()`, so a
  gated surface cannot lose its CTA by a missed prop. Omit the prop (Community) and upsells render
  without a CTA, as before.
- **Frontend: the SaaS-only platform-admin API left `lib/api/admin-api.ts`.** Removed exports:
  `getAdminTenants`, `createAdminTenant`, `updateAdminTenant`, `deleteAdminTenant`, `getAdminUsers`,
  `getAdminUser`, `deactivateAdminUser`, `reactivateAdminUser`, `deleteAdminUser`,
  `promoteSiteAdmin`, `revokeSiteAdmin`, `getAdminTenantMembers`, `addAdminTenantMember`,
  `updateAdminTenantMember`, `removeAdminTenantMember`, `getAdminTenantsUsage`,
  `getAdminTenantQuotas`, `upsertAdminQuotaOverride`, `deleteAdminQuotaOverride`,
  `getPlatformAuditEvents`, the types `AdminTenant`, `AdminUser`, `AdminUserDetail`,
  `AdminUserIdentity`, `AdminUserMembership`, `AdminTenantMember`, `AdminListPaging`,
  `TenantUsageRow`, `AdminTenantQuotaDetail`, `PlatformAuditEvent`, `PlatformAuditPage`,
  `PlatformAuditFilters`, `TenantStatus`, the `TENANT_STATUS` re-export (import it from
  `constants/auth`), and the query keys `qk.admin.tenants*`, `users*`, `tenantMembers*`,
  `tenantQuotas`. Multi-tenant provisioning has no Community analogue; orkyo-saas owns these
  now. Break-glass, settings, diagnostics and `qk.admin.audit/diagnostics/settings/…` stay.
- **`OrgContext` is the only request-scoped tenant type.** `TenantContext`, `ICurrentTenant` /
  `CurrentTenant`, `TenantContextExtensions.ToOrgContext`, `OrgContextExtensions.FromTenant`,
  `HttpContextItemKeys.TenantContext` and `TenantContextAccessExtensions.GetTenantContext` are
  removed. `OrgContext` is no longer sealed and carries `Status`. `ITenantResolver.ResolveTenantAsync`
  returns `OrgContext?`; `IDbConnectionFactory.CreateTenantConnection`, `IInvitationService`,
  `IReportingQueryService`, `ExportService` and `FeedbackRepository` take `OrgContext`; services that
  run with or without a tenant (`AdminAuditService`, `TenantMembershipMiddleware`, the MCP and
  reporting token filters) read `IOrgContextAccessor.Current`. A product's tenant middleware writes
  one item, `HttpContextItemKeys.OrgContext`, and registers no `TenantContext`. Out-of-request scopes
  (`BackgroundDispatcher`) carry the tenant on the new `OrgContextHolder`.
- **`MapFoundationEndpoints()` fails at startup when a product-only seam is missing.** It checks
  that `IDbConnectionFactory`, `IOrgDbConnectionFactory`, `OrgContext`, `DeploymentConfig` and
  `ITenantResolver` are registered and throws naming the missing one, instead of a 500 on the first
  request that needs it.
- **`IInvitationService.InviteUserAsync` is removed.** It was the pre-2026-09 shape kept for one
  SaaS test; call `InviteAsync` and match on `InviteUserResult`.
- **`AccessMessages.SelfServiceWorkspaceClosed` and `EmailTemplates.GetDesignPartnerConfirmationEmail`
  moved to orkyo-saas.** The design-partner programme has no Community analogue, and the message
  carried a marketing URL that a foundation release should not own. `EmailTemplates.Layout` is now
  public so a product can build its own branded template on it.

### Security
- **Keycloak base 26.7.4 → 26.7.5.** Closes CVE-2026-91776 and CVE-2026-91777 (jackson-databind,
  published 2026-10-01) and retires five standing scan exceptions the patch release fixes at the
  source: Bouncy Castle (CVE-2026-8763, CVE-2026-13506), netty (CVE-2026-75595), FreeMarker
  (CVE-2026-84939) and Jackson (CVE-2026-68497). Only the `mssql-jdbc` false positive remains.

### Added
- **Edition-neutral defaults for `IQuotaEnforcer`, `IAdminAuditService`, `ITenantMembershipQuery`
  and `IBreakGlassSessionStore`.** `AddFoundationServices` registers `NoOpQuotaEnforcer`,
  `AdminAuditService`, `ControlPlaneTenantMembershipQuery` and `NullBreakGlassSessionStore` with
  `TryAdd`; Community runs on them as-is, SaaS overrides the ones it prices. A product no longer
  restates them.
- **Tenant data transfer, backend (docs/tenant-transfer-spec.md).** A tenant admin can download
  the tenant's data as one archive (`GET /api/admin/transfer/export`) and load an archive in
  place of the tenant's data (`POST /api/admin/transfer/import?confirmation=<slug>`, with
  `POST .../import/validate` as the dry run). The archive moves between editions. An import
  accepts only an archive of the same schema version, runs in one transaction, keeps the
  target's users, audit history, settings and AI data, and applies the plan quotas. Every plan
  has the routes. **Hosts must register their migration modules in the API process** (both
  editions already do) and set `ORKYO_TRANSFER_MAX_ARCHIVE_BYTES` to enable the import; unset,
  the import routes answer 503 `transfer_not_configured` and the export still works. The
  import answers with an event stream (`text/event-stream`): `progress` events for its steps,
  then one `result` or one `error` event. A proxy in front of it must not buffer that response.
- **Data Transfer tab** in Administration (`/tenant-admin/data-transfer`), for every tenant
  admin. It downloads the archive, checks a chosen archive before anything changes (source,
  rows, blockers, the people who would become placeholders), and imports after the admin
  types the organization's identifier. A progress bar names the current step of the import.
- **`ConcurrentCapacity` allocation mode** (docs/scheduling-integrity-spec.md). A placeable
  resource in this mode takes up to `capacity` bookings at the same instant (each counts its
  `allocation_units`, else 1). Only placeable types accept it; the edit dialog offers it for them
  and its Capacity help text now says which mode uses the value.
- **Optimistic concurrency for requests, resources and scheduling settings (saas#299).** Their DTOs
  carry `version` (the row's Postgres `xmin`), on list rows and single reads; there is no `ETag`
  header, the version travels in the body. A write that sends
  `If-Match: "<version>"` fails with 412 and code `precondition_failed` when someone else changed
  the row meanwhile; a write without the header keeps last-write-wins, so MCP tools and Platform
  API clients are unaffected. Covered writes: `PUT /api/requests/{id}`, `PATCH .../schedule`,
  `PATCH .../move`, `PUT /api/resources/{id}`, `PUT /api/sites/{id}/scheduling` (version 0 means
  "no settings stored yet"). A request's version also changes when only its targets, resources,
  requirements or assignments change. The SPA sends the header from the request and resource edit
  dialogs, the home-site move, the scheduler's drag, resize and unschedule, the request tree drag
  and the scheduling settings page; single-field writes made by id (floorplan geometry, start
  condition, child reparenting, AI proposals, the resource calendar) send none. It shows the
  conflict inline (or in the drag's toast) and re-reads the stale data; the settings page refills
  its form. Tenant migration 2020 adds `row_version` to `v_requests_with_assignments`.
- **Mail goes through a transactional outbox.** `EmailService` writes every rendered mail to the
  new control-plane `email_outbox` table (migration 1210) before the first delivery attempt, so a
  crash, an OOM kill or a slot drain between "decided to send" and "sent" loses nothing. The
  attempt that follows is best effort; `EmailOutboxDeliverer` retries pending rows from the
  worker's new `email-outbox` job (`WorkerJobNames.EmailOutbox`) on a growing schedule and marks a
  mail dead after ten attempts. Bodies carry live tokens, so they are cleared on delivery; sent
  rows are pruned after a day, dead rows after thirty. `IEmailService.Send*Async` now returns true
  when the mail is durably queued and false only when the queue write itself failed. **Products
  add the job** to their worker's list: `new WorkerJob(WorkerJobNames.EmailOutbox, (_, _) => true,
  ct => deliverer.DeliverPendingAsync(ct))`; until they do, a mail the first attempt could not
  deliver waits in the table.
- **Presets carry resource types, applicability, typed groups and sample resources (schema 1.1.0).**
  `PresetContents` gains `ResourceTypes` (a catalog key is activated from the catalog spec, any other
  key is an ad-hoc type) and `Resources` (named rooms, people, machines, tools with capabilities and
  memberships); `PresetCriterion.ResourceTypeKeys` writes `criterion_resource_types`;
  `PresetSpaceGroup.ResourceTypeKey` types a group explicitly. `PresetApplier` applies them in
  dependency order, adopts existing rows by key, code or name, and still never deletes. 1.0.0 files
  import unchanged. `PresetApplicationStats` gains `ResourceTypesActivated`, `ResourcesCreated`,
  `ResourcesUpdated`.
- **`office` starter template**, and the `manufacturing` and `office` preset files ship embedded in
  `Orkyo.Foundation.Core` — before this no `.preset.json` existed and every preset-backed key threw.
  Both are flagged `IncludesDemoData` because they carry named sample resources.

### Changed
- **Conflict policy.** Done and cancelled requests report no conflicts. Done work still occupies
  its resources and still counts as a predecessor; a cancelled request's bookings occupy nothing.
- **Breaking for direct callers:** `IResourceAssignmentRepository.GetTotalAllocatedPercentAsync` is
  gone (the validator compares the peak load instead), and the recalculated rows passed to
  `ISchedulingRepository.SaveSettingsAsync` carry the version they were read at.
- **`scripts/ci/sync-product-pins.py`** holds the rule that a product's package pin is never below
  foundation's. The auto-bump workflow runs it (fetched at the release ref, like the props), and
  `./dev.sh check` in a product runs it with `--check` against the sibling foundation checkout.
- **Breaking for direct callers of these interfaces:** the update methods take
  `uint? expectedVersion` before the cancellation token (`IRequestService`/`IRequestRepository`
  `UpdateAsync` and `UpdateScheduleAsync`, `IRequestService.MoveAsync`/`IRequestTreeRepository.MoveAsync`,
  `IResourceService`/`IResourceRepository.UpdateAsync`); pass `null` for no check.
  `ISchedulingService.UpsertSettingsAsync` + `RecalculateScheduledRequestsAsync` are replaced by one
  `SaveSettingsAsync`, and `ISchedulingRepository.UpsertSettingsAsync` by `SaveSettingsAsync`;
  `IRequestRepository.BatchUpdateSchedulesAsync` is gone. Neither product calls them today.
- **`StarterTemplateService` applies a preset once.** When `preset_applications` already records the
  preset it logs and returns, so a product can call it at every start (Community's
  `ORKYO_STARTER_TEMPLATE`). A shipped file that fails `PresetValidator` throws with the errors.
- **Preset export emits resource types, criterion applicability and group typing**, fixing a
  round-trip loss (groups lost their type on import). Resources are not exported. The export declares
  version `1.1.0`; older apps refuse it as unsupported instead of dropping the new sections.
- `manufacturing` preset file renamed from `manufacturing-ch.preset.json`; its catalog description
  and `IncludesDemoData` now describe the small workshop it contains.
- **`MigrationScope` on `MigrationScript`.** A tenant-phase migration that must not run where control
  plane and tenant share one database declares `-- @scope: tenant-database-only` in the file;
  `FoundationMigrationModule.TenantDatabaseOnlyIds` marks the two legacy feedback migrations that predate
  the directive. A shared-database edition filters on `Scope` instead of on a filename substring.
  Additive: the record gains a defaulted last parameter.
- **`MigrationCliOptions` and `RunMigrationCliAsync(args, options)`.** The migrator's connection string,
  app version and lock timeout are a value object a product can build from its own configuration.
  The argv-only overload keeps reading the environment (`MigrationCliOptions.FromEnvironment()`), so
  existing migrators are unchanged.
- **`AddOrkyoValkey(configuration)`.** Registers the process's `IConnectionMultiplexer` from
  `VALKEY_CONNECTION` and fails at startup when it is missing; replaces the three identical lines in each
  product's `Program.cs`. The `IBreakGlassSessionStore` choice stays product-side.
- **`FoundationWorkerLoop` and `AddFoundationWorkerLoop(jobs)`.** The worker loop both editions carried as
  their own `BackgroundService` (run each job through `IWorkerJobCoordinator`, jittered sleep, error retry)
  lives in core. A product declares its `WorkerJob`s and keeps a few-line hosted service that awaits
  `RunAsync`. No hosting dependency in core.
- **`AddOrgContextFromHttpContext()` and `IOrgContextAccessor`.** One registration of the
  request-scoped `OrgContext` for both editions, replacing the per-product factory. `IOrgContextAccessor.Current`
  is `null` when no tenant is resolved (site-admin scope); resolving `OrgContext` there throws the typed
  `TenantContextUnavailableException` (mapped to a 500 with code `tenant_context_unavailable`) instead of
  returning a sentinel with an empty connection string. `TenantSettingsService` now takes the accessor.
- **User-definable resource types.** Tenants can create their own resource types (cars, cameras, …)
  alongside the built-in space/person/tool types, each with its own custom fields — text, number,
  boolean, date, or choice list, with optional required/min/max/pattern constraints. Field values are
  stored per resource and validated server-side against the type's definitions. Custom types flow
  through the existing machinery unchanged: criteria/capabilities, availability, off-times,
  assignments, groups, and sites all work for them.
  - New endpoints on `/api/resource-types`: create, update, delete (deactivates instead when
    resources still reference the type), plus `…/{id}/fields` CRUD for field definitions.
  - `CreateResourceRequest` / `UpdateResourceRequest` / `ResourceInfo` gained an optional `metadata`
    document. On update, a supplied document replaces the stored one; omitting it leaves values alone.
  - Settings gains a **Resource Types** tab (type builder + field editor); user-defined types get a
    generic management page at `/resources/:typeKey` and their own sidebar entry.
  - Built-in types stay protected — their identity and lifecycle are read-only — but they may gain
    custom fields, which is immediately useful for `tool`.
- **Per-type icons.** A resource type can carry a `lucide` icon name (`resource_types.icon`, settable
  on create and update), chosen from a curated picker in the type dialog and shown in the sidebar and
  the type list. Unknown or absent names fall back to a default, so tenant data and the frontend
  allow-list can drift safely.

### Fixed
- **A criterion cannot be created with duplicate enum values.** Create and update now share one
  uniqueness rule (`CriterionEnumValueRules`); before, only the update validator rejected them, so
  a criterion could be created in a shape it could not be updated to.
- **Capacity checks compare the peak load, not the sum** (`ResourceLoad`). A Fractional resource
  was flagged when bookings that never ran at the same time added up past its availability; now
  only the highest load at one instant counts, and touching bookings do not stack. A stored booking
  without a percent counts as the whole resource instead of being dropped from the check. The
  scheduler's draft overlay flags overlap only on Exclusive rows.
- **A scheduling-settings save no longer overwrites a request changed while it ran.** The
  recalculation locks the requests it writes and skips any whose version moved since it read them.
- **The demo seed writes each job's site and starts work on quarter hours.** Jobs without a free
  room or machine used to stay site-neutral and counted at every site in Insights.
- **A scheduling-settings save and the recalculation of the site's requests commit together.** A
  failed recalculation used to leave the new settings stored and the requests on the old windows;
  now neither is written. The recalculation also skips a request whose window does not move,
  instead of rewriting every scheduled request at the site.
- **A request edit reads the row it checks under a lock.** The end-after-start check read the
  stored window before the transaction began, so a concurrent edit could slip between the read and
  the write.
- **Log lines name the matched route template, not the raw request path.** `CsrfMiddleware` and
  `ChallengeVerificationFilter` logged `Request.Path`, so a secret carried in the path — the
  anonymous calendar feed token — reached the log when such a request failed. Both now log through
  `HttpContext.LoggablePath()` (`Api.Middleware.HttpContextLoggingExtensions`), the helper
  `RequestLoggingMiddleware` used privately since 1.6.9; the raw path appears only for a request no
  route matched. A convention ratchet forbids `Request.Path` as a log argument. **TestSupport** gains
  `CapturingLogger<T>` and `LogLineContract`, so the products pin the same behaviour and guard the
  same rule in their own middleware (saas `TenantMiddleware`, foundation#277).
- **The user purge erases tenant data too.** The GDPR lifecycle purge and the site-admin permanent
  delete removed the control-plane `users` row only. The mirror row in each tenant database the
  person belonged to stayed, with their calendar feed tokens, assistant conversations, allowances
  and usage. Both paths now run `UserDataPurger`: every tenant database first, the control plane
  last, so an unreachable tenant database leaves the person in the purge queue for the next run
  instead of a half-erased account.
- **Utilization reported every resource as "Off" at Month and Year scale.** Two independent causes,
  both a boolean where the truth was a fraction. The frontend asked whether any off-time range
  *overlapped* a bucket; at Month scale a bucket is a week and the page supplies one range per
  weekend day, so every bucket was non-working and every row read 0%. And `UtilizationService`
  zeroed a bucket's whole availability when any blocked period touched it, so one public holiday or
  one day of leave zeroed a whole week while its allocation was still computed normally — a bucket
  could report "Off" while carrying booked time. The frontend no longer reasons about off-time when
  deriving bucket status or the row average; the backend already folds weekends, working hours and
  blocked time into what it reports. Day and Week scale were unaffected and are unchanged.

### Changed
- **`effectiveAvailabilityPercent` is now a proportion, not a switch.** It was either the resource's
  base availability or zero. It is now the base scaled by the share of the bucket's working minutes
  that no blocked period removes, with overlapping periods merged so a day is subtracted once. Zero
  bookable minutes still reads zero. This is what `SchedulingEngine.WorkingMinutesInWindow`'s
  contract already asked of its callers. Readers that compare the field against zero get more
  accurate: a resource blocked for part of a window is no longer reported unavailable for all of it.
- **BREAKING — two list endpoints moved to the `PagedResult` envelope.** `GET /api/resources` and
  `GET /api/admin/feedback` now answer with `items` plus page metadata, replacing `{data,total}` and
  `{items,total}`. The feedback endpoint's query parameters change from `limit`/`offset` to
  `page`/`pageSize`, **and its maximum page size narrows from 200 to 100** (`PageRequest.MaxPageSize`);
  the shipped frontend never requested more than 50. The npm client tolerated the old shapes through
  `normalizePagedResult` from 0.26.0 on; that tolerance is removed (see Removed).
  `GET /api/search` is unchanged — it is a relevance-ranked union, where offset paging is meaningless,
  and only its row clamp converged.
- **The MCP `list_resources` result reports truncation explicitly.** The tool answers with at most
  `PageRequest.MaxUnpagedItems` rows and now returns `returned`, `totalMatching` and `truncated`
  instead of a single `count`. The old field carried the unpaged total beside a shorter list, which a
  model reads as a complete answer of that size.
- Resource type keys are no longer validated against a hard-coded list. Criteria applicability accepts
  any type that exists in the database, so criteria can be attached to user-defined types.
  `ResourceTypeKeys` now documents the *system* types only.
- **Criterion applicability is no longer limited to spaces and people.** The "Applies to" checkboxes
  and the criteria filter tabs are generated from the resource types that exist, rather than from a
  hard-coded two-entry list — which had made it impossible to tag a criterion for `tool`, a seeded
  type since the resource-model migration. Labels now come from each type's display name, so they read
  "Space"/"Person"/"Tool" (and whatever tenants name their own types) instead of "Spaces"/"People".
- **TestSupport: `TestConstants.TestBearerToken` carries the `admin` role.** It said `user` and was
  Admin only because the test host turned any unknown role into Admin; an unknown role is now no
  membership. A test that needs a plain member builds one with `BearerTokenForRole("user")`. The
  package's `Version` and `Authors` come from `Directory.Build.props` like every other package.
- **TestSupport: `MockKeycloakAdminService.UpdateEmailAsync`, `UpdateEmailCallCount` and
  `LastUpdateEmailCall` are removed** (no callers; `UpdateEmailForAccountAsync` and its counters stay).

### Removed
- **`EmailSendOptions` and the in-process SMTP retry loop.** The outbox is the retry; the
  `EmailService` constructor takes `IEmailOutboxRepository` and `EmailOutboxDeliverer` instead of
  `IEmailTransport` and `EmailSendOptions`. No consumer constructed the service directly.
- **Declutter, backend (package API).** Deleted with zero callers in either product: `ICriteriaService`
  and `CriteriaService` (endpoints take `ICriteriaRepository`), `EffectiveConfig`, the `Tenant`, `Site`
  and `UserIdentity` models in `Auth.cs`, `PredecessorLogics`, `UpsertResourceCapabilityRequest` and
  its validator, `UpdateRequestRequirementRequest`, `EnumMapper.ToPlanningMode`,
  `KeycloakTokenProfile.HasRealmRole`, `ConfigurationValidator.LogConfigurationStatus`,
  `TenantCacheKeyPolicy.Canonicalize`, `LifecyclePolicyConstants.UserWarningReminderDays`,
  `ISessionService.GetSessionByUserIdAsync` (use `BuildSessionResponseAsync`),
  `CreateResourceRequestValidator.KnownAllocationModes` (use `AllocationModes.All`), and the
  `TokenPrefix`/`TokenScheme` constants on the two token auth handlers (the services own the scheme).
  Merged: `CreateRoutingRequest` and `UpdateRoutingRequest` into `SaveRoutingRequest`;
  `AddRequirementRequest` into `CreateRequestRequirementRequest` (identical shape). `AuditEventListFilter`
  is internal. `OrgContextExtensions.FromTenant` stays and delegates to `ToOrgContext`.
- **Declutter, seed package.** The random seed path is gone: `--floorplans` is no longer an option, the
  curated floorplan sites are the only path, and `manufacturing` is the only profile (an unknown profile
  exits with code 2). The `IScale` classes are one `ScaleSpec` record; `Sites`, `SpacesPerSite`,
  `ResourceGroups`, `Criteria`, `TimeWindowDays` and `Templates` are removed. Seeded person emails are
  now deterministic for a given `--seed`.
- **Declutter, npm package.** Removed with zero importers in either product: `contracts/index`,
  `contracts/roles`, `contracts/claims`, `contracts/errorCodes` (its `ValidationError` value was wrong)
  and `src/contracts`; the `components/ui/index` barrel and `components/ui/collapsible`;
  `domain/scheduling/working-time` and `duration-calculator`; `endpoint()` in `lib/core/api-client`;
  `normalizePagedResult` and `LegacyListShape`; `getAllRequests` (utilization-api);
  `deleteResourceAbsence`; the `FeedbackType` export of `feedback-admin-api` (import it from
  `feedback-api`); the `PlanCode` re-export of `AuthContext`; `Create`/`EditTemplateDialog` (use
  `TemplateDialogBase`). The `@radix-ui/react-collapsible` peer dependency is dropped.
  `useImportHandler` requires its options argument.

## [0.6.14] — 2026-07-05

### Fixed
- **BFF auth redirects** now build their base from the configured app origin (`APP_BASE_URL`) instead of the
  host-only allow-list, so error/default redirects keep the port. Browser back/forward/refresh during
  sign-in no longer dead-ends on an unreachable URL — it lands on a graceful "session expired" page.
- **Scheduling board** re-anchors a stale view to today when the tab regains focus/visibility, so a
  long-lived tab no longer opens on a past week.

### Changed
- Transient auth URLs use `location.replace`, keeping the BFF login/return steps out of browser history.
- **People assignment** dialog gained an "Eligible only" filter and now surfaces error toasts when an
  assign/cancel/validate/reparent action fails, instead of failing silently.

## [0.6.13] — 2026-07-04

### Fixed
- Floorplan/audit read paths that could return **500** in the single-tenant composition.

### Changed
- Rate-limit policies are owned by foundation, so every edition enforces an identical, complete set.

---

Older releases are on the [Releases page](https://github.com/Kymr10n/orkyo-foundation/releases).

[2.3.0]: https://github.com/Kymr10n/orkyo-foundation/releases/tag/v2.3.0
[2.2.0]: https://github.com/Kymr10n/orkyo-foundation/releases/tag/v2.2.0
[2.1.0]: https://github.com/Kymr10n/orkyo-foundation/releases/tag/v2.1.0
[2.0.1]: https://github.com/Kymr10n/orkyo-foundation/releases/tag/v2.0.1
[0.6.14]: https://github.com/Kymr10n/orkyo-foundation/releases/tag/v0.6.14
[0.6.13]: https://github.com/Kymr10n/orkyo-foundation/releases/tag/v0.6.13
