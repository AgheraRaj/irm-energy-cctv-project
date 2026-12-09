import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../lib/utils';

const badgeVariants = cva(
  'inline-flex items-center px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider font-sans rounded-[2px] border',
  {
    variants: {
      status: {
        online: 'bg-online/10 text-online border-online/30',
        offline: 'bg-critical/10 text-critical border-critical/30',
        warning: 'bg-warning/10 text-warning border-warning/30',
        'no-signal': 'bg-dim/10 text-muted-foreground border-dim/30',
        unknown: 'bg-line-focus/10 text-muted-foreground border-line-focus/30',
      },
    },
    defaultVariants: {
      status: 'unknown',
    },
  }
);

export interface StatusBadgeProps extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {
  status: 'online' | 'offline' | 'warning' | 'no-signal' | 'unknown';
}

export const StatusBadge = ({ className, status, ...props }: StatusBadgeProps) => {
  const normalizedStatus = (status || 'unknown').toLowerCase() as any;

  return (
    <div className={cn(badgeVariants({ status: normalizedStatus }), className)} {...props}>
      <span className={cn(
        "w-1.5 h-1.5 mr-1.5 rounded-sm",
        normalizedStatus === 'online' ? "bg-online" : 
        normalizedStatus === 'offline' ? "bg-critical" : 
        normalizedStatus === 'warning' ? "bg-warning" : "bg-line-focus"
      )} />
      {normalizedStatus.replace('-', ' ')}
    </div>
  );
};
