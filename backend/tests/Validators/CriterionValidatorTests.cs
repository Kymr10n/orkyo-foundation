using Api.Constants;
using Api.Models;
using Api.Validators;
using FluentValidation;

namespace Api.Tests.Validators;

public class CriterionValidatorTests
{
    private readonly IValidator<CreateCriterionRequest> _createValidator = new CreateCriterionRequestValidator();
    private readonly IValidator<UpdateCriterionRequest> _updateValidator = new UpdateCriterionRequestValidator();

    #region CreateCriterionRequest

    [Fact]
    public void Create_ValidNumberCriterion_Passes()
    {
        var request = new CreateCriterionRequest
        {
            Name = "Temperature",
            DataType = CriterionDataType.Number,
            Unit = "°C",
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.True(result.IsValid);
    }

    [Fact]
    public void Create_ValidEnumCriterion_Passes()
    {
        var request = new CreateCriterionRequest
        {
            Name = "FloorType",
            DataType = CriterionDataType.Enum,
            EnumValues = new List<string> { "Carpet", "Wood", "Tile" },
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.True(result.IsValid);
    }

    [Fact]
    public void Create_ValidBooleanCriterion_Passes()
    {
        var request = new CreateCriterionRequest
        {
            Name = "HasWifi",
            DataType = CriterionDataType.Boolean,
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.True(result.IsValid);
    }

    [Theory]
    [InlineData("")]
    [InlineData(null)]
    public void Create_EmptyName_Fails(string? name)
    {
        var request = new CreateCriterionRequest
        {
            Name = name!,
            DataType = CriterionDataType.Number,
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, e => e.PropertyName == "Name");
    }

    [Fact]
    public void Create_NameTooLong_Fails()
    {
        var request = new CreateCriterionRequest
        {
            Name = new string('a', DomainLimits.CriterionNameMaxLength + 1),
            DataType = CriterionDataType.Number,
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, e => e.PropertyName == "Name");
    }

    [Theory]
    [InlineData("validName")]
    [InlineData("Name_with_underscores")]
    [InlineData("Name-with-hyphens")]
    [InlineData("A123")]
    [InlineData("mixed_CASE-123")]
    public void Create_ValidNameFormats_Pass(string name)
    {
        var request = new CreateCriterionRequest
        {
            Name = name,
            DataType = CriterionDataType.Number,
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.True(result.IsValid);
    }

    [Theory]
    [InlineData("1StartWithNumber")]
    [InlineData("_StartWithUnderscore")]
    [InlineData("-StartWithHyphen")]
    [InlineData("has spaces")]
    [InlineData("has.dots")]
    [InlineData("special@char")]
    [InlineData("special!")]
    public void Create_InvalidNameFormats_Fail(string name)
    {
        var request = new CreateCriterionRequest
        {
            Name = name,
            DataType = CriterionDataType.Number,
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, e => e.ErrorMessage.Contains("must start with a letter"));
    }

    [Fact]
    public void Create_DuplicateEnumValues_Fails()
    {
        var request = new CreateCriterionRequest
        {
            Name = "Color",
            DataType = CriterionDataType.Enum,
            EnumValues = new List<string> { "A", "B", "A" },
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, e => e.ErrorMessage.Contains("unique"));
    }

    [Fact]
    public void Create_CaseDifferentEnumValues_Pass()
    {
        var request = new CreateCriterionRequest
        {
            Name = "Color",
            DataType = CriterionDataType.Enum,
            EnumValues = new List<string> { "a", "A" },
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.True(result.IsValid);
    }

    public static TheoryData<List<string>?, string> InvalidApplicability => new()
    {
        { null, "At least one applicability value is required." },
        { new List<string>(), "At least one applicability value is required." },
        { new List<string> { "space", "space" }, "Duplicate applicability values are not allowed." },
        { new List<string> { "" }, "Applicability values cannot be empty." },
    };

    [Theory]
    [MemberData(nameof(InvalidApplicability))]
    public void Create_InvalidApplicability_Fails(List<string>? keys, string message)
    {
        var result = _createValidator.Validate(new CreateCriterionRequest
        {
            Name = "Flavor",
            DataType = CriterionDataType.Boolean,
            ResourceTypeKeys = keys!,
        });
        Assert.Contains(result.Errors, e => e.ErrorMessage == message);
    }

    [Fact]
    public void Create_EnumTypeWithoutValues_Fails()
    {
        var request = new CreateCriterionRequest
        {
            Name = "FloorType",
            DataType = CriterionDataType.Enum,
            EnumValues = null,
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, e => e.ErrorMessage.Contains("Enum type requires"));
    }

    [Fact]
    public void Create_EnumTypeWithEmptyList_Fails()
    {
        var request = new CreateCriterionRequest
        {
            Name = "FloorType",
            DataType = CriterionDataType.Enum,
            EnumValues = new List<string>(),
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.False(result.IsValid);
    }

    [Fact]
    public void Create_EnumTypeWithEmptyStringValue_Fails()
    {
        var request = new CreateCriterionRequest
        {
            Name = "FloorType",
            DataType = CriterionDataType.Enum,
            EnumValues = new List<string> { "Wood", "" },
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, e => e.ErrorMessage.Contains("Enum values cannot be empty"));
    }

    [Fact]
    public void Create_NonEnumType_IgnoresEnumValues()
    {
        var request = new CreateCriterionRequest
        {
            Name = "Temperature",
            DataType = CriterionDataType.Number,
            EnumValues = null, // OK for non-enum
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.True(result.IsValid);
    }

    [Fact]
    public void Create_UnitTooLong_Fails()
    {
        var request = new CreateCriterionRequest
        {
            Name = "Temperature",
            DataType = CriterionDataType.Number,
            Unit = new string('x', DomainLimits.CriterionUnitMaxLength + 1),
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, e => e.PropertyName == "Unit");
    }

    [Fact]
    public void Create_UnitAtMaxLength_Passes()
    {
        var request = new CreateCriterionRequest
        {
            Name = "Temperature",
            DataType = CriterionDataType.Number,
            Unit = new string('x', DomainLimits.CriterionUnitMaxLength),
            ResourceTypeKeys = new List<string> { "space" }
        };
        var result = _createValidator.Validate(request);
        Assert.True(result.IsValid);
    }

    #endregion

    #region UpdateCriterionRequest

    [Fact]
    public void Update_EmptyRequest_Passes()
    {
        var result = _updateValidator.Validate(new UpdateCriterionRequest());
        Assert.True(result.IsValid);
    }

    [Fact]
    public void Update_NullName_Passes()
    {
        // No rename → Name rules are skipped.
        var result = _updateValidator.Validate(new UpdateCriterionRequest { Description = "x" });
        Assert.True(result.IsValid);
    }

    [Fact]
    public void Update_ValidName_Passes()
    {
        var result = _updateValidator.Validate(new UpdateCriterionRequest { Name = "Renamed_Criterion-1" });
        Assert.True(result.IsValid);
    }

    [Theory]
    [InlineData("")]          // empty
    [InlineData("1leading")]  // starts with a digit
    [InlineData(" spaced")]   // starts with a space
    [InlineData("has space")] // contains a space
    public void Update_InvalidNameFormat_Fails(string name)
    {
        var result = _updateValidator.Validate(new UpdateCriterionRequest { Name = name });
        Assert.False(result.IsValid);
    }

    [Fact]
    public void Update_ValidEnumValues_Passes()
    {
        var request = new UpdateCriterionRequest
        {
            EnumValues = new List<string> { "A", "B", "C" }
        };
        var result = _updateValidator.Validate(request);
        Assert.True(result.IsValid);
    }

    [Fact]
    public void Update_EmptyEnumValuesList_Fails()
    {
        var request = new UpdateCriterionRequest
        {
            EnumValues = new List<string>()
        };
        var result = _updateValidator.Validate(request);
        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, e => e.ErrorMessage.Contains("Enum values cannot be empty when provided"));
    }

    [Fact]
    public void Update_DuplicateEnumValues_Fails()
    {
        var request = new UpdateCriterionRequest
        {
            EnumValues = new List<string> { "A", "B", "A" }
        };
        var result = _updateValidator.Validate(request);
        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, e => e.ErrorMessage.Contains("unique"));
    }

    [Fact]
    public void Update_EnumValuesWithEmptyString_Fails()
    {
        var request = new UpdateCriterionRequest
        {
            EnumValues = new List<string> { "A", "" }
        };
        var result = _updateValidator.Validate(request);
        Assert.False(result.IsValid);
    }

    [Fact]
    public void Update_UnitTooLong_Fails()
    {
        var request = new UpdateCriterionRequest
        {
            Unit = new string('x', DomainLimits.CriterionUnitMaxLength + 1)
        };
        var result = _updateValidator.Validate(request);
        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, e => e.PropertyName == "Unit");
    }

    [Fact]
    public void Update_ValidUnit_Passes()
    {
        var request = new UpdateCriterionRequest { Unit = "kg" };
        var result = _updateValidator.Validate(request);
        Assert.True(result.IsValid);
    }

    #endregion
}
