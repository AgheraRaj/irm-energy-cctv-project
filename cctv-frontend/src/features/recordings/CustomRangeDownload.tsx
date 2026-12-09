import { useMemo, useState } from 'react';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { AlertCircle, CheckCircle2, Clock, Download, Loader2, Scissors, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { NVRType } from '../../types/nvr';
import type { PlaybackRecording } from '../../types/playback';
import { useDownloadStore } from '../../store/useDownloadStore';

dayjs.extend(utc);

/**
 * Download only a chosen part of a day's footage: Start Time → End Time.
 *
 * Re-uses the existing download pipeline unchanged (useDownloadStore →
 * GET /api/playback/download?startTime&endTime → Hikvision ISAPI / RTSP+ffmpeg
 * strategies), which already accepts any time window up to 4 hours.
 *
 * TIME AXIS — must match the recordings list on the Download page:
 *  - HIKVISION: recorder wall-clock carried in the UTC fields ("10:00" is
 *    sent as "...T10:00:00Z"), same as formatRecordingTime() shows it.
 *  - HIFOCUS:   real instants, shown/entered in the browser's local time.
 */

const MAX_RANGE_SECONDS = 4 * 60 * 60; // backend limit (download.controller.ts)

interface CustomRangeDownloadProps {
  nvrId: string;
  channel: number;
  nvrType: NVRType;
  date: string; // YYYY-MM-DD
  stationName: string;
  nvrName: string;
  recordings: PlaybackRecording[];
  isLoadingRecordings: boolean;
  /** NVR offline / still checking status. */
  disabled: boolean;
}

/** "HH:mm" or "HH:mm:ss" -> "HH:mm:ss" (or null if invalid). */
function normalizeTime(value: string): string | null {
  const m = value.match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [, h, mi, s = '00'] = m;
  if (+h > 23 || +mi > 59 || +s > 59) return null;
  return `${h}:${mi}:${s}`;
}

/** Date + time-of-day on the page's time axis -> ISO string for the API. */
function toApiIso(date: string, time: string, nvrType: NVRType): string {
  return nvrType === 'HIKVISION'
    ? `${date}T${time}.000Z`
    : dayjs(`${date}T${time}`).toISOString();
}

/** ISO from the API -> time-of-day on the page's time axis. */
function toTimeOfDay(iso: string, nvrType: NVRType): string {
  return nvrType === 'HIKVISION' ? dayjs.utc(iso).format('HH:mm:ss') : dayjs(iso).format('HH:mm:ss');
}

function recordingEndMs(rec: PlaybackRecording): number {
  const start = new Date(rec.startTime).getTime();
  if (rec.endTime) return new Date(rec.endTime).getTime();
  return start + (rec.durationSeconds ?? 300) * 1000;
}

function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function CustomRangeDownload({
  nvrId,
  channel,
  nvrType,
  date,
  stationName,
  nvrName,
  recordings,
  isLoadingRecordings,
  disabled,
}: CustomRangeDownloadProps) {
  const { queue, enqueue, removeItem } = useDownloadStore();

  // Default range = first 10 minutes of the first recording of the selected
  // date. Once the user edits a field, their values are kept for this
  // camera + date (a different camera/date shows its own default again).
  const contextKey = `${nvrId}|${channel}|${date}`;
  const defaults = useMemo(() => {
    const first = [...recordings].sort(
      (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
    )[0];
    if (!first) return { start: '00:00:00', end: '00:10:00' };
    const startMs = new Date(first.startTime).getTime();
    const endMs = Math.min(recordingEndMs(first), startMs + 10 * 60 * 1000);
    return {
      start: toTimeOfDay(first.startTime, nvrType),
      end: toTimeOfDay(new Date(endMs).toISOString(), nvrType),
    };
  }, [recordings, nvrType]);

  const [edited, setEdited] = useState<{ key: string; start: string; end: string } | null>(null);
  const userValues = edited?.key === contextKey ? edited : null;
  const startTime = userValues?.start ?? defaults.start;
  const endTime = userValues?.end ?? defaults.end;
  const setStartTime = (v: string) => setEdited({ key: contextKey, start: v, end: endTime });
  const setEndTime = (v: string) => setEdited({ key: contextKey, start: startTime, end: v });

  // ── Validation + how much of the range is actually recorded ───────────────
  const range = useMemo(() => {
    const s = normalizeTime(startTime);
    const e = normalizeTime(endTime);
    if (!s || !e) return { error: 'Enter a valid start and end time.' } as const;

    const startIso = toApiIso(date, s, nvrType);
    const endIso = toApiIso(date, e, nvrType);
    const startMs = new Date(startIso).getTime();
    const endMs = new Date(endIso).getTime();
    const durationSec = (endMs - startMs) / 1000;

    if (durationSec <= 0) return { error: 'End time must be after start time.' } as const;
    if (durationSec > MAX_RANGE_SECONDS) return { error: 'Maximum range is 4 hours.' } as const;

    let recordedMs = 0;
    for (const rec of recordings) {
      const rs = new Date(rec.startTime).getTime();
      const re = recordingEndMs(rec);
      recordedMs += Math.max(0, Math.min(re, endMs) - Math.max(rs, startMs));
    }
    // Overlapping segments (if any) must not count twice.
    recordedMs = Math.min(recordedMs, endMs - startMs);

    return { startIso, endIso, start: s, end: e, durationSec, recordedSec: recordedMs / 1000 } as const;
  }, [startTime, endTime, date, nvrType, recordings]);

  const valid = !('error' in range);
  const hasFootage = valid && range.recordedSec >= 1;
  const partial = valid && hasFootage && range.recordedSec < range.durationSec - 1;

  const itemId = valid ? `range-${nvrId}-${channel}-${range.startIso}-${range.endIso}` : null;
  const queueItem = itemId ? queue.find((i) => i.id === itemId) : undefined;
  const busy = queueItem?.status === 'queued' || queueItem?.status === 'downloading';

  const handleDownload = async () => {
    if (!valid || !hasFootage || disabled) return;
    const safe = (s: string) => s.replace(/[^a-z0-9]/gi, '_');
    const filename =
      `${safe(stationName)}_${safe(nvrName)}_CH${channel}_${date}_` +
      `${range.start.replace(/:/g, '-')}_to_${range.end.replace(/:/g, '-')}.mp4`;
    try {
      const started = await enqueue({
        id: itemId!,
        nvrId,
        channel,
        startTime: range.startIso,
        endTime: range.endIso,
        stationName,
        nvrName,
        filename,
        sizeBytes: null,
      });
      if (!started) return; // picker cancelled
      toast.success('Custom range added to download queue', {
        description: `CH${channel} — ${range.start} → ${range.end} (${formatDuration(range.durationSec)})`,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not start download');
    }
  };

  const inputClass =
    'w-full bg-surface-raised border border-line rounded-sm px-3 py-2 font-mono text-sm font-bold text-heading ' +
    'hover:border-line-hover focus:border-brand outline-none transition-colors disabled:opacity-40';

  return (
    <div className="p-4 border-b border-surface-elevated space-y-3">
      <div className="flex items-center gap-2">
        <Scissors className="w-3.5 h-3.5 text-brand" />
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Custom Time Range</p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground">Start Time</span>
          <input
            type="time"
            step={1}
            value={startTime}
            disabled={disabled}
            onChange={(e) => setStartTime(e.target.value)}
            className={inputClass}
            aria-label="Start time"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground">End Time</span>
          <input
            type="time"
            step={1}
            value={endTime}
            disabled={disabled}
            onChange={(e) => setEndTime(e.target.value)}
            className={inputClass}
            aria-label="End time"
          />
        </label>
      </div>

      {/* Summary / validation */}
      {!valid ? (
        <p className="flex items-start gap-1.5 text-[10px] font-bold text-danger-text">
          <AlertCircle className="w-3 h-3 mt-px shrink-0" /> {range.error}
        </p>
      ) : (
        <div className="space-y-1">
          <p className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
            {date} · Duration <span className="text-heading font-bold">{formatDuration(range.durationSec)}</span>
          </p>
          {isLoadingRecordings ? (
            <p className="text-[10px] text-muted-foreground">Checking recordings…</p>
          ) : !hasFootage ? (
            <p className="flex items-start gap-1.5 text-[10px] font-bold text-danger-text">
              <AlertCircle className="w-3 h-3 mt-px shrink-0" /> No recordings in this time range.
            </p>
          ) : partial ? (
            <p className="flex items-start gap-1.5 text-[10px] font-bold text-warning">
              <AlertCircle className="w-3 h-3 mt-px shrink-0" />
              Only {formatDuration(range.recordedSec)} of this range is recorded — gaps are skipped.
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-[10px] font-bold text-success-text">
              <CheckCircle2 className="w-3 h-3" /> Fully recorded
            </p>
          )}
        </div>
      )}

      {/* Action / status */}
      {busy ? (
        <div className="flex items-center justify-between gap-2 bg-brand/10 border border-brand/30 rounded-sm px-3 py-2">
          <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-brand">
            {queueItem?.status === 'queued' ? (
              <><Clock className="w-3 h-3" /> Queued</>
            ) : (
              <><Loader2 className="w-3 h-3 animate-spin" /> {((queueItem?.receivedBytes ?? 0) / 1024 / 1024).toFixed(1)} MB</>
            )}
          </span>
          <button
            type="button"
            onClick={() => itemId && removeItem(itemId)}
            className="inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-widest text-muted-foreground hover:text-danger-text transition-colors"
          >
            <XCircle className="w-3 h-3" /> Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void handleDownload()}
          disabled={disabled || !valid || !hasFootage || isLoadingRecordings}
          className="w-full inline-flex items-center justify-center gap-2 bg-brand/10 hover:bg-brand/20 border border-brand/30 hover:border-brand/60
                     text-brand hover:text-heading rounded-sm px-3 py-2 text-[10px] font-bold uppercase tracking-widest transition-all
                     disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Download className="w-3.5 h-3.5" /> Download Range
        </button>
      )}

      {queueItem?.status === 'done' && (
        <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-success-text">
          <CheckCircle2 className="w-3 h-3" /> Range downloaded
        </p>
      )}
      {queueItem?.status === 'error' && (
        <p className="flex items-start gap-1.5 text-[10px] font-bold text-danger-text" title={queueItem.error}>
          <XCircle className="w-3 h-3 mt-px shrink-0" /> Download failed{queueItem.error ? `: ${queueItem.error}` : ''}
        </p>
      )}
    </div>
  );
}
