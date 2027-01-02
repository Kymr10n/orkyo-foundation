# Single sign-on onboarding — specification and implementation plan

Status: **accepted, trial complete**. Written 2027-01-02. No product code exists yet. Section 12 has
the trial results.

This document adds single sign-on (SSO) for a workspace. A workspace admin connects the
identity provider (IdP) of the organization in **Administration → Single sign-on**. The members
then sign in with their company account. The admin needs no help from Orkyo support.

Four product decisions apply:

1. Keycloak stays the only identity system. It brokers the customer IdP over OpenID Connect (OIDC).
   Orkyo does not validate IdP tokens itself.
2. A connection works only for an email domain that the organization proved by DNS.
3. SSO is an addition in v1. Password, passkey, and Google sign-in stay available.
4. The feature core is in foundation. The products set only options and entitlements.

## 1. Evaluation

| Exists today | Where | Use for SSO |
|---|---|---|
| OIDC broker, used for Google | Keycloak realm | The same mechanism, one IdP for each connection. |
| `kc_action` allow-list and `kc_action_status` | `BffAuthEndpoints` | The connection test (section 5). |
| Keycloak Admin API client | `KeycloakAdminService` | Gets the IdP operations. |
| Write-only secret form with a test button | `AiCredentialEndpoints`, `AiAssistantSettings` | The pattern for the API and the tab. |
| Invitations, seat quota, audit trail | `InvitationService`, `IQuotaEnforcer`, `TenantAuditActions` | The role and the seat of a new member. |
| Plan gating | `IFeatureGate`, `FeatureKeys.Enforced` | One new key, `sso_enabled`. |

Two SaaS tables from an early design have no reader and no writer: `tenant_domain_policies` and
`oauth_provider_configs`. They have no column for a DNS token or an issuer. This plan does not use
them. A later `contract` migration removes them.

## 2. Scope

In scope for v1:

- One connection for each workspace, with one email domain.
- Microsoft Entra ID and Okta.
- Domain proof, connection setup, test, activation, secret replacement, and removal.
- Automatic membership at the first SSO sign-in.

Out of scope for v1:

| Item | Reason |
|---|---|
| Mandatory SSO for a domain | Section 9 gives the next step. It needs a recovery path first. |
| SAML | Entra ID and Okta both support OIDC. |
| Google Workspace | Google sign-in exists. A consumer Google account can also carry a company address. |
| SCIM and group-to-role mapping | Roles stay in **Administration → Users**. |
| More than one domain | The change is additive when a customer needs it. |

## 3. Security model

All workspaces share one Keycloak realm. An admin of one workspace controls an IdP that can claim
any email address. Without a control, that admin can claim the address of a person in another
workspace and take over the account. Five controls apply, and all five are necessary.

| Control | Effect |
|---|---|
| **DNS proof.** A TXT record proves the domain before Orkyo creates the IdP. | An admin cannot connect a domain of another organization. |
| **Claim filter.** Each IdP gets `filteredByClaim=true`, `claimFilterName=email`, and the value `(?i)[^@]+@acme\.com`. | Keycloak refuses a different or missing address on **every** sign-in, before it creates or links an account. |
| **No user info call.** Each IdP gets `disableUserInfo=true`. | The filter reads the ID token, but a user info response replaces the email. Without this setting the two can differ. |
| **No profile review.** A flow `orkyo-sso-first-login` copies the default first-login flow and disables `idp-review-profile`. | The review form lets a user type a different email after the filter. |
| **Issuer allow-list.** SaaS accepts only `login.microsoftonline.com` and the Okta domains. | Keycloak calls the IdP from our server. A free URL lets an admin reach internal services. |

The trial in section 12 proved the filter, the user info setting, and the review form on Keycloak
26.8.2.

More rules:

- The issuer for Entra ID contains the directory ID. Orkyo refuses `common`, `organizations`, and
  `consumers`, because they accept any Microsoft account.
- Orkyo escapes the domain before it builds the filter expression.
- Signature validation is on (`validateSignature`, with the key URL of the IdP).
- `trustEmail` is on, because the DNS proof and the filter cover the address.
- The IdP is hidden on the login page (`hideOnLogin`). The page does not show customer names.
- When an account with the same email exists, the default confirmation step stays. The user proves
  the mailbox or the password once. The infra script records this decision for Google.
- Keycloak holds the client secret. Orkyo does not store it, log it, or return it.
- A change of domain or issuer needs a new connection. The new connection gets a new alias, so old
  account links do not apply to it.
- The IdP owns the second factor. Orkyo TOTP does not run after an SSO sign-in, as with Google.

The backend service account needs the realm role `manage-identity-providers`. This role covers
every IdP in the realm, also Google. The code accepts only aliases with the prefix `sso-`.

## 4. Data model

One control-plane table in foundation, `sso_connections`, with migration class `expand`:

