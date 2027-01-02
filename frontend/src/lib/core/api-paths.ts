/**
 * Centralized API path constants.
 *
 * All API endpoints should be defined here to:
 * 1. Prevent typos and path mismatches
 * 2. Make refactoring easier (change once, update everywhere)
 * 3. Enable tests to verify the correct paths are used
 */

export const API_PATHS = {
  // Session (OIDC authenticated, no tenant context required)
  SESSION: {
    TOUR_SEEN: '/api/session/tour/seen',
    TOS_ACCEPT: '/api/session/tos/accept',
  },

  // Insights (built-in dashboard — session-auth, tenant-scoped, aggregated)
  INSIGHTS: {
    OVERVIEW: '/api/insights/overview',
    UTILIZATION: '/api/insights/utilization',
    CONFLICTS: '/api/insights/conflicts',
    REQUESTS: '/api/insights/requests',
    BOTTLENECKS: '/api/insights/bottlenecks',
  },

  // Search
  SEARCH: '/api/search',

  // Sites
  SITES: '/api/sites',
  site: (siteId: string) => `/api/sites/${siteId}`,
  siteFloorplan: (siteId: string) => `/api/sites/${siteId}/floorplan`,
  siteFloorplanMetadata: (siteId: string) => `/api/sites/${siteId}/floorplan/metadata`,

  siteRequests: (siteId: string) => `/api/sites/${siteId}/requests`,

  // Group capabilities (the group itself is RESOURCE_GROUPS / resourceGroup below)
  groupCapabilities: (groupId: string) => `/api/resource-groups/${groupId}/capabilities`,
  groupCapability: (groupId: string, capabilityId: string) =>
    `/api/resource-groups/${groupId}/capabilities/${capabilityId}`,

  // Requests
  REQUESTS: '/api/requests',
  CONFLICTS: '/api/conflicts',
  request: (requestId: string) => `/api/requests/${requestId}`,
  requestSchedule: (requestId: string) => `/api/requests/${requestId}/schedule`,
  requestChildren: (requestId: string) => `/api/requests/${requestId}/children`,
  requestMove: (requestId: string) => `/api/requests/${requestId}/move`,
  requestSubtree: (requestId: string) => `/api/requests/${requestId}/subtree`,
  REQUEST_CRITICAL_PATH: '/api/requests/critical-path',
  requestDependencies: (requestId: string) => `/api/requests/${requestId}/dependencies`,
  requestDependency: (requestId: string, dependencyId: string) =>
    `/api/requests/${requestId}/dependencies/${dependencyId}`,
  requestPlan: (requestId: string) => `/api/requests/${requestId}/plan`,
  sitePlan: '/api/requests/plan',

  // Resource Types
  RESOURCE_TYPES: '/api/resource-types',
  resourceType: (resourceTypeId: string) => `/api/resource-types/${resourceTypeId}`,
  resourceCustomFields: (resourceTypeId: string) =>
    `/api/resource-types/${resourceTypeId}/custom-fields`,
  resourceCustomField: (resourceTypeId: string, fieldId: string) =>
    `/api/resource-types/${resourceTypeId}/custom-fields/${fieldId}`,

  // Resource type catalog (pre-configured manufacturing types)
  RESOURCE_TYPE_CATALOG: '/api/resource-type-catalog',
  resourceTypeCatalogActivate: (key: string) => `/api/resource-type-catalog/${key}/activate`,
  resourceTypeCatalogDeactivate: (key: string) => `/api/resource-type-catalog/${key}/deactivate`,
  resourceTypeCatalogEntry: (key: string) => `/api/resource-type-catalog/${key}`,

  WORKSPACE_SETUP: '/api/workspace-setup',

  LIST_DEFINITIONS: '/api/list-definitions',
  listDefinition: (definitionId: string) => `/api/list-definitions/${definitionId}`,
  listColumns: (definitionId: string) => `/api/list-definitions/${definitionId}/columns`,
  listColumn: (definitionId: string, columnId: string) =>
    `/api/list-definitions/${definitionId}/columns/${columnId}`,
  sharedListInstances: (definitionId: string) => `/api/list-definitions/${definitionId}/instances`,
  sharedListInstance: (definitionId: string, instanceId: string) =>
    `/api/list-definitions/${definitionId}/instances/${instanceId}`,
  listInstance: (instanceId: string) => `/api/list-instances/${instanceId}`,
  listRows: (instanceId: string) => `/api/list-instances/${instanceId}/rows`,
  listRow: (instanceId: string, rowId: string) => `/api/list-instances/${instanceId}/rows/${rowId}`,
  /** The instance behind one resource's list field. GET resolves, POST get-or-creates. */
  resourceListInstance: (resourceId: string, fieldId: string) =>
    `/api/resources/${resourceId}/list-fields/${fieldId}/instance`,

  // Resources
  RESOURCES: '/api/resources',
  /** The caller's own resource — the one linked to their account; 404 when there is none. */
  RESOURCES_MINE: '/api/resources/mine',
  resource: (resourceId: string) => `/api/resources/${resourceId}`,
  resourcePhoto: (resourceId: string) => `/api/resources/${resourceId}/photo`,
  UTILIZATION_BY_RESOURCE: '/api/utilization/by-resource',
  resourceCandidateRequests: (resourceId: string) => `/api/resources/${resourceId}/candidate-requests`,
  resourceAssignments: (resourceId: string) => `/api/resources/${resourceId}/assignments`,
  resourceCapabilities: (resourceId: string) => `/api/resources/${resourceId}/capabilities`,
  resourceCapability: (resourceId: string, capabilityId: string) =>
    `/api/resources/${resourceId}/capabilities/${capabilityId}`,
  resourceStatus: (resourceId: string) => `/api/resources/${resourceId}/status`,
  RESOURCE_SCAN_CODE_LOOKUP: '/api/resources/scan-codes/lookup',
  resourceScanCodes: (resourceId: string) => `/api/resources/${resourceId}/scan-codes`,
  resourceScanCode: (resourceId: string, codeId: string) =>
    `/api/resources/${resourceId}/scan-codes/${codeId}`,

  // Person Profiles
  calendarSubscriptions: '/api/calendar/subscriptions',
  calendarSubscription: (id: string) => `/api/calendar/subscriptions/${id}`,

  // Templates
  TEMPLATES: '/api/templates',
  templatesWithType: (entityType: string) => `/api/templates?entityType=${entityType}`,
  template: (templateId: string) => `/api/templates/${templateId}`,

  // Routings
  ROUTINGS: '/api/routings',
  routing: (routingId: string) => `/api/routings/${routingId}`,
  routingInstantiate: (routingId: string) => `/api/routings/${routingId}/instantiate`,

  // Criteria
  CRITERIA: '/api/criteria',
  criterion: (criterionId: string) => `/api/criteria/${criterionId}`,
  criterionApplicability: (criterionId: string) => `/api/criteria/${criterionId}/applicability`,

  // Users
  USERS: '/api/users',
  USER_INVITATIONS: '/api/users/invitations',
  USER_INVITE: '/api/users/invite',
  INVITATION_VALIDATE: '/api/invitations/validate',
  INVITATION_ACCEPT: '/api/invitations/accept',
  user: (userId: string) => `/api/users/${userId}`,
  userRole: (userId: string) => `/api/users/${userId}/role`,
  userInvitation: (invitationId: string) => `/api/users/invitations/${invitationId}`,
  userInvitationResend: (invitationId: string) => `/api/users/invitations/${invitationId}/resend`,

  // Feedback
  FEEDBACK: '/api/feedback',

  // Tenant Management (no tenant context required)
  TENANTS: {
    CAN_CREATE: '/api/tenants/can-create',
    CREATE: '/api/tenants',
    STARTER_TEMPLATES: '/api/tenants/starter-templates',
    MEMBERSHIPS: '/api/tenants/memberships',
    byId: (tenantId: string) => `/api/tenants/${tenantId}`,
    leave: (tenantId: string) => `/api/tenants/${tenantId}/leave`,
    delete: (tenantId: string) => `/api/tenants/${tenantId}`,
    cancelDeletion: (tenantId: string) => `/api/tenants/${tenantId}/cancel-deletion`,
    transferOwnership: (tenantId: string) => `/api/tenants/${tenantId}/transfer-ownership`,
  },

  // Account Security (Keycloak Admin API backed)
  ACCOUNT: {
    PASSWORD: '/api/account/password',
    SESSIONS: '/api/account/sessions',
    LOGOUT_ALL: '/api/account/logout-all',
    SECURITY_INFO: '/api/account/security-info',
    MFA_STATUS: '/api/account/mfa-status',
    MFA: '/api/account/mfa',
    PROFILE: '/api/account/profile',
    EMAIL: '/api/account/email',
    NOTIFICATION_PREFERENCES: '/api/account/notification-preferences',
    EXPORT: '/api/account/export',
    DELETE: '/api/account/delete',
    PASSKEYS: '/api/account/passkeys',
    session: (sessionId: string) => `/api/account/sessions/${sessionId}`,
    passkey: (credentialId: string) => `/api/account/passkeys/${encodeURIComponent(credentialId)}`,
  },

  // Preferences
  PREFERENCES: '/api/preferences',

  // Browser error and web-vital beacon (lib/core/client-errors.ts)
  CLIENT_ERRORS: '/api/client-errors',

  // Announcements
  ANNOUNCEMENTS: '/api/announcements',
  announcementRead: (id: string) => `/api/announcements/${id}/read`,
  ANNOUNCEMENTS_UNREAD_COUNT: '/api/announcements/unread-count',

  // Admin
  ADMIN: {
    TENANTS: '/api/admin/tenants',
    USERS: '/api/admin/users',
    BREAK_GLASS_ENTRY: '/api/admin/break-glass/entry',
    BREAK_GLASS_EXIT: '/api/admin/break-glass/exit',
    BREAK_GLASS_RENEW: '/api/admin/break-glass/renew',
    breakGlassSession: (tenantSlug: string) =>
      `/api/admin/break-glass/session/${encodeURIComponent(tenantSlug)}`,
    PRESETS_VALIDATE: '/api/admin/presets/validate',
    PRESETS_APPLY: '/api/admin/presets/apply',
    PRESETS_EXPORT: '/api/admin/presets/export',
    PRESETS_APPLICATIONS: '/api/admin/presets/applications',
    EXPORT: '/api/admin/export',
    TRANSFER_EXPORT: '/api/admin/transfer/export',
    TRANSFER_IMPORT_VALIDATE: '/api/admin/transfer/import/validate',
    TRANSFER_IMPORT: '/api/admin/transfer/import',
    SETTINGS: '/api/admin/settings',
    DIAGNOSTICS: '/api/admin/diagnostics',
    // Control-plane audit (all tenants, includes ip_address/request_id). NOT the
    // tenant-scoped /api/audit, which needs a resolved tenant and therefore cannot
    // work on the site-admin apex host.
    AUDIT: '/api/admin/audit',
    tenant: (tenantId: string) => `/api/admin/tenants/${tenantId}`,
    tenantMembers: (tenantId: string) => `/api/admin/tenants/${tenantId}/members`,
    tenantMember: (tenantId: string, userId: string) => `/api/admin/tenants/${tenantId}/members/${userId}`,
    user: (userId: string) => `/api/admin/users/${userId}`,
    userDeactivate: (userId: string) => `/api/admin/users/${userId}/deactivate`,
    userReactivate: (userId: string) => `/api/admin/users/${userId}/reactivate`,
    userPromoteSiteAdmin: (userId: string) => `/api/admin/users/${userId}/promote-site-admin`,
    userRevokeSiteAdmin: (userId: string) => `/api/admin/users/${userId}/revoke-site-admin`,
    // Quotas
    TENANTS_USAGE: '/api/admin/tenants/usage',
    tenantQuotas: (tenantId: string) => `/api/admin/tenants/${tenantId}/quotas`,
    tenantQuotaOverride: (tenantId: string, quotaKey: string) =>
      `/api/admin/tenants/${tenantId}/quota-overrides/${quotaKey}`,
  },

  // Scheduling
  scheduling: (siteId: string) => `/api/sites/${siteId}/scheduling`,

  // Auto-Schedule (Professional+ tier)
  AUTO_SCHEDULE_PREVIEW: '/api/scheduling/auto-schedule/preview',
  AUTO_SCHEDULE_APPLY: '/api/scheduling/auto-schedule/apply',

  // Tenant Settings (admin-configurable). The TENANT surface (membership-gated, current/explicit
  // tenant context). The site-admin control-plane surface is ADMIN_CONFIGURATION below.
  SETTINGS: '/api/settings',
  setting: (key: string) => `/api/settings/${key}`,

  // Site-admin configuration (control-plane, site-scoped settings — RequireSiteAdmin)
  ADMIN_CONFIGURATION: '/api/admin/configuration',
  adminConfigurationSetting: (key: string) => `/api/admin/configuration/${key}`,

  // Quota & Usage (tenant read-only)
  QUOTAS: '/api/settings/quotas',

  // Resource Groups (typed, e.g. people groups)
  RESOURCE_GROUPS: '/api/resource-groups',
  resourceGroup: (id: string) => `/api/resource-groups/${id}`,
  resourceGroupMembers: (id: string) => `/api/resource-groups/${id}/members`,

  // Resource Absences
  resourceAbsences: (resourceId: string) => `/api/resources/${resourceId}/absences`,
  resourceAbsence: (resourceId: string, absenceId: string) => `/api/resources/${resourceId}/absences/${absenceId}`,

  // Availability Events
  availabilityEvents: (siteId: string) => `/api/sites/${siteId}/availability-events`,
  availabilityEvent: (siteId: string, eventId: string) => `/api/sites/${siteId}/availability-events/${eventId}`,
  availabilityEventScopes: (siteId: string, eventId: string) => `/api/sites/${siteId}/availability-events/${eventId}/scopes`,
  availabilityEventScope: (siteId: string, eventId: string, scopeId: string) => `/api/sites/${siteId}/availability-events/${eventId}/scopes/${scopeId}`,

  // Resource Assignments
  RESOURCE_ASSIGNMENTS: '/api/resource-assignments',
  RESOURCE_ASSIGNMENTS_VALIDATE: '/api/resource-assignments/validate',
  RESOURCE_ASSIGNMENTS_VALIDATE_BATCH: '/api/resource-assignments/validate-batch',
  resourceAssignment: (id: string) => `/api/resource-assignments/${id}`,
} as const;
