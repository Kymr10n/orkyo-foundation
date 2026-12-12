import { apiGet, apiPost, apiDelete, apiPatch } from "../core/api-client";
import { API_PATHS } from "../core/api-paths";

export interface UserWithRole {
  id: string;
  email: string;
  displayName: string;
  role: "admin" | "editor" | "viewer" | "inactive";
  status: "pending" | "active" | "suspended";
  createdAt: string;
  lastLoginAt?: string;
  /** Read-only: the resource of the type that lists the members, when this member has one. */
  linkedResourceId?: string | null;
  linkedResourceTypeKey?: string | null;
}

export interface Invitation {
  id: string;
  email: string;
  role: "admin" | "editor" | "viewer";
  invitedBy: string;
  tokenHash: string;
  expiresAt: string;
  acceptedAt?: string;
  createdAt: string;
}

export interface CreateInvitationRequest {
  email: string;
  role: "admin" | "editor" | "viewer";
}

export interface UpdateUserRoleRequest {
  role: "admin" | "editor" | "viewer" | "inactive";
}

export async function getUsers(): Promise<UserWithRole[]> {
  const data = await apiGet<{ users: UserWithRole[] }>(API_PATHS.USERS);
  return data.users || [];
}

export async function getInvitations(): Promise<Invitation[]> {
  const data = await apiGet<{ invitations: Invitation[] }>(API_PATHS.USER_INVITATIONS);
  return data.invitations || [];
}

/**
 * What `POST /api/users/invite` answers: an invitation for an address with no account, or the
 * new membership when the address already has an account (added directly, no email). A current
 * member is refused with 409.
 */
export type InviteUserResponse =
  | {
      invitation: { id: string; email: string; role: Invitation["role"]; expiresAt: string };
      message: string;
    }
  | {
      member: { userId: string; email: string; role: Invitation["role"] };
      message: string;
    };

export async function createInvitation(
  data: CreateInvitationRequest
): Promise<InviteUserResponse> {
  return apiPost<InviteUserResponse>(API_PATHS.USER_INVITE, data);
}

export async function resendInvitation(invitationId: string): Promise<void> {
  await apiPost<void>(API_PATHS.userInvitationResend(invitationId), undefined);
}

export async function cancelInvitation(invitationId: string): Promise<void> {
  return apiDelete(API_PATHS.userInvitation(invitationId));
}

export async function updateUserRole(
  userId: string,
  data: UpdateUserRoleRequest
): Promise<UserWithRole> {
  return apiPatch<UserWithRole>(API_PATHS.userRole(userId), data);
}

/**
 * Delete a user (soft delete - sets role to inactive)
 */
export async function deleteUser(userId: string): Promise<void> {
  return apiDelete(API_PATHS.user(userId));
}

/** What the invitation landing page shows before the account exists. */
export interface InvitationDetails {
  email: string;
  expiresAt: string;
  tenantName: string;
}

export interface AcceptInvitationRequest {
  token: string;
  displayName?: string;
  password: string;
}

/**
 * Validate an invitation token (public — the invitee has no session yet)
 */
export async function validateInvitation(token: string): Promise<InvitationDetails> {
  return apiGet<InvitationDetails>(API_PATHS.INVITATION_VALIDATE, { params: { token } });
}

/**
 * Accept an invitation and create the account (public)
 */
export async function acceptInvitation(data: AcceptInvitationRequest): Promise<void> {
  await apiPost<void>(API_PATHS.INVITATION_ACCEPT, data);
}