| Column | Notes |
|---|---|
| `id` | Primary key. The Keycloak alias is `sso-{id}`. |
| `tenant_id` | Unique, foreign key with `ON DELETE CASCADE`. |
| `domain` | Lower case. Unique among rows with `domain_verified_at`. |
| `verification_token` | Value of the TXT record. Not a secret. |
| `domain_verified_at` | Empty until the DNS proof succeeds. |
| `provider`, `issuer`, `client_id` | Empty until the admin connects the IdP. |
| `activated_at` | Empty until the test succeeds and the admin activates SSO. |
| `created_at`, `updated_at` | Standard. |

No status column exists. The API derives the step from the columns that have a value.

## 5. Onboarding flow

The tab shows three steps on one page. A step opens when the step before it is complete. The admin
can leave and continue later, because the server holds the state.

1. **Verify your domain.** The admin types the domain. The page shows a TXT record for
   `_orkyo-challenge.acme.com` with a copy button. **Check record** does the DNS lookup.
2. **Connect your identity provider.** The admin selects Microsoft Entra ID or Okta. The page shows
   the redirect URI with a copy button. The admin types the directory ID or Okta domain, the client
   ID, and the client secret.
3. **Test and activate.** **Test sign-in** opens the IdP and returns to this tab. **Activate**
   becomes available after a successful test.

The test uses the Keycloak action `idp_link`, through the same route as passkey enrolment. It runs
the real path: issuer, secret, redirect URI, and claim filter. The admin stays signed in, and the
account of the admin gets its SSO link. Activation asks Keycloak whether the caller has a link to the
alias. No separate test state is necessary.

Keycloak shows one confirmation page before the test: "Do you want to link your account with …?".
When the test fails, Keycloak shows its own error page and does not return to the tab. Two changes
help the admin:

- The login theme gets a clear text for a refused address, and the error page keeps its link back to
  Orkyo. Keycloak shows that link only when the client has a base URL.
- The tab lists the usual causes next to **Test sign-in**: a wrong secret, a wrong redirect URI, and a
  missing `email` claim.

An active connection shows the domain, the provider, and a sign-in link for the company portal. It
offers **Replace secret** and **Remove**. Entra ID secrets expire, so **Replace secret** does not
disturb the connection.

## 6. API

Group `/api/sso`, with `RequireAdminArea()`. Writes check `sso_enabled`, except removal. Each write
records an audit event.

| Route | Purpose |
|---|---|
| `GET /api/sso` | The connection, its step, the TXT record, and the redirect URI. Never the secret. |
| `PUT /api/sso/domain` | Starts a connection for a domain. Refused after the domain is verified. |
| `POST /api/sso/domain/verify` | Does the DNS lookup. 409 when another workspace holds the domain. |
| `PUT /api/sso/provider` | Creates the IdP in Keycloak, or replaces its secret. |
| `POST /api/sso/activate` | Activates SSO when the caller has a linked identity. |
| `DELETE /api/sso` | Removes the IdP, then the row. |

`KeycloakAdminService` gets two methods: save an IdP and delete an IdP. The link check reuses the
federated-identity read of `GetUserFederationStatusAsync`.

.NET has no TXT lookup. The `DnsClient` package is the one new dependency.

## 7. Sign-in

**Entry.** `GET /api/auth/bff/login` gets a parameter `sso`, with an email address or a domain. When
the domain has an active connection, the BFF sends `kc_idp_hint=sso-{id}` to Keycloak. When it has
none, the normal login page opens. The browser never supplies an alias for sign-in.

Two places use this parameter:

- The sign-in link on the tab, for a portal tile or a bookmark.
- A public page `/sso` with one email field. The Keycloak login page gets a link **Sign in with
  SSO** to it.

**Membership.** A Keycloak mapper adds the session note `identity_provider` to the access token. When
the value is the alias of an active connection, `LinkIdentityAsync` accepts a person without an
invitation. That person becomes a member of the workspace of the connection:

- A pending invitation for the address gives the role, and Orkyo marks it as accepted.
- Without an invitation the role is **Viewer**.
- An existing member keeps the current role.
- When no seat is free, sign-in stops with a clear message. Orkyo creates no account.

The membership insert exists twice in `InvitationService`. This work extracts one method and uses it
in all three places. The seat check reads the workspace from the request context. BFF routes have
none, so the callback must set it.

**Linked accounts.** `security-info` reports a linked account as federated and hides the password
form. For an `sso-` alias the API returns no provider name, and the card shows "your organization".

## 8. Implementation plan

Order matters. The realm must be ready before the code that uses it ships.

