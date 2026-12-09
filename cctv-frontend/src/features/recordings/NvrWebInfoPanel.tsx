import { useState } from 'react';
import { AlertCircle, Check, Copy, ExternalLink, Eye, EyeOff, KeyRound, Loader2, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { useNvrWebCredentials } from './nvrWeb';

/**
 * Explains, for the newer HiFocus (ISAPI) NVRs, that recordings must be
 * played / downloaded in the NVR's own web interface, and what to select there.
 * Used by the Recordings (playback) page and the Download Manager page.
 *
 * ADMIN / SUPER_ADMIN: steps + NVR login (username, password with Show/Copy)
 *                      + "Open in NVR".
 * VIEWER:              no NVR access and no login — asked to contact an admin.
 */
export interface NvrWebInfoPanelProps {
  nvrId: string;
  channel: number;
  cameraName: string;
  date: string;
  stream: 'main' | 'sub';
  /** Logged-in user may open the NVR web interface and see its login (admins). */
  canAccessNvr: boolean;
  /** Opens the NVR web interface; omit to hide the button (no NVR address). */
  onOpenNvr?: () => void;
  /** 'card' = centered card (video area), 'banner' = full-width strip (download page). */
  variant?: 'card' | 'banner';
  /** Heading override. */
  title?: string;
}

async function copyText(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${label} copied`);
  } catch {
    toast.error(`Could not copy ${label.toLowerCase()} — select it and copy manually.`);
  }
}

function CredentialRow({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const shown = !secret || revealed ? value : '•'.repeat(Math.max(8, Math.min(value.length, 12)));

  return (
    <div className="flex items-center gap-2 bg-surface-raised border border-line rounded-sm px-2.5 py-1.5 min-w-0">
      <span className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground w-16 shrink-0">{label}</span>
      <span className="flex-1 min-w-0 text-xs font-mono font-bold text-heading truncate select-all" title={secret && !revealed ? undefined : value}>
        {shown}
      </span>
      {secret && (
        <button
          type="button"
          onClick={() => setRevealed((r) => !r)}
          title={revealed ? 'Hide password' : 'Show password'}
          aria-label={revealed ? 'Hide password' : 'Show password'}
          className="p-1 rounded-sm text-muted-foreground hover:text-brand hover:bg-brand/10 transition-colors"
        >
          {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>
      )}
      <button
        type="button"
        onClick={async () => {
          await copyText(value, label);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        title={`Copy ${label.toLowerCase()}`}
        aria-label={`Copy ${label.toLowerCase()}`}
        className="p-1 rounded-sm text-muted-foreground hover:text-brand hover:bg-brand/10 transition-colors"
      >
        {copied ? <Check className="w-3.5 h-3.5 text-success-text" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}

function NvrLoginBox({ nvrId }: { nvrId: string }) {
  const { data, isLoading, isError } = useNvrWebCredentials(nvrId, true);

  return (
    <div className="mb-4">
      <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5">
        <KeyRound className="w-3 h-3 text-brand" /> NVR login
      </p>
      {isLoading ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" /> Loading NVR login…
        </div>
      ) : isError || !data ? (
        <p className="text-xs text-danger-text">Could not load the NVR login. Check the NVR settings in Stations &amp; NVRs.</p>
      ) : (
        <div className="grid sm:grid-cols-2 gap-2">
          <CredentialRow label="Username" value={data.username} />
          <CredentialRow label="Password" value={data.password} secret />
        </div>
      )}
      <p className="text-[10px] text-muted-foreground mt-1.5 leading-snug">
        Admin access only — do not share this login.
      </p>
    </div>
  );
}

export function NvrWebInfoPanel({
  nvrId,
  channel,
  cameraName,
  date,
  stream,
  canAccessNvr,
  onOpenNvr,
  variant = 'card',
  title = 'Play & download in the NVR web interface',
}: NvrWebInfoPanelProps) {
  const streamLabel = stream === 'sub' ? '2nd Stream' : 'Main Stream';

  const wrapper =
    variant === 'card'
      ? 'w-full max-w-xl mx-4 bg-surface border border-line rounded-sm p-5 text-left overflow-y-auto max-h-full'
      : 'w-full bg-surface border border-warning/40 rounded-sm p-4 text-left';

  const details = (
    <div className={`grid gap-2 mb-4 ${variant === 'card' ? 'grid-cols-3' : 'grid-cols-3 max-w-2xl'}`}>
      {[
        { label: 'Channel', value: `CH${channel} · ${cameraName}` },
        { label: 'Date', value: date },
        { label: 'Stream', value: streamLabel },
      ].map((item) => (
        <div key={item.label} className="bg-surface-raised border border-line rounded-sm px-2.5 py-2 min-w-0">
          <p className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground">{item.label}</p>
          <p className="text-xs font-mono font-bold text-heading truncate" title={item.value}>{item.value}</p>
        </div>
      ))}
    </div>
  );

  // ── VIEWER: no NVR access, no login ────────────────────────────────────────
  if (!canAccessNvr) {
    return (
      <div className={wrapper}>
        <div className="flex items-start gap-3 mb-4">
          <Lock className="w-5 h-5 text-warning shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-bold text-heading uppercase tracking-wide">
              Playback &amp; download need an administrator
            </h2>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              This NVR model does not allow other software to stream or download its recordings — they can only be
              played in the NVR&apos;s own web interface, which is restricted to administrators.
              You can still <span className="text-heading font-semibold">find</span> footage here (calendar, timeline
              and list). To view or download it, ask an administrator and give them these details:
            </p>
          </div>
        </div>
        {details}
      </div>
    );
  }

  // ── ADMIN / SUPER_ADMIN ────────────────────────────────────────────────────
  return (
    <div className={wrapper}>
      <div className="flex items-start gap-3 mb-4">
        <AlertCircle className="w-5 h-5 text-warning shrink-0 mt-0.5" />
        <div>
          <h2 className="text-sm font-bold text-heading uppercase tracking-wide">{title}</h2>
          <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
            This NVR model does not allow other software to stream or download its recordings.
            Use this app to <span className="text-heading font-semibold">find</span> footage
            (calendar, timeline and list), then play or download it in the NVR&apos;s own web interface.
          </p>
        </div>
      </div>

      {details}

      <NvrLoginBox nvrId={nvrId} />

      <div className={variant === 'banner' ? 'grid md:grid-cols-2 gap-x-6' : ''}>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5">To play</p>
          <ol className="list-decimal list-inside space-y-1 text-xs text-foreground mb-3">
            <li>
              Click <span className="font-semibold text-heading">Open in NVR</span> and log in with the{' '}
              <span className="font-semibold text-heading">NVR login</span> above.
            </li>
            <li>
              Click <span className="font-semibold text-heading">Playback</span>.{' '}
              <span className="font-semibold text-heading">Keep that NVR tab open</span> — next time the button
              brings you straight back to it, still logged in.
            </li>
            <li>
              In the NVR channel list, tick <span className="font-semibold text-heading">CH{channel}</span>, set
              date <span className="font-semibold text-heading">{date}</span> and stream{' '}
              <span className="font-semibold text-heading">{streamLabel}</span>.
            </li>
            <li>Click the time on the NVR timeline and press Play.</li>
          </ol>
        </div>

        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5">To download</p>
          <ol className="list-decimal list-inside space-y-1 text-xs text-foreground mb-4">
            <li>In the NVR Playback page, play the footage you need.</li>
            <li>
              Use the <span className="font-semibold text-heading">clip / backup</span> button to mark start and
              end, then save it to this PC.
            </li>
          </ol>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {onOpenNvr && (
          <button
            type="button"
            onClick={onOpenNvr}
            className="flex items-center gap-2 bg-brand/15 hover:bg-brand/25 border border-brand/40 rounded-sm px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-brand transition-colors"
          >
            <ExternalLink className="w-4 h-4" />
            Open in NVR
          </button>
        )}
        <p className="text-[10px] text-muted-foreground leading-snug">
          Needs a PC on the NVR network with the HiFocus web plugin installed. Allow pop-ups for this site.
        </p>
      </div>
    </div>
  );
}
