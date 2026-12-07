import type { LucideIcon } from 'lucide-react';
import { cn } from '@foundation/src/lib/utils';
import { useResourcePhotoDataUrl } from '@foundation/src/hooks/useResourcePhoto';

type AvatarSize = 'sm' | 'md' | 'lg';

const BOX: Record<AvatarSize, string> = {
  sm: 'h-7 w-7 rounded-md',
  md: 'h-8 w-8 rounded-md',
  lg: 'h-24 w-24 rounded-lg',
};

const ICON: Record<AvatarSize, string> = {
  sm: 'h-3.5 w-3.5',
  md: 'h-4 w-4',
  lg: 'h-10 w-10',
};

interface ResourceAvatarProps {
  resourceId: string;
  /** Null or undefined: no photo, the type icon shows. */
  photoChecksum?: string | null;
  /** The resource type's icon — the fallback, and what shows while the photo loads. */
  icon: LucideIcon;
  size?: AvatarSize;
  className?: string;
}

/**
 * One resource's picture: its photo when it has one, its type's icon otherwise. Decorative —
 * the name is always written next to it — so the image carries no alt text of its own.
 */
export function ResourceAvatar({ resourceId, photoChecksum, icon: Icon, size = 'md', className }: ResourceAvatarProps) {
  const { data: src } = useResourcePhotoDataUrl(resourceId, photoChecksum);
  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden border bg-background',
        BOX[size],
        className,
      )}
    >
      {src ? (
        <img src={src} alt="" className="h-full w-full object-cover" />
      ) : (
        <Icon className={cn(ICON[size], 'text-muted-foreground')} aria-hidden="true" />
      )}
    </div>
  );
}
