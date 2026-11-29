using FluentValidation;

namespace Api.Validators;

/// <summary>
/// Enum values are matched by exact string in <c>CriterionValueValidator</c> and stored as-is, so
/// two entries that differ only in case are two distinct values and only exact duplicates are
/// rejected. Create and update share this rule so a criterion cannot be created in a shape it
/// could not be updated to.
/// </summary>
internal static class CriterionEnumValueRules
{
    public const string UniqueMessage = "Enum values must be unique";

    public static IRuleBuilderOptions<T, List<string>> UniqueEnumValues<T>(
        this IRuleBuilder<T, List<string>> rule) =>
        // Null is NotNull's job (create reports it as "requires at least one enum value").
        rule.Must(values => values is null || values.Distinct(StringComparer.Ordinal).Count() == values.Count)
            .WithMessage(UniqueMessage);
}
