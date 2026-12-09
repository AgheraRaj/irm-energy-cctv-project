import { HardDrive, AlertTriangle, ShieldCheck, Lock } from 'lucide-react';
import { useNvrCapacityStore } from '../store/useNvrCapacityStore';
import { cn } from '../lib/utils';
import type { NvrCapacity } from '../store/useNvrCapacityStore';

type CapacityState = 'normal' | 'warning' | 'near-critical' | 'exhausted' | 'exhausted-unlicensed';

function getCapacityState(data: NvrCapacity): { state: CapacityState; label: string } {
  if (data.limitReached || data.remaining <= 0) {
    if (data.baseLimitReached) return { state: 'exhausted-unlicensed', label: 'NVR limit reached' };
    return { state: 'exhausted', label: 'NVR limit reached' };
  }
  if (data.remaining <= 3) return { state: 'near-critical', label: 'NVR slots critically low' };
  if (data.remaining < 10) return { state: 'warning', label: 'NVR slots nearly full' };
  return { state: 'normal', label: 'NVR capacity' };
}

const badgeStateCls: Record<CapacityState, string> = {
  normal: 'border-line bg-surface-alt',
  warning: 'border-caution/60 bg-caution/10 text-caution',
  'near-critical': 'border-alert/60 bg-alert/10 text-alert',
  exhausted: 'border-critical/60 bg-critical/10 text-critical',
  'exhausted-unlicensed': 'border-critical/60 bg-critical/10 text-critical',
};

const remainingCls: Record<CapacityState, string> = {
  normal: 'text-online',
  warning: 'text-caution',
  'near-critical': 'text-alert',
  exhausted: 'text-critical',
  'exhausted-unlicensed': 'text-critical',
};

function getBannerHint(state: Exclude<CapacityState, 'normal'>, licenseCount: number): string {
  switch (state) {
    case 'warning':
      return 'Your maximum NVR connection capacity is almost full — contact your provider for further extension';
    case 'near-critical':
      return 'Urgent — only a couple of NVR slots remain. Contact your provider now to extend your capacity';
    case 'exhausted':
      return `You have reached your current limit of ${200 + licenseCount * 100} NVRs — contact Altrex Digital Platform Pvt. Ltd. to purchase an additional expansion license`;
    case 'exhausted-unlicensed':
      return 'You have reached the 200-NVR base limit — purchase an Altrex Digital Platform Pvt. Ltd. expansion license to increase capacity to 300 NVRs';
  }
}

/** Header topbar indicator matching Image 1 */
export function NvrCapacityBadge() {
  const { capacity: data, isLoading, isError } = useNvrCapacityStore();

  if (isError) return null;
  if (isLoading || !data) {
    return (
      <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        <Lock className="w-3.5 h-3.5 text-muted-foreground" />
        <span>NVR CAPACITY</span>
        <span className="animate-pulse">...</span>
      </div>
    );
  }

  const cap = getCapacityState(data);
  const Icon = cap.state === 'normal' ? Lock : AlertTriangle;

  return (
    <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider select-none">
      <Icon className={cn('w-3.5 h-3.5 shrink-0', cap.state !== 'normal' ? 'text-caution' : 'text-muted-foreground')} />
      <span className="text-muted-foreground font-medium hidden sm:inline">NVR CAPACITY</span>
      <span className="text-heading font-bold font-mono">
        {data.limitReached ? '—' : `${data.total}/${data.limit}`}
      </span>
      <span className="text-line-emphasis">|</span>
      <span className={cn('font-bold font-mono', remainingCls[cap.state])}>
        {data.limitReached ? 'NO SLOTS REMAINING' : `${data.remaining} REMAINING`}
      </span>
      {data.hasValidLicense && (
        <span className="flex items-center gap-1 text-online border border-online/30 bg-online/10 rounded px-1.5 py-0.5 text-[9px] normal-case tracking-normal font-sans">
          <ShieldCheck className="w-3 h-3" />
          {data.licenseCount === 1 ? 'licensed' : `${data.licenseCount} licenses`}
        </span>
      )}
    </div>
  );
}

/** Add NVR Form Banner matching Image 2 */
export function NvrCapacityBanner() {
  const { capacity: data, isLoading, isError } = useNvrCapacityStore();

  if (isError) return null;

  if (isLoading || !data) {
    return (
      <div className="flex items-center justify-between rounded-[2px] border border-line bg-surface-alt px-4 py-3 animate-pulse">
        <span className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
          NVR Capacity
        </span>
        <span className="font-mono text-xs text-muted-foreground">loading…</span>
      </div>
    );
  }

  const cap = getCapacityState(data);
  const Icon = cap.state === 'normal' ? HardDrive : AlertTriangle;

  const licensedLabel = data.licenseCount === 1
    ? `Licensed — ${data.limit} NVR capacity`
    : `${data.licenseCount} licenses active — ${data.limit} NVR capacity`;

  return (
    <div className="space-y-2">
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-2 rounded-[2px] border px-4 py-3 transition-colors',
          badgeStateCls[cap.state]
        )}
      >
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">
          <Icon className="w-4 h-4 shrink-0 text-muted-foreground" />
          <span>NVR CAPACITY</span>
          {data.hasValidLicense && (
            <span className="flex items-center gap-1 normal-case tracking-normal font-medium text-online border border-online/40 rounded px-1.5 py-0.5 text-[10px]">
              <ShieldCheck className="w-3 h-3" />
              {licensedLabel}
            </span>
          )}
        </div>
        <div className="font-mono text-xs">
          <span className="text-heading font-bold">{data.limitReached ? '—' : data.total}</span>
          <span className="text-muted-foreground"> / {data.limitReached ? '—' : data.limit} used</span>
          <span className="mx-2 text-line-strong">|</span>
          <span className={cn('font-bold', remainingCls[cap.state])}>
            {data.limitReached ? 'no slots remaining' : `${data.remaining} slots remaining`}
          </span>
        </div>
      </div>

      {data.machineId && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-muted-foreground bg-surface-alt border border-line rounded-[2px] px-3 py-1.5">
          <span>System Machine ID: <strong className="text-heading font-bold select-all">{data.machineId}</strong></span>
          <span className="text-[10px] text-muted-foreground">Provide this ID to Altrex Digital Platform Pvt. Ltd. when purchasing an expansion license</span>
        </div>
      )}

      {cap.state !== 'normal' && (
        <div className="text-xs font-medium text-caution bg-caution/10 border border-caution/30 rounded-[2px] px-3 py-2">
          {getBannerHint(cap.state, data.licenseCount)}
        </div>
      )}
    </div>
  );
}

/** Fixed bottom-right footer shown on every authenticated page if needed */
export default function NvrCapacityFooter() {
  return (
    <footer className="pointer-events-none fixed bottom-3 right-3 z-40">
      <NvrCapacityBadge />
    </footer>
  );
}
