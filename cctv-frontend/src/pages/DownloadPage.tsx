import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import type { NVRType } from '../types/nvr';
import {
  ArrowLeft,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Clock,
  ExternalLink,
} from 'lucide-react';
import { toast } from 'sonner';
import { Topbar } from '../components/Topbar';
import {
  HIFOCUS_ISAPI_PROTOCOL,
  usePlaybackCameras,
  usePlaybackRecordings,
  useRecordingDays,
  type RecordingStream,
  type RecordingWithMeta,
} from '../features/recordings/useRecordings';
import { buildNvrWebUrl, openNvrWebInterface as openNvrWebInterface_, useCanAccessNvrWeb } from '../features/recordings/nvrWeb';
import { NvrWebInfoPanel } from '../features/recordings/NvrWebInfoPanel';
import { CustomRangeDownload } from '../features/recordings/CustomRangeDownload';
import { useDownloadStore, type DownloadItem } from '../store/useDownloadStore';

dayjs.extend(utc);
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';

// ── Helpers ──────────────────────────────────────────────────────────────────

function formatBytes(bytes: number | string | null | undefined): string {
  const n = typeof bytes === 'string' ? parseFloat(bytes) : (bytes ?? 0);
  if (!n || isNaN(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function toHHMMSS(isoStr: string): string {
  try {
    const d = new Date(isoStr);
    const h = String(d.getUTCHours()).padStart(2, '0');
    const m = String(d.getUTCMinutes()).padStart(2, '0');
    const s = String(d.getUTCSeconds()).padStart(2, '0');
    return `${h}:${m}:${s}`;
  } catch {
    return '00:00:00';
  }
}




function formatRecordingTime(isoStr: string, nvrType: NVRType): string {
  // Hikvision timestamps are represented on the recorder's wall-clock axis;
  // preserve the API's UTC clock fields instead of shifting them by browser TZ.
  return nvrType === 'HIKVISION'
    ? toHHMMSS(isoStr)
    : dayjs(isoStr).local().format('HH:mm:ss');
}

function buildItemId(nvrId: string, channel: number, startTime: string) {
  return `${nvrId}-${channel}-${startTime}`;
}

function buildFilename(
  stationName: string,
  nvrName: string,
  channel: number,
  startTime: string,
): string {
  const safe = (s: string) => s.replace(/[^a-z0-9]/gi, '_');
  const ts = startTime.replace(/[:.]/g, '-').replace('T', '_').replace('Z', '');
  return `${safe(stationName)}_${safe(nvrName)}_CH${channel}_${ts}.mp4`;
}

// ── Calendar grid builder ─────────────────────────────────────────────────────

function buildCalendarGrid(year: number, month: number): (number | null)[] {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (number | null)[] = Array(firstDow).fill(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// ── Status badge ──────────────────────────────────────────────────────────────

function StatusBadge({ item }: { item: DownloadItem | undefined }) {
  if (!item) return null;

  if (item.status === 'done') {
    return (
      <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-success-text">
        <CheckCircle2 className="w-3 h-3" /> Done
      </span>
    );
  }
  if (item.status === 'error') {
    return (
      <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-danger-text" title={item.error}>
        <XCircle className="w-3 h-3" /> Error
      </span>
    );
  }
  if (item.status === 'queued') {
    return (
      <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-warning">
        <Clock className="w-3 h-3" /> Queued
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-brand">
      <Loader2 className="w-3 h-3 animate-spin" />
      {formatBytes(item.receivedBytes)}
    </span>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function DownloadPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const nvrId = searchParams.get('nvrId');
  const channelStr = searchParams.get('channel');
  const cameraName = searchParams.get('cameraName') ?? 'Unknown Camera';
  const nvrName = searchParams.get('nvrName') ?? 'Unknown NVR';
  const stationName = searchParams.get('stationName') ?? 'Unknown Station';
  const nvrType = (searchParams.get('nvrType') ?? 'HIKVISION') as NVRType;
  const channel = channelStr ? Number(channelStr) : null;

  // Date state
  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarYear, setCalendarYear] = useState(() => new Date().getFullYear());
  const [calendarMonth, setCalendarMonth] = useState(() => new Date().getMonth() + 1);
  const calendarRef = useRef<HTMLDivElement>(null);

  // Download store
  const { queue, isDownloading, enqueue, enqueueAll, removeItem } = useDownloadStore();

  console.log('DownloadPage Render:', { nvrId, channel, selectedDate, enabled: !!nvrId && channel !== null && !!selectedDate });

  // Data
  const { data: playbackCameras } = usePlaybackCameras();
  const selectedNvr = playbackCameras?.find((camera) => camera.nvrId === nvrId)?.nvr;
  const nvrOnline = selectedNvr?.status === 'online';
  const nvrOffline = selectedNvr?.status === 'offline';

  // New HiFocus (ISAPI) NVR: recordings are listed here (Main/Sub), but they
  // can only be downloaded in the NVR's own web interface — see nvrWeb.ts.
  const isHifocusIsapi = !!playbackCameras?.some(
    (camera) =>
      camera.nvrId === nvrId &&
      camera.channel === channel &&
      camera.protocol === HIFOCUS_ISAPI_PROTOCOL,
  );
  const [recordingStream, setRecordingStream] = useState<RecordingStream>(
    () => (searchParams.get('stream') === 'sub' ? 'sub' : 'main'),
  );
  const streamParam: RecordingStream | undefined = isHifocusIsapi ? recordingStream : undefined;
  const canDownloadInApp = nvrOnline && !isHifocusIsapi;

  // Only ADMIN / SUPER_ADMIN may open the NVR web interface and see its login.
  const canAccessNvrWeb = useCanAccessNvrWeb();
  const nvrWebUrl = canAccessNvrWeb ? buildNvrWebUrl(selectedNvr) : null;
  const openNvrWebInterface = useCallback(() => {
    if (!canAccessNvrWeb || !nvrWebUrl || !nvrId) return;
    if (!openNvrWebInterface_(nvrId, nvrWebUrl)) {
      toast.error('The browser blocked the NVR tab. Allow pop-ups for this site and try again.');
    }
  }, [canAccessNvrWeb, nvrWebUrl, nvrId]);

  const { data: rawRecordings, isLoading, isError } = usePlaybackRecordings(
    nvrId,
    channel,
    selectedDate,
    nvrOnline,
    streamParam,
  );

  const { data: recordingDays, isLoading: isLoadingDays } = useRecordingDays(
    nvrId,
    channel,
    calendarYear,
    calendarMonth,
    nvrOnline,
    streamParam,
  );

  console.log('DownloadPage Query Result:', { rawRecordings, isLoading, isError });

  const recordings = useMemo<RecordingWithMeta[]>(() => {
    if (!rawRecordings) return [];
    return rawRecordings.map((rec) => ({
      ...rec,
      nvrId: nvrId ?? '',
      channel: channel ?? 0,
      stationName,
      nvrName,
      cameraName,
    }));
  }, [rawRecordings, nvrId, channel, stationName, nvrName, cameraName]);

  // Filtered by time range
  const filteredRecordings = recordings;

  // Close calendar on outside click
  useEffect(() => {
    if (!calendarOpen) return;
    function onMouseDown(e: MouseEvent) {
      if (calendarRef.current && !calendarRef.current.contains(e.target as Node)) {
        setCalendarOpen(false);
      }
    }
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [calendarOpen]);

  const now = new Date();
  const minYear = 2000;
  const maxYear = now.getFullYear();
  const maxMonth = now.getMonth() + 1;
  const canGoPrev = calendarYear > minYear || calendarMonth > 1;
  const canGoNext =
    calendarYear < maxYear || (calendarYear === maxYear && calendarMonth < maxMonth + 12);

  function navMonth(delta: number) {
    let m = calendarMonth + delta;
    let y = calendarYear;
    if (m < 1) { m = 12; y -= 1; }
    if (m > 12) { m = 1; y += 1; }
    if (y < minYear) return;
    setCalendarYear(y);
    setCalendarMonth(m);
  }

  const calendarGrid = buildCalendarGrid(calendarYear, calendarMonth);

  // Build a download payload from a recording
  const buildPayload = useCallback(
    (rec: RecordingWithMeta) => {
      const endTimeIso =
        rec.endTime ??
        new Date(
          new Date(rec.startTime).getTime() + (rec.durationSeconds ?? 300) * 1000,
        ).toISOString();
      return {
        id: buildItemId(rec.nvrId, rec.channel, rec.startTime),
        nvrId: rec.nvrId,
        channel: rec.channel,
        startTime: rec.startTime,
        endTime: endTimeIso,
        stationName: rec.stationName,
        nvrName: rec.nvrName,
        filename: buildFilename(rec.stationName, rec.nvrName, rec.channel, rec.startTime),
        sizeBytes:
          rec.sizeBytes != null
            ? typeof rec.sizeBytes === 'string'
              ? parseFloat(rec.sizeBytes)
              : rec.sizeBytes
            : null,
      };
    },
    [],
  );

  async function handleDownloadOne(rec: RecordingWithMeta) {
  if (!nvrOnline) {
    toast.warning(nvrOffline ? 'Recordings cannot be downloaded while this NVR is offline.' : 'Checking NVR status.');
    return;
  }
  try {
    const started = await enqueue(buildPayload(rec));
    if (!started) return;              // cancelled — button reverts, no spinner
    toast.success('Added to download queue', {
      description: `CH${rec.channel} — ${toHHMMSS(rec.startTime)}`,
    });
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Could not start download');
  }
}

  async function handleDownloadAll() {
  if (!nvrOnline) {
    toast.warning(nvrOffline ? 'Recordings cannot be downloaded while this NVR is offline.' : 'Checking NVR status.');
    return;
  }
  if (filteredRecordings.length === 0) return;
  try {
    const started = await enqueueAll(filteredRecordings.map(buildPayload));
    if (!started) return;              // cancelled — nothing queued at all
    toast.success(`${filteredRecordings.length} recordings queued`, {
      description: 'Downloads will process one at a time.',
    });
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Could not start downloads');
  }
}





  // Map queue items by id for quick lookup
  const queueMap = useMemo(
    () => new Map(queue.map((item) => [item.id, item])),
    [queue],
  );

  const activeCount = queue.filter(
    (i) => i.status === 'queued' || i.status === 'downloading',
  ).length;

  return (
    <div className="h-screen w-full bg-canvas flex flex-col overflow-hidden font-sans">
      <Topbar />

      {/* Page header */}
      <div className="h-14 border-b border-surface-elevated bg-surface flex items-center justify-between px-6 shrink-0">
        <div className="flex items-center gap-4">
          <button
            onClick={() => navigate('/playback')}
            className="flex items-center gap-2 text-muted-foreground hover:text-heading transition-colors group"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform text-brand" />
            <span className="text-xs font-bold uppercase tracking-widest">Back to Playback</span>
          </button>
          <div className="w-px h-5 bg-line" />
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-brand" />
            <h1 className="text-sm font-bold uppercase tracking-widest text-heading">
              Download Manager
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Main / Sub recording stream + Open in NVR — new HiFocus (ISAPI) NVRs only */}
          {isHifocusIsapi && !nvrOffline && (
            <>
              <div
                role="radiogroup"
                aria-label="Recording stream"
                className="flex items-center rounded-sm border border-line bg-surface-raised p-0.5"
              >
                {(['main', 'sub'] as const).map((stream) => {
                  const active = recordingStream === stream;
                  return (
                    <button
                      key={stream}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setRecordingStream(stream)}
                      title={stream === 'main' ? 'Show main-stream recordings' : 'Show sub-stream recordings'}
                      className={`px-3 py-1 rounded-sm text-xs font-bold uppercase tracking-widest transition-colors ${active
                          ? 'bg-brand/20 text-brand'
                          : 'text-muted-foreground hover:text-heading'
                        }`}
                    >
                      {stream === 'main' ? 'Main' : 'Sub'}
                    </button>
                  );
                })}
              </div>
              {nvrWebUrl && (
                <button
                  type="button"
                  onClick={openNvrWebInterface}
                  title={`Download recordings in the NVR web interface (${nvrWebUrl})`}
                  className="flex items-center gap-2 bg-surface-raised hover:bg-brand/10 border border-line hover:border-brand/50 rounded-sm px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-muted-foreground hover:text-brand transition-all"
                >
                  <ExternalLink className="w-4 h-4 text-brand" />
                  <span>Open in NVR</span>
                </button>
              )}
            </>
          )}

        {/* Queue status pill */}
        {activeCount > 0 && (
          <div className="flex items-center gap-2 bg-brand/10 border border-brand/30 rounded-sm px-3 py-1.5">
            <Loader2 className="w-3.5 h-3.5 text-brand animate-spin" />
            <span className="text-[10px] font-bold uppercase tracking-widest text-brand">
              {activeCount} in queue{isDownloading ? ' · Downloading…' : ''}
            </span>
          </div>
        )}
        </div>
      </div>

      {/* Two-panel body */}
      <div className="flex-1 flex overflow-hidden">
        {nvrOffline && (
          <div className="absolute inset-x-0 top-14 z-20 flex justify-center pointer-events-none">
            <div className="mt-3 rounded-sm border border-red-500/30 bg-critical-surface px-4 py-2 text-xs font-bold uppercase tracking-wide text-danger-text-soft">
              NVR is Offline — Recordings are unavailable.
            </div>
          </div>
        )}

        {/* ── LEFT PANEL ───────────────────────────────────────────────── */}
        <div className="w-72 shrink-0 border-r border-surface-elevated bg-surface flex flex-col overflow-y-auto">

          {/* Date picker */}
          <div className="p-4 border-b border-surface-elevated">
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
              Select Date
            </p>
            <div className="relative" ref={calendarRef}>
              <button
                type="button"
                onClick={() => setCalendarOpen((o) => !o)}
                className="w-full flex items-center gap-2 bg-surface-raised border border-line rounded-sm px-3 py-2
                           text-heading hover:border-line-hover transition-colors"
              >
                <Calendar className="w-4 h-4 text-brand shrink-0" />
                <span className="font-mono text-sm font-bold uppercase tracking-wider">{selectedDate}</span>
              </button>

              {calendarOpen && (
                <div
                  className="absolute left-0 top-full mt-1 z-50
                              bg-surface border border-surface-elevated rounded-sm shadow-xl"
                  style={{ minWidth: 270 }}
                >
                  {/* Month navigation */}
                  <div className="flex items-center justify-between px-3 py-2.5 border-b border-surface-elevated">
                    <button
                      type="button"
                      disabled={!canGoPrev}
                      onClick={() => navMonth(-1)}
                      className="w-7 h-7 flex items-center justify-center rounded-sm
                                 text-muted-foreground hover:text-heading hover:bg-surface-elevated
                                 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="font-mono text-xs font-bold uppercase text-heading tracking-wider">
                      {MONTH_NAMES[calendarMonth - 1]} {calendarYear}
                    </span>
                    <button
                      type="button"
                      disabled={!canGoNext}
                      onClick={() => navMonth(1)}
                      className="w-7 h-7 flex items-center justify-center rounded-sm
                                 text-muted-foreground hover:text-heading hover:bg-surface-elevated
                                 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Day-of-week header */}
                  <div className="grid grid-cols-7 px-2 pt-2 pb-1">
                    {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                      <div key={d} className="flex items-center justify-center" style={{ height: 24 }}>
                        <span className="text-[9px] font-bold uppercase text-subtle">{d}</span>
                      </div>
                    ))}
                  </div>

                  {/* Day grid */}
                  <div className="grid grid-cols-7 px-2 pb-2 gap-y-0.5">
                    {calendarGrid.map((day, i) => {
                      if (!day) return <div key={`empty-${i}`} className="w-8 h-8" />;
                      const dateStr = `${calendarYear}-${String(calendarMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                      const hasRecording = recordingDays?.includes(day);
                      const isSelected = dateStr === selectedDate;
                      const isToday = dateStr === todayStr;
                      return (
                        <button
                          key={day}
                          type="button"
                          onClick={() => { setSelectedDate(dateStr); setCalendarOpen(false); }}
                          className={[
                            'w-8 h-8 mx-auto flex flex-col items-center justify-center rounded-sm',
                            'text-[11px] font-mono font-bold transition-colors relative',
                            isSelected
                              ? 'bg-brand text-white'
                              : hasRecording
                                ? 'text-heading hover:bg-surface-elevated'
                                : 'text-muted-foreground hover:bg-surface-elevated',
                            isToday && !isSelected ? 'ring-1 ring-brand/40' : '',
                          ].join(' ')}
                        >
                          <span>{day}</span>
                          {/* Recording dot */}
                          {isLoadingDays ? (
                            <span className="mt-1 h-1.5 w-6 rounded-full bg-heading/10 animate-pulse" />
                          ) : hasRecording ? (
                            <span
                              className={`w-1 h-1 rounded-full ${isSelected ? 'bg-white' : 'bg-brand'}`}
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Custom time range download — Hikvision + HiFocus (not the new
              HiFocus ISAPI firmware, which only allows downloads in its own web UI) */}
          {nvrId && channel !== null && !isHifocusIsapi && (
            <CustomRangeDownload
              nvrId={nvrId}
              channel={channel}
              nvrType={nvrType}
              date={selectedDate}
              stationName={stationName}
              nvrName={nvrName}
              recordings={rawRecordings ?? []}
              isLoadingRecordings={isLoading}
              disabled={!canDownloadInApp}
            />
          )}

          {/* Stats */}
          <div className="p-4 space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
              Filtered Recordings
            </p>
            <p className="text-2xl font-bold text-heading font-mono">
              {isLoading ? '…' : filteredRecordings.length}
            </p>
          </div>
        </div>

        {/* ── RIGHT PANEL ──────────────────────────────────────────────── */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">

          {/* New HiFocus (ISAPI) NVR — downloads happen in the NVR web interface */}
          {isHifocusIsapi && !nvrOffline && channel !== null && nvrId && (
            <div className="p-4 border-b border-surface-elevated shrink-0">
              <NvrWebInfoPanel
                nvrId={nvrId}
                canAccessNvr={canAccessNvrWeb}
                variant="banner"
                title="Download in the NVR web interface"
                channel={channel}
                cameraName={cameraName}
                date={selectedDate}
                stream={recordingStream}
                onOpenNvr={nvrWebUrl ? openNvrWebInterface : undefined}
              />
            </div>
          )}

          {/* Table header / toolbar */}
          <div className="h-12 border-b border-surface-elevated bg-canvas flex items-center justify-between px-4 shrink-0">
            <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
              {isLoading ? 'Loading recordings…' : `${filteredRecordings.length} recordings for ${selectedDate}`}
            </span>
          </div>

          {/* Table body */}
          <div className="flex-1 overflow-auto">
            {isLoading ? (
              <div className="flex items-center justify-center h-full">
                <Loader2 className="w-8 h-8 text-brand animate-spin" />
              </div>
            ) : isError ? (
              <div className="flex flex-col items-center justify-center h-full gap-3">
                <AlertCircle className="w-10 h-10 text-danger-text" />
                <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                  Failed to load recordings
                </p>
              </div>
            ) : filteredRecordings.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full gap-3">
                <AlertCircle className="w-10 h-10 text-faint" />
                <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                  No recordings found for this date/time range
                </p>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="border-surface-elevated hover:bg-transparent">
                    <TableHead className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground bg-canvas-inset w-44">
                      Station
                    </TableHead>
                    <TableHead className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground bg-canvas-inset w-40">
                      NVR
                    </TableHead>
                    <TableHead className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground bg-canvas-inset w-20">
                      Channel
                    </TableHead>
                    <TableHead className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground bg-canvas-inset w-36">
                      Start Time
                    </TableHead>
                    <TableHead className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground bg-canvas-inset w-36">
                      End Time
                    </TableHead>
                    <TableHead className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground bg-canvas-inset w-40">
                      Progress
                    </TableHead>
                    <TableHead className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground bg-canvas-inset text-right">
                      <div className="flex items-center justify-end gap-2">
                        <span>Actions</span>
                        {!isHifocusIsapi && <button
                          type="button"
                          onClick={handleDownloadAll}
                          disabled={!canDownloadInApp}
                          className="inline-flex items-center gap-1.5 bg-brand/10 hover:bg-brand/20
                                     border border-brand/30 hover:border-brand/60
                                     text-brand hover:text-heading rounded-sm px-2.5 py-1
                                     text-[9px] font-bold uppercase tracking-widest transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Download className="w-3 h-3" />
                          Download All
                        </button>}
                      </div>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredRecordings.map((rec) => {
                    const itemId = buildItemId(rec.nvrId, rec.channel, rec.startTime);
                    const queueItem = queueMap.get(itemId);

                    return (
                      <TableRow
                        key={itemId}
                        className="border-surface-elevated hover:bg-surface transition-colors"
                      >
                        <TableCell className="text-[11px] font-semibold text-heading uppercase tracking-wide">
                          {rec.stationName}
                        </TableCell>
                        <TableCell className="text-[11px] text-muted-foreground font-mono uppercase">
                          {rec.nvrName}
                        </TableCell>
                        <TableCell className="text-[11px] font-bold text-heading font-mono">
                          CH{String(rec.channel).padStart(2, '0')}
                        </TableCell>
                        <TableCell className="font-mono text-[10px] text-muted-foreground">
                          {formatRecordingTime(rec.startTime, nvrType)}
                        </TableCell>
                        <TableCell className="font-mono text-[10px] text-muted-foreground">
                          {rec.endTime ? (
                            formatRecordingTime(rec.endTime, nvrType)
                          ) : rec.durationSeconds ? (
                            formatRecordingTime(new Date(new Date(rec.startTime).getTime() + rec.durationSeconds * 1000).toISOString(), nvrType)
                          ) : (
                            '—'
                          )}
                        </TableCell>
                        <TableCell>
                          <StatusBadge item={queueItem} />
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-2">
                            {queueItem?.status === 'error' && (
                              <button
                                type="button"
                                onClick={() => handleDownloadOne(rec)}
                                disabled={!nvrOnline}
                                className="inline-flex items-center gap-1 text-[9px] font-bold uppercase
                                           tracking-widest text-danger-text hover:text-heading transition-colors"
                              >
                                <Download className="w-3 h-3" /> Retry
                              </button>
                            )}

                            {(queueItem?.status === 'downloading' ||
                              queueItem?.status === 'queued') && (
                              <button
                                type="button"
                                onClick={() => removeItem(itemId)}
                                className="inline-flex items-center gap-1.5 bg-surface-raised hover:bg-red-500/10
                                           border border-line hover:border-red-500/50
                                           text-muted-foreground hover:text-danger-text rounded-sm px-2.5 py-1
                                           text-[9px] font-bold uppercase tracking-widest transition-all"
                              >
                                <XCircle className="w-3 h-3 text-danger-text" /> Cancel Download
                              </button>
                            )}

                            {queueItem?.status === 'done' && (
                              <span className="text-[9px] font-bold uppercase tracking-widest text-success-text">
                                Complete
                              </span>
                            )}

                            {!queueItem && isHifocusIsapi && !canAccessNvrWeb && (
                              <span
                                className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground"
                                title="Only an administrator can download recordings from this NVR"
                              >
                                Admin only
                              </span>
                            )}

                            {!queueItem && isHifocusIsapi && canAccessNvrWeb && (
                              <button
                                type="button"
                                onClick={openNvrWebInterface}
                                disabled={!nvrWebUrl}
                                title="This NVR only allows downloads from its own web interface"
                                className="inline-flex items-center gap-1.5 bg-surface-raised hover:bg-brand/10
                                           border border-line hover:border-brand/50
                                           text-muted-foreground hover:text-brand rounded-sm px-2.5 py-1
                                           text-[9px] font-bold uppercase tracking-widest transition-all disabled:opacity-40"
                              >
                                <ExternalLink className="w-3 h-3" /> Open in NVR
                              </button>
                            )}

                            {!queueItem && !isHifocusIsapi && (
                              <button
                                type="button"
                                onClick={() => handleDownloadOne(rec)}
                                disabled={!nvrOnline}
                                className="inline-flex items-center gap-1.5 bg-surface-raised hover:bg-brand/10
                                           border border-line hover:border-brand/50
                                           text-muted-foreground hover:text-brand rounded-sm px-2.5 py-1
                                           text-[9px] font-bold uppercase tracking-widest transition-all"
                              >
                                <Download className="w-3 h-3" /> Download
                              </button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
