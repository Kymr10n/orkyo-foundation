using Api.Constants;
using Api.Models;
using FluentValidation;

namespace Api.Validators;

public class CompleteWorkspaceSetupRequestValidator : AbstractValidator<CompleteWorkspaceSetupRequest>
{
    public CompleteWorkspaceSetupRequestValidator()
    {
        RuleFor(x => x.ResourceTypeKeys).NotNull().WithMessage("Resource type keys are required");
        // Every key is checked before the first one is activated, so a bad key activates nothing.
        RuleForEach(x => x.ResourceTypeKeys)
            .Must(key => key is not null && ResourceTypeCatalog.Find(key) is not null)
            .WithMessage("'{PropertyValue}' is not a catalog resource type");
    }
}
