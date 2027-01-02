import { useMutation, useQuery } from "@tanstack/react-query";
import {
  completeWorkspaceSetup,
  getWorkspaceSetup,
} from "@foundation/src/lib/api/workspace-setup-api";
import { qk } from "@foundation/src/lib/api/query-keys";
import { CATALOG_INVALIDATES } from "@foundation/src/hooks/useResourceTypeCatalog";

/** Whether the setup step is open. The endpoint is administrator-only, so gate with `enabled`. */
export const useWorkspaceSetup = (enabled: boolean) =>
  useQuery({
    queryKey: qk.workspaceSetup.status(),
    queryFn: getWorkspaceSetup,
    enabled,
    // The step closes once and never reopens by itself.
    staleTime: Infinity,
  });

/** The page stays open on failure and shows the error inline. */
export const useCompleteWorkspaceSetup = () =>
  useMutation({
    mutationFn: (resourceTypeKeys: string[]) => completeWorkspaceSetup(resourceTypeKeys),
    meta: {
      suppressErrorToast: true,
      invalidates: [qk.workspaceSetup.status(), ...CATALOG_INVALIDATES],
    },
  });
