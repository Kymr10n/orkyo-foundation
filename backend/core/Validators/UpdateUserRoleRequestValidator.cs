using Api.Models;
using Api.Security;
using FluentValidation;

namespace Api.Validators;

public class UpdateUserRoleRequestValidator : AbstractValidator<UpdateUserRoleRequest>
{
    public UpdateUserRoleRequestValidator()
    {
        RuleFor(x => x.Role)
            .IsInEnum().WithMessage("Role is not valid")
            .NotEqual(TenantRole.None).WithMessage("Role is not valid");
    }
}
