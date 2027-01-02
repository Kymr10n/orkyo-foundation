/** API client for the first-login setup step. Administrators only. */

import { API_PATHS } from '../core/api-paths';
import { apiGet, apiPost } from '../core/api-client';

export interface WorkspaceSetupStatus {
  /** True until an administrator has chosen, or the workspace got its types another way. */
  required: boolean;
}

export function getWorkspaceSetup(): Promise<WorkspaceSetupStatus> {
  return apiGet<WorkspaceSetupStatus>(API_PATHS.WORKSPACE_SETUP);
}

/** Activates the chosen catalog types and closes the step; no keys keeps the workspace empty. */
export function completeWorkspaceSetup(resourceTypeKeys: string[]): Promise<WorkspaceSetupStatus> {
  return apiPost<WorkspaceSetupStatus>(API_PATHS.WORKSPACE_SETUP, { resourceTypeKeys });
}
