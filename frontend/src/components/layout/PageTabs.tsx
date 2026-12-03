import type { ReactNode } from "react";
import { Tabs, TabsList, TabsTrigger } from "@foundation/src/components/ui/tabs";
import { cn } from "@foundation/src/lib/utils";

export interface PageTab {
  value: string;
  label: string;
}

interface PageTabsProps {
  tabs: PageTab[];
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  className?: string;
}

export function PageTabs({ tabs, value, onChange, children, className }: PageTabsProps) {
  // min-h-0: without it the tab panel grows with its content, and a tab that wants a bounded,
  // self-scrolling surface (the floorplan) never gets one. Ordinary tabs still overflow the page
  // as before, because nothing here clips.
  return (
    <Tabs value={value} onValueChange={onChange} className={cn("flex-1 min-h-0 flex flex-col", className)}>
      <TabsList className="mb-2 md:mb-4">
        {tabs.map((t) => (
          <TabsTrigger key={t.value} value={t.value}>
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <div className="flex-1 min-h-0">{children}</div>
    </Tabs>
  );
}
