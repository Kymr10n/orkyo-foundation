using Api.Models.Reporting;

namespace Api.Services.Reporting;

public interface IReportingQueryService
{
    Task<ReportingResult<SpaceUtilizationRow>> GetSpaceUtilizationAsync(
        OrgContext tenant, ReportingQuery query, CancellationToken ct = default);

    Task<ReportingResult<ResourceUtilizationRow>> GetResourceUtilizationAsync(
        OrgContext tenant, ReportingQuery query, CancellationToken ct = default);

    Task<ReportingResult<AllocationRow>> GetAllocationsAsync(
        OrgContext tenant, ReportingQuery query, CancellationToken ct = default);

    Task<ReportingResult<RequestThroughputRow>> GetRequestThroughputAsync(
        OrgContext tenant, ReportingQuery query, CancellationToken ct = default);

    Task<ReportingResult<ConflictRow>> GetConflictsAsync(
        OrgContext tenant, ReportingQuery query, CancellationToken ct = default);

    Task<ReportingResult<AbsenceRow>> GetAbsencesAsync(
        OrgContext tenant, ReportingQuery query, bool peopleLevelEnabled,
        CancellationToken ct = default);

    Task<ReportingResult<CapacityVsDemandRow>> GetCapacityVsDemandAsync(
        OrgContext tenant, ReportingQuery query, CancellationToken ct = default);
}
