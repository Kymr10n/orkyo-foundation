using Api.Helpers;
using Api.Integrations.Keycloak;
using Api.Repositories;
using Api.Security;
using Api.Security.Challenge;
using Api.Security.Encryption;
using Api.Security.Features;
using Api.Security.Quotas;
using Api.Services;
using Api.Services.Ai;
using Api.Services.AutoSchedule;
using Api.Services.Reporting;
using Api.Services.Transfer;
using Api.Validators;
using FluentValidation;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Orkyo.Shared;
using Serilog;

namespace Api.Configuration;

public static class FoundationServiceExtensions
{
    /// <summary>
    /// Registers all foundation-owned services, repositories, Keycloak, auth, and
    /// core ASP.NET infrastructure. Products call this once; adding a new service
    /// or repository to foundation is immediately available in all products.
    ///
    /// Only what a product alone can supply stays in its Program.cs — the database factories,
    /// the tenant resolver, OrgContext and DeploymentConfig (<see cref="ProductSeams"/> fails the
    /// host at startup when one is missing). Every other seam has an edition-neutral default
    /// below; SaaS overrides the ones it prices.
    /// </summary>
    public static IServiceCollection AddFoundationServices(
        this IServiceCollection services, IConfiguration configuration)
    {
        // ── Core ASP.NET infrastructure ───────────────────────────────────────
        services.ConfigureHttpJsonOptions(options =>
        {
            options.SerializerOptions.PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase;
            options.SerializerOptions.Converters.Add(
                new System.Text.Json.Serialization.JsonStringEnumConverter(allowIntegerValues: false));
        });
        // The clock every foundation service reads. TryAdd so a product (or a test host) can
        // register a FakeTimeProvider instead. Reading the clock directly is ratcheted out of core/src.
        services.TryAddSingleton(TimeProvider.System);
        services.AddExceptionHandler<AppExceptionHandler>();
        services.AddProblemDetails();
        services.AddEndpointsApiExplorer();
        services.AddHttpContextAccessor();
        services.AddHttpClient();
        // The one in-process cache the foundation services share. AddMemoryCache is TryAdd, so a
        // product that registered its own IMemoryCache (with a SizeLimit, say) keeps it; every
        // SingleFlightCache write carries Size = 1 so such a limit applies.
        services.AddMemoryCache();
        services.TryAddSingleton<Api.Services.Caching.SingleFlightCache>();
        // Role and status writes evict through this, so every API process drops the stale entry.
        services.TryAddSingleton<Api.Services.Caching.IdentityCacheEvictor>();
        services.AddHostedService<Api.Services.Caching.IdentityCacheEvictionSubscriber>();
        // Analytics payloads get their own bounded instance — see AnalyticsCache for why
        // a SizeLimit on the shared cache would be the wrong fix.
        services.TryAddSingleton<Api.Services.Caching.AnalyticsCache>();
        services.AddValidatorsFromAssemblyContaining<CreateCriterionRequestValidator>(ServiceLifetime.Scoped);
        services.AddValidatorsFromAssemblyContaining<RequestEmailChangeRequestValidator>(ServiceLifetime.Scoped);

        // ── Keycloak ──────────────────────────────────────────────────────────
        services.AddKeycloakAdmin(configuration);

        // ── Auth ──────────────────────────────────────────────────────────────
        services.AddOrkyoAuthentication(configuration);
        services.AddBffAuthentication(configuration);

        // ── Commercial-neutrality defaults ────────────────────────────────────
        // Foundation is edition-agnostic: it gates features and quotas through these
        // abstractions. Defaults allow everything; products register overrides AFTER
        // AddFoundationServices (last registration wins). SaaS swaps in tier-aware
        // implementations; Community keeps these allow-all defaults.
        services.AddScoped<IFeatureGate, AllFeaturesEnabledGate>();
        services.AddScoped<ITenantPlanInfoProvider, SinglePlanInfoProvider>();
        services.AddScoped<ITenantEntitlementProvider, AllFeaturesEntitlementProvider>();
        services.AddScoped<ITenantMembershipEnricher, PassThroughTenantMembershipEnricher>();
        services.AddScoped<IQuotaUsageRollup, NoOpQuotaUsageRollup>();
        // Self-service account mutations are allowed by default; SaaS overrides this to lock
        // the shared demo identity (see the demo-login flow). Community keeps the allow-all default.
        services.AddScoped<IAccountMutationGuard, AllowAllAccountMutationGuard>();
        // The seams Community runs on as-is and SaaS replaces (tier-based quotas, Valkey-backed
        // break-glass). TryAdd: a product registration made before this call also wins.
        services.TryAddScoped<IQuotaEnforcer, NoOpQuotaEnforcer>();
        services.TryAddScoped<IAdminAuditService, AdminAuditService>();
        services.TryAddScoped<ITenantMembershipQuery, ControlPlaneTenantMembershipQuery>();
        services.TryAddSingleton<IBreakGlassSessionStore, NullBreakGlassSessionStore>();

        // ── Encryption (at-rest field/blob protection) ───────────────────────
        // Singleton, stateless. Reuses DeploymentConfig's validated master key so the
        // base64/length check lives in one place; resolved lazily on first use.
        services.AddSingleton<IEncryptionService>(sp =>
            new AesGcmEncryptionService(
                sp.GetRequiredService<DeploymentConfig>().DecodeMasterEncryptionKey()));

        // ── Security context ──────────────────────────────────────────────────
        services.AddScoped<CurrentPrincipal>();
        services.AddScoped<ICurrentPrincipal>(sp => sp.GetRequiredService<CurrentPrincipal>());
        services.AddScoped<CurrentAuthorizationContext>();
        services.AddScoped<IAuthorizationContext>(sp => sp.GetRequiredService<CurrentAuthorizationContext>());
        // Real-client-IP resolution behind the reverse-proxy chain (config-only, stateless).
        services.AddSingleton<IClientIpAccessor, ClientIpAccessor>();
        // Bot-challenge verification for public anonymous forms. Key-gated: the real
        // Turnstile provider is registered only when the secret key is non-empty —
        // CloudflareTurnstileProvider uses GetRequired, so this invariant must hold.
        // Without a key every edition gets the fail-open NoOp provider (dev, Community);
        // outside Development that is announced at startup.
        if (!string.IsNullOrEmpty(configuration[ConfigKeys.TurnstileSecretKey]))
            services.AddHttpClient<IChallengeProvider, CloudflareTurnstileProvider>();
        else
            services.AddSingleton<IChallengeProvider, NoOpChallengeProvider>();
        if (IsChallengeVerificationDisabledOutsideDevelopment(configuration))
            Log.Warning("Bot-challenge verification is disabled: {Key} is not set", ConfigKeys.TurnstileSecretKey);
        // Single seam for establishing a BFF session (record + cookies + device capture).
        services.AddScoped<IBffSessionEstablisher, BffSessionEstablisher>();
        // Refresh-time credential resolution per session AuthClient. TryAdd so an
        // edition that adds secondary clients (SaaS demo) can register its own first
        // or Replace() after — the default knows only the primary backend client.
        services.TryAddSingleton<IBffAuthClientRegistry, DefaultBffAuthClientRegistry>();

        // ── Repositories ──────────────────────────────────────────────────────
        services.AddScoped<IAnnouncementRepository, AnnouncementRepository>();
        services.AddScoped<IContactSubmissionRepository, ContactSubmissionRepository>();
        services.AddScoped<ICriteriaRepository, CriteriaRepository>();
        services.AddScoped<ICriterionApplicabilityRepository, CriterionApplicabilityRepository>();
        services.AddScoped<IFeedbackRepository, FeedbackRepository>();
        services.AddScoped<IGroupCapabilityRepository, GroupCapabilityRepository>();
        services.AddScoped<IPlatformAuditEventRepository, PlatformAuditEventRepository>();
        services.AddScoped<IPlatformDiagnosticsRepository, PlatformDiagnosticsRepository>();
        services.AddScoped<IPlatformUserRepository, PlatformUserRepository>();
        services.AddScoped<IRequestRepository, RequestRepository>();
        services.AddScoped<IRequestTreeRepository, RequestTreeRepository>();
        services.AddScoped<IRequestScheduleReadRepository, RequestScheduleReadRepository>();
        services.AddScoped<IRequestDependencyRepository, RequestDependencyRepository>();
        services.AddScoped<IAssetRepository, AssetRepository>();
        services.AddScoped<IResourceAssignmentRepository, ResourceAssignmentRepository>();
        services.AddScoped<IResourceCapabilityRepository, ResourceCapabilityRepository>();
        services.AddScoped<IResourceGroupMemberRepository, ResourceGroupMemberRepository>();
        services.AddScoped<IResourceGroupRepository, ResourceGroupRepository>();
        services.AddScoped<IResourceCustomFieldRepository, ResourceCustomFieldRepository>();
        services.AddScoped<IResourceScanCodeRepository, ResourceScanCodeRepository>();
        services.AddScoped<IListDefinitionRepository, ListDefinitionRepository>();
        services.AddScoped<IListInstanceRepository, ListInstanceRepository>();
        services.AddScoped<IResourceRepository, ResourceRepository>();
        services.AddScoped<IResourceTypeRepository, ResourceTypeRepository>();
        services.AddScoped<ICalendarFeedTokenRepository, CalendarFeedTokenRepository>();
        services.AddScoped<ISchedulingRepository, SchedulingRepository>();
        services.AddScoped<ISearchRepository, SearchRepository>();
        services.AddScoped<ISiteRepository, SiteRepository>();
        services.AddScoped<ISiteSettingsRepository, SiteSettingsRepository>();
        services.AddScoped<ITemplateRepository, TemplateRepository>();
        services.AddScoped<IRoutingRepository, RoutingRepository>();
        services.AddScoped<ITenantAuditEventRepository, TenantAuditEventRepository>();
        services.AddScoped<ITenantControlPlaneRepository, TenantControlPlaneRepository>();
        services.AddScoped<ITenantSettingsRepository, TenantSettingsRepository>();
        services.AddScoped<IUserPreferencesRepository, UserPreferencesRepository>();
        services.AddScoped<IAiCredentialRepository, AiCredentialRepository>();
        services.AddScoped<IAiAllowanceRepository, AiAllowanceRepository>();

        // ── Domain services ───────────────────────────────────────────────────
        services.AddScoped<IAiCredentialService, AiCredentialService>();
        services.AddScoped<IAiAccessService, AiAccessService>();
        services.AddSingleton<IAnthropicGateway, AnthropicGateway>();
        services.AddScoped<IAiChatService, AiChatService>();
        // Tools are resolved as a set: the chat loop offers whatever is registered here,
        // so adding a capability is one registration and no change to the loop.
        services.AddScoped<IAiTool, GetConflictsTool>();
        services.AddScoped<IAiTool, GetRequestsTool>();
        services.AddScoped<IAiTool, GetRequestTool>();
        services.AddScoped<IAiTool, SearchTool>();
        services.AddScoped<IAiConversationRepository, AiConversationRepository>();
        services.AddScoped<IAiConversationService, AiConversationService>();
        services.AddScoped<IAnnouncementService, AnnouncementService>();
        services.AddScoped<IAnnouncementBroadcastService, AnnouncementBroadcastService>();
        services.AddScoped<ICapabilityMatcher, CapabilityMatcher>();
        services.AddScoped<ICandidateRequestService, CandidateRequestService>();
        services.AddScoped<ICriterionValueValidator, CriterionValueValidator>();
        services.AddScoped<ICapabilityAssignmentService, CapabilityAssignmentService>();
        // Mail is written to the outbox before any delivery attempt; the deliverer makes the
        // attempt here and the worker's email-outbox job retries what did not go out.
        services.AddScoped<IEmailOutboxRepository, EmailOutboxRepository>();
        services.AddScoped<EmailOutboxDeliverer>();
        services.AddScoped<IEmailService, EmailService>();
        // Key-gated like the Turnstile provider above: no SMTP_HOST means the log-only
        // transport. Warned here rather than in core, which carries no logging framework.
        services.AddOrkyoEmailTransport(configuration);
        if (!DeploymentConfig.IsSmtpConfigured(configuration))
            Log.Warning(EmailTransportRegistration.LogOnlyWarning);
        services.AddScoped<IBackgroundDispatcher, BackgroundDispatcher>();
        services.AddScoped<IExportService, ExportService>();
        // Tenant data transfer. The gate reads the IMigrationModule set the edition registers
        // (AddFoundationMigrations or its equivalent) to know the schema version this build expects.
        services.AddScoped<TenantTransferRepository>();
        services.AddSingleton<TenantTransferVersionGate>();
        services.AddScoped<TenantTransferService>();
        services.AddScoped<ICalendarFeedService, CalendarFeedService>();
        services.AddScoped<IAssetStorageService, AssetStorageService>();
        // Self-registration stays on unless an edition opts out in its own
        // composition root (SaaS does, for early access). See IdentityProvisioningOptions.
        services.AddScoped<IIdentityLinkService, KeycloakIdentityLinkService>();
        services.AddScoped<IUserProvisioningService, UserProvisioningService>();
        services.AddScoped<IInvitationService, InvitationService>();
        services.AddScoped<IAvailabilityEventRepository, AvailabilityEventRepository>();
        services.AddScoped<IResourceAbsenceRepository, ResourceAbsenceRepository>();
        services.AddScoped<IAvailabilityResolver, AvailabilityResolver>();
        services.AddScoped<IPresetService, PresetService>();
        services.AddScoped<IRequestService, RequestService>();
        services.AddScoped<IRequestDependencyService, RequestDependencyService>();
        services.AddScoped<IRoutingService, RoutingService>();
        services.AddScoped<ICriticalPathService, CriticalPathService>();
        services.AddScoped<IRequestPlanService, RequestPlanService>();
        services.AddScoped<IResourceAssignmentService, ResourceAssignmentService>();
        services.AddScoped<IResourceAssignmentValidator, ResourceAssignmentValidator>();
        services.AddScoped<IConflictService, ConflictService>();
        services.AddScoped<IResourceCustomFieldService, ResourceCustomFieldService>();
        services.AddScoped<IResourceScanCodeService, ResourceScanCodeService>();
        services.AddScoped<IResourceStatusService, ResourceStatusService>();
        services.AddScoped<IListDefinitionService, ListDefinitionService>();
        services.AddScoped<IListRowService, ListRowService>();
        services.AddScoped<IResourceService, ResourceService>();
        services.AddScoped<IResourceTypeService, ResourceTypeService>();
        services.AddScoped<IMemberResourceRepository, MemberResourceRepository>();
        services.AddScoped<IMemberResourceService, MemberResourceService>();
        services.AddScoped<IResourceTypeCatalogService, ResourceTypeCatalogService>();
        services.AddScoped<IWorkspaceSetupService, WorkspaceSetupService>();
        services.AddScoped<ISchedulingService, SchedulingService>();
        services.AddScoped<ISessionService, SessionService>();
        services.AddScoped<IUserSessionService, UserSessionService>();
        services.AddScoped<ISiteService, SiteService>();
        services.AddScoped<ISiteSettingsService, SiteSettingsService>();
        services.AddScoped<IStarterTemplateService, StarterTemplateService>();
        // Nullable org context for services that serve both a tenant and the site-admin scope.
        // Products that register OrgContext through AddOrgContextFromHttpContext get the same
        // accessor; TryAdd keeps a product's own accessor if it registered one first.
        services.TryAddScoped<OrgContextHolder>();
        services.TryAddScoped<IOrgContextAccessor, HttpContextOrgContextAccessor>();
        services.AddScoped<ITenantSettingsService, TenantSettingsService>();
        services.AddScoped<ITenantUserService, TenantUserService>();
        services.AddScoped<IPlatformTenantAuditWriter, PlatformTenantAuditWriter>();
        services.AddScoped<ISignInAuditRecorder, SignInAuditRecorder>();
        services.AddScoped<IUserManagementService, UserManagementService>();
        services.AddScoped<IPersonalDataExportService, PersonalDataExportService>();
        services.AddScoped<IAccountDeletionService, AccountDeletionService>();
        services.AddScoped<IUtilizationService, UtilizationService>();
        // The conflict timeline is the same answer for every report on the page — it varies by
        // window and site, never by resource type — so it is computed behind its own cache and
        // shared, rather than recomputed inside each report.
        services.AddScoped<Api.Services.Insights.ConflictTimelineProvider>();
        services.AddScoped<Api.Services.Insights.IConflictTimelineProvider>(sp =>
            new Api.Services.Insights.CachingConflictTimelineProvider(
                sp.GetRequiredService<Api.Services.Insights.ConflictTimelineProvider>(),
                sp.GetRequiredService<OrgContext>(),
                sp.GetRequiredService<Api.Services.Caching.AnalyticsCache>()));

        // Insights is wrapped in a short-TTL read-through cache (dashboard hot path).
        services.AddScoped<Api.Services.Insights.InsightsService>();
        services.AddScoped<Api.Services.Insights.IInsightsService>(sp =>
            new Api.Services.Insights.CachingInsightsService(
                sp.GetRequiredService<Api.Services.Insights.InsightsService>(),
                sp.GetRequiredService<OrgContext>(),
                sp.GetRequiredService<Api.Services.Caching.AnalyticsCache>()));

        // ── Reporting ─────────────────────────────────────────────────────────
        services.AddScoped<IReportingTokenService, ReportingTokenService>();
        services.AddScoped<IReportingQueryService, ReportingQueryService>();

        // ── Platform API (MCP) ────────────────────────────────────────────────
        services.AddScoped<Api.Services.PlatformApi.IApiAccessTokenService,
            Api.Services.PlatformApi.ApiAccessTokenService>();

        // The MCP server runs in stateless mode: every request carries its own bearer token and is
        // authorized on its own. A stateful session would outlive the credential that opened it,
        // letting a revoked token keep working until the session dropped.
        services.AddSingleton<Api.PlatformApi.Mcp.McpSolveThrottle>();
        services.AddMcpServer(options =>
            {
                options.ServerInfo = new() { Name = "orkyo-schedule", Version = "2.0.0" };
            })
            .WithHttpTransport(options =>
                options.SessionMode = ModelContextProtocol.AspNetCore.HttpServerSessionMode.Stateless)
            .WithTools<Api.PlatformApi.Mcp.ScheduleTools>()
            .WithTools<Api.PlatformApi.Mcp.PlanningTools>()
            .WithTools<Api.PlatformApi.Mcp.AutoScheduleTools>()
            .WithTools<Api.PlatformApi.Mcp.LifecycleTools>()
            // One filter around every tools/call: per-call attribution logging, and
            // containment so raw exception text never reaches an outside LLM client.
            .WithRequestFilters(filters =>
                filters.AddCallToolFilter(Api.PlatformApi.Mcp.McpToolPipeline.AuditAndContainErrors));

        // ── Scheduling solver (solvers + analyzer singleton — stateless and thread-safe) ──
        services.AddScoped<SchedulingProblemBuilder>();
        services.AddSingleton<SchedulingFeasibilityAnalyzer>();
        services.AddSingleton<ISchedulingSolver, OrToolsSchedulingSolver>();
        services.AddSingleton<ISchedulingSolver, GreedySchedulingSolver>();
        services.AddScoped<IAutoScheduleService, AutoScheduleService>();

        return services;
    }

    /// <summary>
    /// True when no Turnstile secret is set and the environment is not Development. The
    /// environment comes from configuration because no host environment exists at registration;
    /// an unset name counts as not Development.
    /// </summary>
    internal static bool IsChallengeVerificationDisabledOutsideDevelopment(IConfiguration configuration) =>
        string.IsNullOrEmpty(configuration[ConfigKeys.TurnstileSecretKey]) &&
        !string.Equals(configuration[ConfigKeys.AspNetCoreEnvironment], EnvironmentNames.Development,
            StringComparison.OrdinalIgnoreCase);
}
