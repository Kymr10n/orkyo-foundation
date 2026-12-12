using System.Net;
using System.Net.Http;
using System.Text.Json;
using Api.Integrations.Keycloak;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Orkyo.Shared;
using Orkyo.Shared.Keycloak;

namespace Orkyo.Foundation.Tests.Integrations.Keycloak;

/// <summary>
/// Unit tests for <see cref="KeycloakAdminService"/>.
/// All HTTP calls are intercepted by a programmatic <see cref="HttpMessageHandler"/>
/// so no live Keycloak is required.
/// </summary>
public class KeycloakAdminServiceTests
{
    // ── factory helpers ────────────────────────────────────────────────────

    private static KeycloakOptions DefaultOptions => new()
    {
        BaseUrl = "http://keycloak:8080",
        Realm = "test-realm",
        BackendClientId = "backend",
        BackendClientSecret = "secret",
        PasswordCheckClientId = TestConstants.CheckClientId,
        PasswordCheckClientSecret = TestConstants.CheckClientCredential
    };

    private static IConfiguration DefaultConfiguration =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                [ConfigKeys.AppBaseUrl] = "https://app.example.com"
            })
            .Build();

    private static string TokenJson(string token = "admin-token", int expiresIn = 3600) =>
        JsonSerializer.Serialize(new { access_token = token, expires_in = expiresIn });

    private static string UsersJson(string userId = "kc-user-id") =>
        JsonSerializer.Serialize(new[] { new { id = userId, username = "user@example.com", email = "user@example.com" } });

    private static string UserJson(string userId = "kc-user-id") =>
        JsonSerializer.Serialize(new { id = userId, username = "user@example.com", email = "user@example.com" });

    private static string CredentialsJson(string id = "cred-1", string type = "otp", long? createdDate = null) =>
        JsonSerializer.Serialize(new[] { new { id, type, userLabel = "Authenticator App", createdDate } });

    private static string EmptyArrayJson() => "[]";

    /// <summary>
    /// Build a service with a custom handler that returns pre-programmed responses
    /// per URL fragment match.
    /// </summary>
    private static KeycloakAdminService Build(IEnumerable<(string urlFragment, HttpStatusCode status, string body)> routes)
    {
        var handler = new StubHttpMessageHandler(Dispatch(routes));
        var client = new HttpClient(handler) { BaseAddress = new Uri("http://keycloak:8080") };
        return new KeycloakAdminService(client, DefaultConfiguration, NullLogger<KeycloakAdminService>.Instance, DefaultOptions,
            TimeProvider.System, new KeycloakAdminTokenCache());
    }

    /// <summary>
    /// Build a service whose responses are produced by <paramref name="responder"/> and whose
    /// requests (and their bodies) are captured for assertion — used where header control or
    /// call-sequence assertions are needed (e.g. the create-user + reset-password flow).
    /// </summary>
    private static (KeycloakAdminService svc, StubHttpMessageHandler handler) BuildCapturing(
        Func<HttpRequestMessage, HttpResponseMessage> responder)
    {
        var handler = new StubHttpMessageHandler(responder);
        var client = new HttpClient(handler) { BaseAddress = new Uri("http://keycloak:8080") };
        return (new KeycloakAdminService(client, DefaultConfiguration, NullLogger<KeycloakAdminService>.Instance, DefaultOptions,
            TimeProvider.System, new KeycloakAdminTokenCache()), handler);
    }

    // Token + user lookup preamble that every method needs.
    // Test-specific routes are added BEFORE the generic user-lookup fallback so
    // they take priority when both match the same URL fragment.
    private static IEnumerable<(string, HttpStatusCode, string)> TokenAndUser(
        IEnumerable<(string, HttpStatusCode, string)>? additional = null)
    {
        var routes = new List<(string, HttpStatusCode, string)>
        {
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
        };
        if (additional != null)
            routes.AddRange(additional);
        // Generic user-lookup fallback — must come after test-specific routes.
        routes.Add(("/users/kc-user-id", HttpStatusCode.OK, UserJson()));
        return routes;
    }

    // ── GetAdminTokenAsync / auth failure ─────────────────────────────────

    [Fact]
    public async Task GetAdminToken_Failure_ThrowsKeycloakAdminException()
    {
        var svc = Build([("openid-connect/token", HttpStatusCode.Unauthorized, "")]);

        var act = () => svc.GetUserSessionsAsync("kc-user-id");
        await act.Should().ThrowAsync<KeycloakAdminException>();
    }

    [Fact]
    public async Task GetAdminToken_AsksForTheAdminApiScope()
    {
        // Keycloak 26.8.2 requires the kc-admin-api audience on the Admin REST API.
        var (svc, handler) = BuildCapturing(req => AdminTokenResponder(req, scopeGranted: true));

        await svc.GetUserSessionsAsync("kc-user-id");

        var grants = handler.Bodies.Where(b => b.Contains("grant_type=client_credentials")).ToList();
        grants.Should().ContainSingle().Which.Should().Contain($"scope={KeycloakAdminService.AdminApiScope}");
    }

    [Fact]
    public async Task GetAdminToken_FallsBackWithoutTheScope_WhenTheRealmDoesNotGrantIt()
    {
        // A realm older than 26.8.2, or not yet converged by the deploy script, answers
        // invalid_scope; the request is repeated the way every call made it before.
        var (svc, handler) = BuildCapturing(req => AdminTokenResponder(req, scopeGranted: false));

        var sessions = await svc.GetUserSessionsAsync("kc-user-id");

        sessions.Should().BeEmpty();
        var grants = handler.Bodies.Where(b => b.Contains("grant_type=client_credentials")).ToList();
        grants.Should().HaveCount(2);
        grants[0].Should().Contain("scope=");
        grants[1].Should().NotContain("scope=");
    }

    [Fact]
    public async Task GetAdminToken_AnotherBadRequest_IsNotRetried()
    {
        var (svc, handler) = BuildCapturing(req =>
            req.RequestUri!.ToString().Contains("openid-connect/token")
                ? Json(HttpStatusCode.BadRequest, """{"error":"invalid_client"}""")
                : Json(HttpStatusCode.OK, UserJson()));

        var act = () => svc.GetUserSessionsAsync("kc-user-id");

        await act.Should().ThrowAsync<KeycloakAdminException>();
        handler.Bodies.Count(b => b.Contains("grant_type=client_credentials")).Should().Be(1);
    }

    /// <summary>Token endpoint that grants or refuses the admin scope; every other route answers like a realm with one user and no sessions.</summary>
    private static HttpResponseMessage AdminTokenResponder(HttpRequestMessage req, bool scopeGranted)
    {
        var url = req.RequestUri!.ToString();
        if (url.Contains("openid-connect/token"))
        {
            var form = req.Content!.ReadAsStringAsync().Result;
            if (!scopeGranted && form.Contains("scope="))
                return Json(HttpStatusCode.BadRequest, """{"error":"invalid_scope","error_description":"Invalid scopes: kc-admin-api"}""");
            return Json(HttpStatusCode.OK, TokenJson());
        }
        if (url.Contains("/sessions"))
            return Json(HttpStatusCode.OK, EmptyArrayJson());
        return Json(HttpStatusCode.OK, UserJson());
    }

    // ── GetUserSessionsAsync ───────────────────────────────────────────────

    [Fact]
    public async Task GetUserSessionsAsync_ReturnsSessions_OnSuccess()
    {
        var sessionsJson = JsonSerializer.Serialize(new[]
        {
            new { id = "sess-1", username = "u", ipAddress = "1.2.3.4", start = 1700000000000L, lastAccess = 1700000001000L }
        });

        var svc = Build(TokenAndUser(new[]
        {
            ("/users/kc-user-id/sessions", HttpStatusCode.OK, sessionsJson)
        }));

        var sessions = await svc.GetUserSessionsAsync("kc-user-id");

        sessions.Should().HaveCount(1);
        sessions[0].Id.Should().Be("sess-1");
    }

    [Fact]
    public async Task GetUserSessionsAsync_ReturnsEmpty_WhenResponseIsEmptyArray()
    {
        var svc = Build(TokenAndUser(new[]
        {
            ("/users/kc-user-id/sessions", HttpStatusCode.OK, EmptyArrayJson())
        }));

        var sessions = await svc.GetUserSessionsAsync("kc-user-id");

        sessions.Should().BeEmpty();
    }

    // ── RevokeSessionAsync ─────────────────────────────────────────────────

    [Fact]
    public async Task RevokeSessionAsync_Succeeds_On204()
    {
        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/sessions/sess-99", HttpStatusCode.NoContent, "")
        ]);

        var act = () => svc.RevokeSessionAsync("sess-99");
        await act.Should().NotThrowAsync();
    }

    [Fact]
    public async Task RevokeSessionAsync_Throws_OnUpstreamError()
    {
        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/sessions/sess-99", HttpStatusCode.InternalServerError, "error")
        ]);

        var act = () => svc.RevokeSessionAsync("sess-99");
        await act.Should().ThrowAsync<KeycloakAdminException>();
    }

    // ── LogoutAllSessionsAsync ─────────────────────────────────────────────

    [Fact]
    public async Task LogoutAllSessionsAsync_PostsToTheUsersLogoutRoute()
    {
        var (svc, handler) = BuildCapturing(Dispatch(TokenAndUser(
        [
            ("/users/kc-user-id/logout", HttpStatusCode.NoContent, "")
        ])));

        await svc.LogoutAllSessionsAsync("kc-user-id");

        // The token request is a POST too; the logout is the one on the user's route.
        handler.Requests.Should().ContainSingle(r => r.Method == HttpMethod.Post && r.RequestUri!.AbsolutePath.EndsWith("/users/kc-user-id/logout"));
    }

    // ── GetUserFederationStatusAsync ───────────────────────────────────────

    [Fact]
    public async Task GetUserFederationStatusAsync_ReturnsFederated_WhenIdentitiesPresent()
    {
        var fedJson = JsonSerializer.Serialize(new[]
        {
            new { identityProvider = "google", userId = "gid", userName = "u" }
        });

        var svc = Build(TokenAndUser(new[]
        {
            ("/users/kc-user-id/federated-identity", HttpStatusCode.OK, fedJson)
        }));

        var result = await svc.GetUserFederationStatusAsync("kc-user-id");

        result.IsFederated.Should().BeTrue();
        result.IdentityProvider.Should().Be("google");
    }

    [Fact]
    public async Task GetUserFederationStatusAsync_ReturnsNotFederated_WhenEmptyArray()
    {
        var svc = Build(TokenAndUser(new[]
        {
            ("/users/kc-user-id/federated-identity", HttpStatusCode.OK, EmptyArrayJson())
        }));

        var result = await svc.GetUserFederationStatusAsync("kc-user-id");

        result.IsFederated.Should().BeFalse();
    }

    [Fact]
    public async Task GetUserFederationStatusAsync_ReturnsNotFederated_WhenUpstreamFails()
    {
        // Non-success status → method swallows and returns (false, null)
        var svc = Build(TokenAndUser(new[]
        {
            ("/users/kc-user-id/federated-identity", HttpStatusCode.InternalServerError, "error")
        }));

        var result = await svc.GetUserFederationStatusAsync("kc-user-id");

        result.IsFederated.Should().BeFalse();
    }

    [Fact]
    public async Task GetUserFederationStatusAsync_ReturnsNotFederated_WhenExceptionThrown()
    {
        // Exception during ResolveUser → best-effort catch swallows it
        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users/kc-user-id", HttpStatusCode.NotFound, "")   // user not found → ResolveUser throws → caught by outer try/catch
        ]);

        var result = await svc.GetUserFederationStatusAsync("kc-user-id");

        result.IsFederated.Should().BeFalse();
    }

    // ── UserExistsAsync ────────────────────────────────────────────────────

    [Fact]
    public async Task UserExistsAsync_ReturnsTrue_WhenUsersListNonEmpty()
    {
        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users?email=", HttpStatusCode.OK, UsersJson())
        ]);

        var result = await svc.UserExistsAsync("u@example.com");

        result.Should().BeTrue();
    }

    [Fact]
    public async Task UserExistsAsync_ReturnsFalse_WhenUsersListEmpty()
    {
        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users?email=", HttpStatusCode.OK, EmptyArrayJson())
        ]);

        var result = await svc.UserExistsAsync("new@example.com");

        result.Should().BeFalse();
    }

    // ── CreateUserAsync ────────────────────────────────────────────────────

    /// <summary>Responder for the happy-path create-user flow: token → user-exists check →
    /// POST /users (201 + Location) → PUT reset-password (204).</summary>
    private static HttpResponseMessage CreateUserResponder(HttpRequestMessage req, string newUserId = "new-user-id")
    {
        var url = req.RequestUri!.ToString();
        if (url.Contains("openid-connect/token"))
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(TokenJson()) };
        if (url.Contains("/users?email="))
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(EmptyArrayJson()) };
        if (req.Method == HttpMethod.Put && url.Contains("/reset-password"))
            return new HttpResponseMessage(HttpStatusCode.NoContent);
        if (req.Method == HttpMethod.Post && url.EndsWith("/users"))
        {
            var resp = new HttpResponseMessage(HttpStatusCode.Created);
            resp.Headers.Location = new Uri($"http://keycloak:8080/admin/realms/test-realm/users/{newUserId}");
            return resp;
        }
        return new HttpResponseMessage(HttpStatusCode.NotFound) { Content = new StringContent($"No route: {url}") };
    }

    [Fact]
    public async Task CreateUserAsync_Succeeds_WhenUserDoesNotExist()
    {
        var (svc, _) = BuildCapturing(req => CreateUserResponder(req));

        var act = () => svc.CreateUserAsync("new@example.com", "pass123", emailVerified: true);
        await act.Should().NotThrowAsync();
    }

    // ── VerifyCurrentPasswordAsync ───────────────────────────────────────

    /// <summary>Admin token, user lookup, and a password grant that succeeds only for the given
    /// password and (when required) the given TOTP code — the realm's conditional-OTP step.</summary>
    /// <summary>The credential the fake realm accepts and the tests send; a fixture, not a real value.</summary>
    private const string CurrentCredential = "fixture-value";
    private const string KcUserId = "kc-user-id";

    private static HttpResponseMessage PasswordGrantResponder(HttpRequestMessage req, string? requiredTotp)
    {
        var url = req.RequestUri!.ToString();
        if (url.Contains("openid-connect/token"))
        {
            var form = req.Content!.ReadAsStringAsync().Result;
            if (!form.Contains("grant_type=password"))
                return Json(HttpStatusCode.OK, TokenJson());
            var ok = form.Contains($"password={CurrentCredential}")
                && (requiredTotp is null || form.Contains($"totp={requiredTotp}"));
            return Json(ok ? HttpStatusCode.OK : HttpStatusCode.Unauthorized, ok ? TokenJson() : """{"error":"invalid_grant"}""");
        }
        return Json(HttpStatusCode.OK, UserJson());
    }

    private static HttpResponseMessage Json(HttpStatusCode status, string body) =>
        new(status) { Content = new StringContent(body, System.Text.Encoding.UTF8, "application/json") };

    [Fact]
    public async Task VerifyCurrentPasswordAsync_SendsTheTotpCode_WhenGiven()
    {
        var (svc, handler) = BuildCapturing(req => PasswordGrantResponder(req, requiredTotp: "654321"));

        await svc.VerifyCurrentPasswordAsync(KcUserId, CurrentCredential, totp: "654321");

        var grant = handler.Bodies.Single(b => b.Contains("grant_type=password"));
        grant.Should().Contain("totp=654321");
    }

    [Fact]
    public async Task VerifyCurrentPasswordAsync_OmitsTotp_WhenNotGiven()
    {
        var (svc, handler) = BuildCapturing(req => PasswordGrantResponder(req, requiredTotp: null));

        await svc.VerifyCurrentPasswordAsync(KcUserId, CurrentCredential);

        handler.Bodies.Single(b => b.Contains("grant_type=password")).Should().NotContain("totp=");
    }

    [Fact]
    public async Task VerifyCurrentPasswordAsync_ARejectedGrant_IsTheIncorrectPasswordError()
    {
        // A TOTP user without the code and a wrong password come back the same way from Keycloak.
        var (svc, _) = BuildCapturing(req => PasswordGrantResponder(req, requiredTotp: "654321"));

        var act = () => svc.VerifyCurrentPasswordAsync(KcUserId, CurrentCredential);

        var ex = await act.Should().ThrowAsync<KeycloakAdminException>();
        ex.Which.StatusCode.Should().Be(400);
    }

    [Fact]
    public async Task VerifyCurrentPasswordAsync_RunsOnTheCheckClient_NotTheBackendClient()
    {
        // The password grant is off on the backend client (foundation#101); the dedicated
        // check client carries it.
        var (svc, handler) = BuildCapturing(req => PasswordGrantResponder(req, requiredTotp: null));

        await svc.VerifyCurrentPasswordAsync(KcUserId, CurrentCredential);

        var grant = handler.Bodies.Single(b => b.Contains("grant_type=password"));
        grant.Should().Contain($"client_id={TestConstants.CheckClientId}");
        grant.Should().NotContain($"client_id={DefaultOptions.BackendClientId}");
    }

    [Theory]
    [InlineData(HttpStatusCode.BadRequest, """{"error":"unauthorized_client","error_description":"Client not allowed for direct access grants"}""")]
    [InlineData(HttpStatusCode.Unauthorized, """{"error":"invalid_client"}""")]
    [InlineData(HttpStatusCode.InternalServerError, "upstream failure, not JSON")]
    public async Task VerifyCurrentPasswordAsync_ARefusalOfTheCheckItself_IsUnavailable_NotAWrongPassword(
        HttpStatusCode status, string body)
    {
        // These used to surface as "Current password is incorrect" and hid a broken
        // configuration for months.
        var (svc, _) = BuildCapturing(req => req.RequestUri!.ToString().Contains("openid-connect/token")
            && req.Content!.ReadAsStringAsync().Result.Contains("grant_type=password")
                ? Json(status, body)
                : PasswordGrantResponder(req, requiredTotp: null));

        var act = () => svc.VerifyCurrentPasswordAsync(KcUserId, CurrentCredential);

        var ex = await act.Should().ThrowAsync<KeycloakAdminException>();
        ex.Which.StatusCode.Should().Be(502);
        ex.Which.Message.Should().Be("Password check unavailable");
    }

    [Fact]
    public async Task ChangePasswordAsync_PassesTheTotpCodeToTheCheck()
    {
        var (svc, handler) = BuildCapturing(req => PasswordGrantResponder(req, requiredTotp: "654321"));

        await svc.ChangePasswordAsync(KcUserId, CurrentCredential, "a-new-one-long-enough", totp: "654321");

        handler.Bodies.Single(b => b.Contains("grant_type=password")).Should().Contain("totp=654321");
    }

    [Fact]
    public async Task CreateUserAsync_SetsPassword_ViaResetPasswordEndpoint()
    {
        var (svc, handler) = BuildCapturing(req => CreateUserResponder(req));

        await svc.CreateUserAsync("new@example.com", CurrentCredential, emailVerified: true);

        // Keycloak 26 ignores inline credentials on creation, so the password must be set by a
        // dedicated reset-password PUT for the newly created user, carrying a non-temporary credential.
        var pwIndex = handler.Requests.FindIndex(r =>
            r.Method == HttpMethod.Put &&
            r.RequestUri!.ToString().Contains("/users/new-user-id/reset-password"));
        pwIndex.Should().BeGreaterThanOrEqualTo(0, "the password must be set via reset-password");
        handler.Bodies[pwIndex].Should().Contain(CurrentCredential);
        handler.Bodies[pwIndex].Should().Contain("\"temporary\":false");
    }

    /// <summary>An empty body that cancels <paramref name="cts"/> as the client reads it, so the
    /// caller goes away exactly when the create response arrives.</summary>
    private sealed class CancelOnReadContent(CancellationTokenSource cts) : HttpContent
    {
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context)
        {
            cts.Cancel();
            return Task.CompletedTask;
        }

        protected override bool TryComputeLength(out long length)
        {
            length = 0;
            return true;
        }
    }

    [Fact]
    public async Task CreateUserAsync_StillSetsPassword_WhenCallerCancelsAfterCreate()
    {
        // The user exists in Keycloak once POST /users answers 201. If the caller's token is
        // cancelled at that point, the password PUT must still be sent — otherwise the account
        // stays passwordless and every retry gets a 409.
        using var cts = new CancellationTokenSource();
        var (svc, handler) = BuildCapturing(req =>
        {
            var resp = CreateUserResponder(req);
            if (req.Method == HttpMethod.Post && req.RequestUri!.ToString().EndsWith("/users"))
                resp.Content = new CancelOnReadContent(cts);
            return resp;
        });

        var act = () => svc.CreateUserAsync("new@example.com", CurrentCredential, emailVerified: true, ct: cts.Token);

        await act.Should().NotThrowAsync();
        handler.Requests.Should().Contain(r =>
            r.Method == HttpMethod.Put &&
            r.RequestUri!.ToString().Contains("/users/new-user-id/reset-password"),
            "the password must be set even when the caller has gone away");
    }

    [Fact]
    public async Task CreateUserAsync_Throws_WhenLocationHeaderMissing()
    {
        // POST /users succeeds but returns no Location header → cannot resolve the new user id.
        var (svc, _) = BuildCapturing(req =>
        {
            var url = req.RequestUri!.ToString();
            if (url.Contains("openid-connect/token"))
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(TokenJson()) };
            if (url.Contains("/users?email="))
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(EmptyArrayJson()) };
            // POST /users → 201 with NO Location header.
            return new HttpResponseMessage(HttpStatusCode.Created);
        });

        var act = () => svc.CreateUserAsync("new@example.com", "pass123", emailVerified: true);
        await act.Should().ThrowAsync<KeycloakAdminException>().WithMessage("*user ID*");
    }

    [Fact]
    public async Task CreateUserAsync_Throws409_WhenUserAlreadyExists()
    {
        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users?email=", HttpStatusCode.OK, UsersJson())    // already exists
        ]);

        var act = () => svc.CreateUserAsync("existing@example.com", "pass");
        var ex = await act.Should().ThrowAsync<KeycloakAdminException>();
        ex.Which.StatusCode.Should().Be(StatusCodes.Status409Conflict);
    }

    [Fact]
    public async Task CreateUserAsync_Throws409_WhenKeycloakReturns409()
    {
        // UserExistsAsync returns false but Keycloak returns 409 (race)
        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users?email=", HttpStatusCode.OK, EmptyArrayJson()),
            ("/users", HttpStatusCode.Conflict, "")
        ]);

        var act = () => svc.CreateUserAsync("new@example.com", "pass");
        var ex = await act.Should().ThrowAsync<KeycloakAdminException>();
        ex.Which.StatusCode.Should().Be(StatusCodes.Status409Conflict);
    }

    [Fact]
    public async Task CreateUserAsync_ThrowsGenericError_WhenKeycloakReturnsBadRequest()
    {
        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users?email=", HttpStatusCode.OK, EmptyArrayJson()),
            ("/users", HttpStatusCode.BadRequest, "bad request body")
        ]);

        var act = () => svc.CreateUserAsync("new@example.com", "pass");
        await act.Should().ThrowAsync<KeycloakAdminException>()
            .WithMessage("*create account*");
    }

    // ── DisableUserAsync / EnableUserAsync ────────────────────────────────

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task EnableAndDisable_PutTheEnabledFlag_OnTheUser(bool enabled)
    {
        var (svc, handler) = BuildCapturing(Dispatch(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users/kc-id-1", HttpStatusCode.NoContent, "")
        ]));

        if (enabled) await svc.EnableUserAsync("kc-id-1");
        else await svc.DisableUserAsync("kc-id-1");

        var put = handler.Requests.Should().ContainSingle(r => r.Method == HttpMethod.Put).Subject;
        put.RequestUri!.AbsolutePath.Should().EndWith("/users/kc-id-1");
        handler.Bodies[handler.Requests.IndexOf(put)].Should().Contain($"\"enabled\":{(enabled ? "true" : "false")}");
    }

    // ── DeleteUserAsync ────────────────────────────────────────────────────

    [Fact]
    public async Task DeleteUserAsync_SendsDelete_ForTheUser()
    {
        var (svc, handler) = BuildCapturing(Dispatch(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users/kc-id-del", HttpStatusCode.NoContent, "")
        ]));

        await svc.DeleteUserAsync("kc-id-del");

        handler.Requests.Should().ContainSingle(r => r.Method == HttpMethod.Delete)
            .Which.RequestUri!.AbsolutePath.Should().EndWith("/users/kc-id-del");
    }

    [Fact]
    public async Task DeleteUserAsync_Throws_WhenUpstreamReturnsError()
    {
        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users/kc-id-del", HttpStatusCode.InternalServerError, "")
        ]);

        var act = () => svc.DeleteUserAsync("kc-id-del");
        await act.Should().ThrowAsync<KeycloakAdminException>();
    }

    // ── GetMfaStatusAsync ──────────────────────────────────────────────────

    [Fact]
    public async Task GetMfaStatusAsync_ReturnsTotpEnabled_WhenOtpCredentialPresent()
    {
        var credJson = CredentialsJson("cred-1", "otp", 1700000000000L);

        var svc = Build(TokenAndUser(new[]
        {
            ("/users/kc-user-id/credentials", HttpStatusCode.OK, credJson)
        }));

        var status = await svc.GetMfaStatusAsync("kc-user-id");

        status.TotpEnabled.Should().BeTrue();
        status.TotpCredentialId.Should().Be("cred-1");
        status.TotpCreatedDate.Should().NotBeNull();
    }

    [Fact]
    public async Task GetMfaStatusAsync_ReturnsNotEnabled_WhenNoOtpCredential()
    {
        var svc = Build(TokenAndUser(new[]
        {
            ("/users/kc-user-id/credentials", HttpStatusCode.OK, EmptyArrayJson())
        }));

        var status = await svc.GetMfaStatusAsync("kc-user-id");

        status.TotpEnabled.Should().BeFalse();
        status.RecoveryCodesConfigured.Should().BeFalse();
    }

    // ── GetPasskeysAsync / RenameCredentialAsync ──────────────────────────

    [Fact]
    public async Task GetPasskeysAsync_ReturnsOnlyPasswordlessCredentials_OldestFirst()
    {
        var credJson = JsonSerializer.Serialize(new object[]
        {
            new { id = "pk-new", type = "webauthn-passwordless", userLabel = "Phone", createdDate = 2_000_000_000_000L },
            new { id = "totp", type = "otp", userLabel = "Authenticator App", createdDate = 1_000_000_000_000L },
            new { id = "second-factor", type = "webauthn", userLabel = "Key", createdDate = 1_000_000_000_000L },
            new { id = "pk-old", type = "webauthn-passwordless", userLabel = (string?)null, createdDate = 1_500_000_000_000L },
        });
        var svc = Build(TokenAndUser([("/users/kc-user-id/credentials", HttpStatusCode.OK, credJson)]));

        var passkeys = await svc.GetPasskeysAsync("kc-user-id");

        passkeys.Select(p => p.Id).Should().Equal("pk-old", "pk-new");
        passkeys[0].Label.Should().BeNull();
        passkeys[1].Label.Should().Be("Phone");
        passkeys[1].CreatedDate.Should().Be(DateTimeOffset.FromUnixTimeMilliseconds(2_000_000_000_000L).DateTime);
    }

    [Fact]
    public async Task RenameCredentialAsync_SendsThePlainTextLabel_WhenTheCredentialIsTheUsers()
    {
        var (svc, handler) = BuildCapturing(Dispatch(TokenAndUser(
        [
            ("/users/kc-user-id/credentials/pk-1/userLabel", HttpStatusCode.NoContent, ""),
            ("/users/kc-user-id/credentials", HttpStatusCode.OK, CredentialsJson("pk-1", "webauthn-passwordless")),
        ])));

        await svc.RenameCredentialAsync("kc-user-id", "pk-1", "Work laptop", KeycloakCredentialTypes.Passkey);

        var rename = handler.Requests.Single(r => r.Method == HttpMethod.Put);
        rename.RequestUri!.AbsolutePath.Should().EndWith("/users/kc-user-id/credentials/pk-1/userLabel");
        rename.Content!.Headers.ContentType!.MediaType.Should().Be("text/plain");
        handler.Bodies[handler.Requests.IndexOf(rename)].Should().Be("Work laptop");
    }

    [Fact]
    public async Task RenameCredentialAsync_Throws404AndSendsNothing_WhenTheCredentialIsNotTheUsers()
    {
        var (svc, handler) = BuildCapturing(Dispatch(TokenAndUser(
        [
            ("/users/kc-user-id/credentials", HttpStatusCode.OK, CredentialsJson("someone-elses", "webauthn-passwordless")),
        ])));

        var act = () => svc.RenameCredentialAsync("kc-user-id", "pk-1", "Mine now", KeycloakCredentialTypes.Passkey);

        var ex = await act.Should().ThrowAsync<KeycloakAdminException>();
        ex.Which.StatusCode.Should().Be(StatusCodes.Status404NotFound);
        handler.Requests.Should().NotContain(r => r.Method == HttpMethod.Put);
    }

    [Fact]
    public async Task RenameCredentialAsync_Throws404AndSendsNothing_WhenTheCredentialIsAnotherType()
    {
        // The id is the user's, but it names a password credential: the passkey route must not touch it.
        var (svc, handler) = BuildCapturing(Dispatch(TokenAndUser(
        [
            ("/users/kc-user-id/credentials", HttpStatusCode.OK, CredentialsJson("pw-1", "password")),
        ])));

        var act = () => svc.RenameCredentialAsync("kc-user-id", "pw-1", "Mine now", KeycloakCredentialTypes.Passkey);

        var ex = await act.Should().ThrowAsync<KeycloakAdminException>();
        ex.Which.StatusCode.Should().Be(StatusCodes.Status404NotFound);
        handler.Requests.Should().NotContain(r => r.Method == HttpMethod.Put);
    }

    // ── DeleteUserCredentialAsync ──────────────────────────────────────────

    [Fact]
    public async Task DeleteUserCredentialAsync_Throws404AndSendsNoDelete_WhenTheCredentialIsAnotherType()
    {
        // Ownership alone is not enough: a TOTP credential id handed to the passkey route stays.
        var (svc, handler) = BuildCapturing(Dispatch(TokenAndUser(
        [
            ("/users/kc-user-id/credentials", HttpStatusCode.OK, CredentialsJson("otp-1", KeycloakCredentialTypes.Totp)),
            ("/users/kc-user-id/credentials/otp-1", HttpStatusCode.NoContent, ""),
        ])));

        var act = () => svc.DeleteUserCredentialAsync("kc-user-id", "otp-1", KeycloakCredentialTypes.Passkey);

        var ex = await act.Should().ThrowAsync<KeycloakAdminException>();
        ex.Which.StatusCode.Should().Be(StatusCodes.Status404NotFound);
        handler.Requests.Should().NotContain(r => r.Method == HttpMethod.Delete);
    }

    [Fact]
    public async Task DeleteUserCredentialAsync_Succeeds_WhenCredentialBelongsToUser()
    {
        var credJson = CredentialsJson("cred-abc", "otp");

        var svc = Build(TokenAndUser(new[]
        {
            ("/users/kc-user-id/credentials", HttpStatusCode.OK, credJson),   // ownership check
            ("/users/kc-user-id/credentials/cred-abc", HttpStatusCode.NoContent, "") // delete
        }));

        var act = () => svc.DeleteUserCredentialAsync("kc-user-id", "cred-abc", KeycloakCredentialTypes.Totp);
        await act.Should().NotThrowAsync();
    }

    [Fact]
    public async Task DeleteUserCredentialAsync_Throws404_WhenCredentialNotFound()
    {
        var credJson = CredentialsJson("other-cred", "otp");

        var svc = Build(TokenAndUser(new[]
        {
            ("/users/kc-user-id/credentials", HttpStatusCode.OK, credJson)
        }));

        var act = () => svc.DeleteUserCredentialAsync("kc-user-id", "missing-cred", KeycloakCredentialTypes.Totp);
        var ex = await act.Should().ThrowAsync<KeycloakAdminException>();
        ex.Which.StatusCode.Should().Be(StatusCodes.Status404NotFound);
    }

    [Fact]
    public async Task DeleteUserCredentialAsync_FailsClosed_WhenOwnershipCheckFails()
    {
        var (svc, handler) = BuildCapturing(Dispatch(TokenAndUser(new[]
        {
            ("/users/kc-user-id/credentials", HttpStatusCode.InternalServerError, "")
        })));

        var act = () => svc.DeleteUserCredentialAsync("kc-user-id", "cred-abc", KeycloakCredentialTypes.Totp);

        await act.Should().ThrowAsync<KeycloakAdminException>();
        handler.Requests.Should().NotContain(r => r.Method == HttpMethod.Delete,
            "an unverifiable credential must not be deleted");
    }

    [Fact]
    public async Task CallerSuppliedPathSegments_AreEscaped()
    {
        var (svc, handler) = BuildCapturing(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(TokenJson())
        });

        await svc.DisableUserAsync("a/../b?x=1");
        await svc.RevokeSessionAsync("s/../../users");

        var paths = handler.Requests.Select(r => r.RequestUri!.AbsoluteUri).ToList();
        paths.Should().Contain(u => u.EndsWith("/users/a%2F..%2Fb%3Fx%3D1"));
        paths.Should().Contain(u => u.EndsWith("/sessions/s%2F..%2F..%2Fusers"));
    }

    // ── GetUserProfileAsync ────────────────────────────────────────────────

    [Fact]
    public async Task GetUserProfileAsync_MapsFields_OnSuccess()
    {
        var profileJson = JsonSerializer.Serialize(new
        {
            id = "kc-user-id",
            email = "alice@example.com",
            firstName = "Alice",
            lastName = "Smith",
            emailVerified = true
        });

        var svc = Build(TokenAndUser(new[]
        {
            ("/users/kc-user-id", HttpStatusCode.OK, profileJson)
        }));

        var profile = await svc.GetUserProfileAsync("kc-user-id");

        profile.Email.Should().Be("alice@example.com");
        profile.FirstName.Should().Be("Alice");
        profile.LastName.Should().Be("Smith");
        profile.EmailVerified.Should().BeTrue();
    }

    // ── UpdateUserProfileAsync ─────────────────────────────────────────────

    [Fact]
    public async Task UpdateUserProfileAsync_PutsTheNames_OnTheUser()
    {
        var (svc, handler) = BuildCapturing(Dispatch(TokenAndUser(
        [
            ("/users/kc-user-id", HttpStatusCode.NoContent, "")
        ])));

        await svc.UpdateUserProfileAsync("kc-user-id", "Bob", "Jones");

        var put = handler.Requests.Should().ContainSingle(r => r.Method == HttpMethod.Put).Subject;
        put.RequestUri!.AbsolutePath.Should().EndWith("/users/kc-user-id");
        handler.Bodies[handler.Requests.IndexOf(put)].Should().Contain("\"firstName\":\"Bob\"").And.Contain("\"lastName\":\"Jones\"");
    }

    // ── UpdateEmailForAccountAsync ─────────────────────────────────────────

    [Fact]
    public async Task UpdateEmailForAccountAsync_UsesSubject_WhenSubjectResolves()
    {
        var (svc, handler) = BuildCapturing(Dispatch(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users/kc-user-id", HttpStatusCode.NoContent, "")
        ]));

        await svc.UpdateEmailForAccountAsync("kc-user-id", "old@example.com", "new@example.com");

        AssertEmailPut(handler, "/users/kc-user-id");
    }

    private static void AssertEmailPut(StubHttpMessageHandler handler, string userPath)
    {
        var put = handler.Requests.Should().ContainSingle(r => r.Method == HttpMethod.Put).Subject;
        put.RequestUri!.AbsolutePath.Should().EndWith(userPath);
        handler.Bodies[handler.Requests.IndexOf(put)].Should().Contain("\"email\":\"new@example.com\"");
    }

    [Fact]
    public async Task UpdateEmailForAccountAsync_FallsBackToCurrentEmail_WhenSubjectMissing()
    {
        var (svc, handler) = BuildCapturing(Dispatch(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users/missing-sub", HttpStatusCode.NotFound, ""),
            ("/users?email=", HttpStatusCode.OK, UsersJson("fallback-id")),
            ("/users/fallback-id", HttpStatusCode.NoContent, "")
        ]));

        await svc.UpdateEmailForAccountAsync("missing-sub", "old@example.com", "new@example.com");

        AssertEmailPut(handler, "/users/fallback-id");
    }

    [Fact]
    public async Task UpdateEmailForAccountAsync_FallsBackToCurrentEmail_WhenSubjectNotStored()
    {
        var (svc, handler) = BuildCapturing(Dispatch(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users?email=", HttpStatusCode.OK, UsersJson("fallback-id")),
            ("/users/fallback-id", HttpStatusCode.NoContent, "")
        ]));

        await svc.UpdateEmailForAccountAsync(null, "old@example.com", "new@example.com");

        AssertEmailPut(handler, "/users/fallback-id");
    }

    // ── EnableMfaAsync ─────────────────────────────────────────────────────

    [Fact]
    public async Task EnableMfaAsync_AppendsConfigureTotp_PreservingExistingActions()
    {
        // Keycloak's user PUT replaces any field in the body, so the service must merge
        // CONFIGURE_TOTP into the user's current requiredActions rather than overwrite them.
        var userJson = JsonSerializer.Serialize(new
        {
            id = "kc-user-id",
            username = "user@example.com",
            email = "user@example.com",
            requiredActions = new[] { "VERIFY_EMAIL" },
        });

        var (svc, handler) = BuildCapturing(req =>
        {
            var url = req.RequestUri!.ToString();
            if (url.Contains("openid-connect/token", StringComparison.OrdinalIgnoreCase))
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(TokenJson()) };
            if (req.Method == HttpMethod.Get)
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(userJson) };
            return new HttpResponseMessage(HttpStatusCode.NoContent);
        });

        await svc.EnableMfaAsync("kc-user-id");

        var putIndex = handler.Requests.FindIndex(r => r.Method == HttpMethod.Put);
        putIndex.Should().BeGreaterThan(-1);
        handler.Bodies[putIndex].Should().Contain("VERIFY_EMAIL");
        handler.Bodies[putIndex].Should().Contain("CONFIGURE_TOTP");
    }

    // ── HasRealmRoleAsync ──────────────────────────────────────────────────

    [Fact]
    public async Task HasRealmRoleAsync_ReturnsTrue_WhenRoleInList()
    {
        var rolesJson = JsonSerializer.Serialize(new[]
        {
            new { id = "role-id", name = "site-admin" }
        });

        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/role-mappings/realm", HttpStatusCode.OK, rolesJson)
        ]);

        var result = await svc.HasRealmRoleAsync("kc-user-id", "site-admin");

        result.Should().BeTrue();
    }

    [Fact]
    public async Task HasRealmRoleAsync_ReturnsFalse_WhenRoleAbsent()
    {
        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/role-mappings/realm", HttpStatusCode.OK, EmptyArrayJson())
        ]);

        var result = await svc.HasRealmRoleAsync("kc-user-id", "site-admin");

        result.Should().BeFalse();
    }

    // ── CountRealmRoleMembersAsync ─────────────────────────────────────────

    [Fact]
    public async Task CountRealmRoleMembersAsync_ReturnsCount()
    {
        var twoUsers = JsonSerializer.Serialize(new[] { new { id = "u1" }, new { id = "u2" } });

        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/roles/site-admin/users", HttpStatusCode.OK, twoUsers)
        ]);

        var count = await svc.CountRealmRoleMembersAsync("site-admin");

        count.Should().Be(2);
    }

    // ── EnsureSuccessAsync (via any method that hits it) ──────────────────

    [Fact]
    public async Task EnsureSuccessAsync_Throws_WhenResponseIsNonSuccess()
    {
        var svc = Build(TokenAndUser(new[]
        {
            ("/users/kc-user-id/logout", HttpStatusCode.ServiceUnavailable, "upstream down")
        }));

        var act = () => svc.LogoutAllSessionsAsync("kc-user-id");
        var ex = await act.Should().ThrowAsync<KeycloakAdminException>();
        // Default status should be 502
        ex.Which.StatusCode.Should().Be(StatusCodes.Status502BadGateway);
    }

    // ── User not found (ResolveUserAsync) ─────────────────────────────────

    [Fact]
    public async Task ResolveUserAsync_Throws404_WhenUserNotFoundInKeycloak()
    {
        var svc = Build(
        [
            ("openid-connect/token", HttpStatusCode.OK, TokenJson()),
            ("/users/missing-user", HttpStatusCode.NotFound, "")
        ]);

        var act = () => svc.GetUserSessionsAsync("missing-user");
        var ex = await act.Should().ThrowAsync<KeycloakAdminException>();
        ex.Which.StatusCode.Should().Be(StatusCodes.Status404NotFound);
    }

    // ── Token caching (second call uses cached token) ─────────────────────

    [Fact]
    public async Task GetAdminToken_IsCached_BetweenCalls()
    {
        var tokenFetched = false; // tracks lifetime of the single token fetch
        var handler = new StubHttpMessageHandler(_ =>
        {
            if (!tokenFetched)
            {
                tokenFetched = true;
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(TokenJson("cached-token", 600))
                };
            }
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(EmptyArrayJson())
            };
        });

        var client = new HttpClient(handler) { BaseAddress = new Uri("http://keycloak:8080") };
        var cache = new KeycloakAdminTokenCache();
        KeycloakAdminService NewService() => new(client, DefaultConfiguration,
            NullLogger<KeycloakAdminService>.Instance, DefaultOptions, TimeProvider.System, cache);

        // Two instances, as two requests get from the transient typed client — token fetched once.
        await NewService().UserExistsAsync("a@a.com");
        var requestsAfterFirstCall = handler.Requests.Count; // token + users-search

        // If the token is cached the only HTTP request sent for this call
        // is the actual user-search request (not another token request).
        await NewService().UserExistsAsync("b@b.com");

        (handler.Requests.Count - requestsAfterFirstCall).Should().Be(1);
    }

    // ── Private dispatch responder ─────────────────────────────────────────

    // Sort by descending fragment length so the most-specific fragment wins when
    // one fragment is a prefix of another (e.g. /users/id vs /users/id/credentials).
    private static Func<HttpRequestMessage, HttpResponseMessage> Dispatch(
        IEnumerable<(string urlFragment, HttpStatusCode status, string body)> routes)
    {
        var ordered = routes.OrderByDescending(r => r.urlFragment.Length).ToList();
        return request =>
        {
            var url = request.RequestUri?.ToString() ?? string.Empty;

            foreach (var (fragment, status, body) in ordered)
            {
                if (string.IsNullOrEmpty(fragment) || url.Contains(fragment, StringComparison.OrdinalIgnoreCase))
                    return new HttpResponseMessage(status) { Content = new StringContent(body) };
            }

            return new HttpResponseMessage(HttpStatusCode.NotFound)
            {
                Content = new StringContent($"No route matched: {url}")
            };
        };
    }
}
