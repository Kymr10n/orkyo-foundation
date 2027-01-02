import { useState } from "react";
import { Button } from "@foundation/src/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@foundation/src/components/ui/card";
import { Checkbox } from "@foundation/src/components/ui/checkbox";
import { ErrorAlert } from "@foundation/src/components/ui/ErrorAlert";
import { LoadingSpinner } from "@foundation/src/components/ui/LoadingSpinner";
import { resourceTypeIcon } from "@foundation/src/components/resources/resource-type-icon";
import { useResourceTypeCatalog } from "@foundation/src/hooks/useResourceTypeCatalog";
import { useCompleteWorkspaceSetup } from "@foundation/src/hooks/useWorkspaceSetup";
import { usePageTitle } from "@foundation/src/hooks/usePageTitle";
import { errorMessage } from "@foundation/src/hooks/mutation-utils";
import type { CatalogCategory } from "@foundation/src/lib/api/resource-type-catalog-api";

const GROUPS: { category: CatalogCategory; title: string }[] = [
  { category: "Stationary", title: "Stationary equipment" },
  { category: "Mobile", title: "Mobile assets" },
];

/** First login: start empty, or switch on any of the catalog's manufacturing types. */
export function WorkspaceSetupPage() {
  usePageTitle("Set up your organization");
  const { data: entries = [], isLoading, error: loadError } = useResourceTypeCatalog();
  const complete = useCompleteWorkspaceSetup();
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());

  const allSelected = entries.length > 0 && selected.size === entries.length;
  const error = complete.error ?? loadError;

  const toggle = (key: string) => {
    const next = new Set(selected);
    if (!next.delete(key)) next.add(key);
    setSelected(next);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-3xl">
        <CardHeader>
          <CardTitle>Set up your organization</CardTitle>
          <CardDescription>
            Choose the manufacturing resource types you work with, or start empty. You can change
            this later under Configuration → Type catalog.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          {isLoading && <LoadingSpinner inline size="xs" muted message="Loading the catalog…" />}
          <ErrorAlert message={error ? errorMessage(error) : null} />

          {entries.length > 0 && (
            <label className="flex cursor-pointer items-center gap-3 border-b pb-4 text-sm font-medium">
              <Checkbox
                checked={allSelected ? true : selected.size > 0 ? "indeterminate" : false}
                onCheckedChange={() =>
                  setSelected(allSelected ? new Set() : new Set(entries.map((e) => e.key)))
                }
                disabled={complete.isPending}
              />
              Select all
            </label>
          )}

          {entries.length > 0 &&
            GROUPS.map(({ category, title }) => (
              <fieldset key={category} className="space-y-3">
                <legend className="text-sm font-medium">{title}</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {entries
                    .filter((e) => e.category === category)
                    .map((entry) => {
                      const Icon = resourceTypeIcon(entry.icon);
                      const descriptionId = `setup-${entry.key}-description`;
                      return (
                        <label
                          key={entry.key}
                          className="flex cursor-pointer items-start gap-3 rounded-md border p-3"
                        >
                          <Checkbox
                            className="mt-0.5"
                            checked={selected.has(entry.key)}
                            onCheckedChange={() => toggle(entry.key)}
                            disabled={complete.isPending}
                            aria-label={entry.displayNamePlural}
                            aria-describedby={descriptionId}
                          />
                          <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 space-y-0.5">
                            <span className="block text-sm font-medium">{entry.displayNamePlural}</span>
                            <span id={descriptionId} className="block text-xs text-muted-foreground">
                              {entry.description}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                </div>
              </fieldset>
            ))}
        </CardContent>

        <CardFooter className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <Button
            variant="outline"
            onClick={() => complete.mutate([])}
            disabled={complete.isPending}
          >
            Start empty
          </Button>
          <Button
            onClick={() => complete.mutate([...selected])}
            loading={complete.isPending}
            disabled={complete.isPending || selected.size === 0}
          >
            {selected.size === 0 ? "Activate selected types" : `Activate ${selected.size} selected`}
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
