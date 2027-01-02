using System.Diagnostics.CodeAnalysis;
using Api.Endpoints;
using Api.Endpoints.Admin;
using Api.Endpoints.Ai;
using Api.Endpoints.PlatformApi;
using Api.Endpoints.Reporting;
using Microsoft.AspNetCore.Builder;

namespace Api.Configuration;

[ExcludeFromCodeCoverage(Justification = "Pure endpoint registration glue — no logic to unit-test")]
public static class FoundationEndpointExtensions
{
    /// <summary>
    /// Maps all foundation-owned endpoints. Products call this once and add only their
    /// product-specific endpoints on top.
    /// </summary>
    public static WebApplication MapFoundationEndpoints(this WebApplication app)
    {
        ProductSeams.Require(app.Services);

        // Auth / BFF
        app.MapBffAuthEndpoints();
        app.MapSessionEndpoints();
        app.MapAccountLifecycleEndpoints();
        app.MapAccountEmailChangeEndpoints();

        // Admin
        app.MapAuditEndpoints();
        app.MapConfigurationAdminEndpoints();
        app.MapDiagnosticsAdminEndpoints();
        app.MapFeedbackAdminEndpoints();
        app.MapSettingsAdminEndpoints();
        app.MapUserAdminEndpoints();

        // Features
        app.MapAiCredentialEndpoints();
        app.MapAiAllowanceEndpoints();
        app.MapAiStatusEndpoints();
        app.MapAiChatEndpoints();
        app.MapAiConversationEndpoints();
        app.MapAnnouncementEndpoints();
        app.MapTenantAuditEndpoints();
        app.MapTenantMembershipEndpoints();
        app.MapAutoScheduleEndpoints();
        app.MapConflictsEndpoints();
        app.MapContactEndpoints();
        app.MapClientErrorEndpoints();
        app.MapCriteriaEndpoints();
        app.MapCriterionApplicabilityEndpoints();
        app.MapExportEndpoints();
        app.MapCalendarFeedEndpoints();
        app.MapFeedbackEndpoints();
        app.MapFloorplanEndpoints();
        app.MapGroupCapabilityEndpoints();
        app.MapInsightsEndpoints();
        app.MapPresetEndpoints();
        app.MapRequestEndpoints();
        app.MapResourceAssignmentEndpoints();
        app.MapResourceCustomFieldEndpoints();
        app.MapListDefinitionEndpoints();
        app.MapListInstanceEndpoints();
        app.MapResourceEndpoints();
        app.MapResourcePhotoEndpoints();
        app.MapResourceGroupEndpoints();
        app.MapResourceGroupMemberEndpoints();
        app.MapResourceTypeEndpoints();
        app.MapResourceTypeCatalogEndpoints();
        app.MapWorkspaceSetupEndpoints();
        app.MapRoutingEndpoints();
        app.MapAvailabilityEventEndpoints();
        app.MapSchedulingEndpoints();
        app.MapSearchEndpoints();
        app.MapSecurityEndpoints();
        app.MapTransferEndpoints();
        app.MapQuotaEndpoints();
        app.MapSettingsEndpoints();
        app.MapSiteEndpoints();
        app.MapTemplateEndpoints();
        app.MapUserAnnouncementEndpoints();
        app.MapUserManagementEndpoints();
        app.MapUserPreferencesEndpoints();
        app.MapUtilizationEndpoints();
        app.MapReportingEndpoints();
        app.MapReportingTokenEndpoints();
        app.MapApiAccessTokenEndpoints();
        app.MapOrkyoMcpEndpoints();

        return app;
    }
}
