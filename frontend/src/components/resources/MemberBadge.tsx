import { Badge } from '@foundation/src/components/ui/badge';

/** Marks a resource that is linked to a workspace account (resources.linked_user_id). */
export function MemberBadge({ className }: { className?: string }) {
  return (
    <Badge variant="outline" title="Linked to a workspace account" className={className}>
      Member
    </Badge>
  );
}
