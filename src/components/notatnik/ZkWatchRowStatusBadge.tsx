import { Badge } from "@/components/ui/Badge";
import {
  IconBell,
  IconCircleCheck,
  IconClock,
  IconPackageCheck,
  IconPlusCircle,
  IconSparkles,
  IconTruck,
} from "@/components/icons/StrokeIcons";
import { cn } from "@/lib/cn";
import type { ZkWatchRowStatus } from "@/lib/sales/zk-watch-row-status";

const ICON = {
  check: IconCircleCheck,
  shelf: IconPackageCheck,
  plus: IconPlusCircle,
  bell: IconBell,
  spark: IconSparkles,
  truck: IconTruck,
  clock: IconClock,
} as const;

/** Jeden stan wiersza ZK: ikona + najwyżej trzy słowa, kolor tylko gdy stan coś znaczy (DESIGN.md → Stany). */
export function ZkWatchRowStatusBadge({ status, className }: { status: ZkWatchRowStatus; className?: string }) {
  const Icon = ICON[status.icon];
  return (
    <Badge variant={status.tone} className={cn("gap-1 whitespace-nowrap py-1", className)}>
      <Icon size={13} strokeWidth={2.25} className="shrink-0" aria-hidden />
      <span title={status.title}>{status.label}</span>
    </Badge>
  );
}
