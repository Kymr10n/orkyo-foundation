import { UserRound } from "lucide-react";
import { Button } from "@foundation/src/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@foundation/src/components/ui/card";
import { ErrorAlert } from "@foundation/src/components/ui/ErrorAlert";
import { LoadingSpinner } from "@foundation/src/components/ui/LoadingSpinner";
import { StatusBadge } from "@foundation/src/components/ui/status-badge";
import { ResourceAvatar } from "@foundation/src/components/resources/ResourceAvatar";
import { ResourceStatusSheet } from "@foundation/src/components/resources/ResourceStatusSheet";
import { resourceTypeIcon } from "@foundation/src/components/resources/resource-type-icon";
import { useMyResource } from "@foundation/src/hooks/useMyResource";
import { useResourceTypes } from "@foundation/src/hooks/useResourceTypes";
import { useUiActionsStore } from "@foundation/src/store/ui-actions-store";

/**
 * The resource in the current workspace that is linked to the signed-in account — the person a
 * type with "Members are listed here" created or adopted for them. Open shows the resource status
 * sheet, the read-only view every role has. Render only inside a workspace: the request carries
 * the tenant header and the account page is also reachable without a membership.
 *
 * Mounts its own ResourceStatusSheet: the account page is not under AppLayout, where the sheet
 * otherwise lives, and the two are never on screen together.
 */
export function MyResourceCard() {
  const { data: resource, isLoading, isError } = useMyResource();
  const { data: types } = useResourceTypes();
  const openResourceStatus = useUiActionsStore((s) => s.openResourceStatus);
  const type = resource ? types?.find((t) => t.key === resource.resourceTypeKey) : undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UserRound className="h-5 w-5" />
          Your person
        </CardTitle>
        <CardDescription>The resource in this workspace that is linked to your account.</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading && <LoadingSpinner inline size="xs" muted />}
        {isError && <ErrorAlert message="Could not load your person. Please try again." />}
        {resource === null && (
          <p className="text-sm text-muted-foreground">You are not listed as a person in this workspace.</p>
        )}
        {resource && (
          <div className="flex items-center gap-3">
            {type?.photosEnabled && (
              <ResourceAvatar
                resourceId={resource.id}
                photoChecksum={resource.photoChecksum}
                icon={resourceTypeIcon(type.icon)}
                size="md"
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate font-medium">{resource.name}</span>
                {!resource.isActive && <StatusBadge status="inactive" label="Inactive" />}
              </div>
              {type && <p className="text-sm text-muted-foreground">{type.displayName}</p>}
            </div>
            <Button variant="outline" size="sm" onClick={() => openResourceStatus(resource.id)}>
              Open
            </Button>
          </div>
        )}
      </CardContent>
      <ResourceStatusSheet />
    </Card>
  );
}
