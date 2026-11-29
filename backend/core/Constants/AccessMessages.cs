namespace Api.Constants;

/// <summary>
/// User-facing sentences for the access model. They are constants because the same
/// refusal is delivered through several channels — an identity-link failure, a 403
/// on the public account endpoint, a refused workspace creation — and a visitor who
/// meets two of them should not be told two different things.
/// </summary>
/// <remarks>
/// Only wording both editions deliver lives here. The SaaS-only refusal for self-service
/// workspace creation (design-partner programme) is <c>DesignPartnerMessages</c> in orkyo-saas.
/// </remarks>
public static class AccessMessages
{
    /// <summary>Someone authenticated successfully but nobody has invited them.</summary>
    public const string InvitationOnly = "Access to Orkyo is currently by invitation only.";
}
