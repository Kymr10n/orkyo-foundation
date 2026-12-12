import { useQuery } from "@tanstack/react-query";
import { getMyResource } from "@foundation/src/lib/api/resources-api";
import { qk } from "@foundation/src/lib/api/query-keys";

/** The resource linked to the signed-in account in the current workspace: `null` when there is none. */
export const useMyResource = (enabled = true) =>
  useQuery({
    queryKey: qk.resources.mine(),
    queryFn: getMyResource,
    enabled,
  });