| # | Repo | Content |
|---|---|---|
| 0 | none | **Done.** Trial on a local Keycloak (section 12). |
| 1 | orkyo-infra | **Done.** `configure-keycloak-deploy.sh` sets the service role, both scope mappings, the flow, the claim mapper, and the `idp_link` action. The deploy gate checks them. ADR 0010. |
| 2 | orkyo-community | **Done.** `keycloak-converge.py` sets the same state. It also attaches the `kc-admin-api` scope, which Keycloak 26.8.2 needs for each Admin API call. |
| 3 | orkyo-foundation | Migration, service, endpoints, validators, audit actions, and the **Single sign-on** tab. |
| 4 | orkyo-foundation | The `sso` parameter, membership at sign-in, the `/sso` page, and the login page link. |
| 5 | orkyo-saas | Pin bump and issuer allow-list. `sso_enabled` in the plan matrix (Free no, Professional and Enterprise yes), with its quota migration. IdP removal in the workspace purge. |
| 6 | orkyo-community | Pin bump and options: no DNS proof and no issuer allow-list, because one organization owns the whole installation. |
| 7 | orkyo-documentation | An administration page, one setup guide for each provider, and the release note. |

Pull requests 3 and 4 ship in one release. An admin never sees an **Activate** button without a
working sign-in.

The configure script checks the result after it writes, as it does for the token contract. A missing
scope mapping gives no error at deploy time, only a failed test for the admin.

The two scripts run on each deploy and each start, also for a new realm. The realm JSON files
therefore do not repeat this state. The local development realms do not run a script. PRs 5 and 6 add
the state there.

**Tests.** The refusals come first:

- A domain that another workspace holds, a missing TXT record, and a domain with expression
  characters.
- An issuer outside the allow-list, and the three shared Entra ID issuers.
- An IdP payload without the filter, `disableUserInfo`, `hideOnLogin`, or the first-login flow.
- Activation by a caller without a link.
- Sign-in with an inactive connection, a suspended workspace, or no free seat.
- An editor and a viewer on each route.

One end-to-end test uses a second Keycloak realm as the customer IdP. It proves that an address from
a different domain gets no account.

## 9. Limits and next steps

- **Offboarding.** An IdP block stops the next sign-in, but an open session continues. The limit is 7
  days without activity and 14 days in total. An admin can remove the member for an immediate effect.
- **Removed members.** A person that Orkyo removes joins again at the next SSO sign-in, if the IdP
  still permits it. The documentation states that the IdP assignment is the control.
- **Plan change.** When a plan loses `sso_enabled`, an active connection continues. Nobody loses
  access because of a billing change.

Next steps, in order of value:

1. **Require SSO** for the domain. The BFF refuses a session without the alias. One admin keeps a
   password for recovery.
2. Shorter sessions for SSO members.
3. More than one domain, then group mapping or SCIM on customer request.

- **Open password session.** When a person already has a Keycloak session, the SSO link reuses it and
  does not go to the IdP. The token then has no alias, so automatic membership does not run.
- **Removal of SSO.** Members without a password get one through **Forgot password**.

## 10. Alternatives

- **Keycloak Organizations.** It gives domains, linked IdPs, and email-first login. It also copies the
  workspace and membership model into Keycloak and replaces the login form. Rejected for v1.
- **One realm for each workspace.** It gives the strongest isolation. Each realm then needs its own
  clients, theme, flows, and deploy step, and a person in two workspaces needs two accounts. Rejected.
- **Email check in the BFF only.** Keycloak then still creates the false account. Its owner can add a
  password and later sign in without the IdP. Rejected.

## 11. Decisions

Decided on 2027-01-02:

| Decision | Result |
|---|---|
| Which plan includes SSO? | Professional and Enterprise. Free does not include it. |
| Do people without an invitation join automatically? | Yes, as Viewer. The IdP assignment controls access. |
| Which identity providers come first? | Microsoft Entra ID and Okta. |

## 12. Trial results

The trial ran on 2027-01-02 with Keycloak 26.8.2, the production realm export, and the Orkyo theme. A
small test IdP sent normal and hostile claims.

| Check | Result |
|---|---|
| New person with the correct domain, also in upper case | Signed in. The token has a verified email and `identity_provider`. |
| Address of a different domain, and five disguised forms | Refused. No account exists afterwards. |
| No `email` claim, or a wrong signature | Refused. |
| Known person whose IdP address moves to a different domain | Refused. The filter runs on each sign-in. |
| No first or last name | Signed in, without the review form. |
| Existing password account with the same address | Linked only after the click in the email. |
| `idp_link` test | Status `success`. The session stays, and the link exists. |
| `idp_link` with a restricted client scope | Status `error` without `manage-account-links`, `success` with it. |
| IdP access of the service account | 403 without the role or its scope mapping. |
| Removal of the IdP | The account links are gone. Password recovery by email works. |

Two controls ran without their protection, and both attacks succeeded:

- **User info call on.** The IdP of `evil.com` got a verified account for `victim1@acme.com`.
- **Default first-login flow.** A person from `evil.com` typed `victim2@acme.com` in the review form.
  Keycloak created that account, with an unverified email.

Both cases belong in the automated tests.
