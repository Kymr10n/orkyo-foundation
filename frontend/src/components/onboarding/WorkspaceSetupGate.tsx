import type { ReactNode } from "react";
import { useAuth } from "@foundation/src/contexts/AuthContext";
import { useWorkspaceSetup } from "@foundation/src/hooks/useWorkspaceSetup";
import { WorkspaceSetupPage } from "@foundation/src/pages/WorkspaceSetupPage";

/**
 * Shows the setup step in place of the app until the workspace's administrator has chosen.
 * Members without that role go straight in, and so does Orkyo staff on break-glass access: the
 * choice belongs to the customer. An unknown or failed status never blocks the app.
 */
export function WorkspaceSetupGate({ children }: { children: ReactNode }) {
  const { membership } = useAuth();
  const canSetUp = membership?.isTenantAdmin === true && !membership.isBreakGlass;
  const { data } = useWorkspaceSetup(canSetUp);

  return canSetUp && data?.required ? <WorkspaceSetupPage /> : <>{children}</>;
}
