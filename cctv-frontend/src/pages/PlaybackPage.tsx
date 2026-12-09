import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Film,
  MapPin,
  PanelLeft,
  Play,
  Search,
  X,
  Server,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { Topbar } from '../components/Topbar';
import { SectionLabel } from '../components/SectionLabel';
import { PlaybackVideoPlayer } from '../features/recordings/PlaybackVideoPlayer';
import { PlaybackTimeline } from '../features/recordings/PlaybackTimeline';
import {
  HIFOCUS_ISAPI_PROTOCOL,
  usePlaybackCameras,
  usePlaybackRecordings,
  useRecordingDays,
  type RecordingStream,
} from '../features/recordings/useRecordings';
import { buildNvrWebUrl, openNvrWebInterface as openNvrWebInterface_, useCanAccessNvrWeb } from '../features/recordings/nvrWeb';
import { NvrWebInfoPanel } from '../features/recordings/NvrWebInfoPanel';
import { useAllNVRs } from '../features/nvrs/useNVRs';
import { useSessionStore } from '../store/useSessionStore';
import { useDownloadStore } from '../store/useDownloadStore';
import type { PlaybackCamera, PlaybackRecording } from '../types/playback';
import type { NVRType } from '../types/nvr';

dayjs.extend(utc);

interface SelectedCamera {
  nvrId: string;
  channel: number;
  name: string;
  nvrType: NVRType;
  nvrStatus: 'online' | 'offline' | 'warning';
}

interface ActiveStream {
  // The URL of the backend /api/playback/stream endpoint.
  // Changing this URL causes the <video> to reload from the new position.
  streamUrl: string;

  // Where the CURRENTLY LOADED stream actually starts playing from — this is
  // whatever startTime was last passed to buildStreamUrl. Changes on every
  // seek. This is the origin for all "absolute position = this + video.currentTime"
  // math — using the segment start here instead (the old bug) makes the
  // displayed clock/playhead snap back to the segment's start on every seek,
  // even though the underlying ffmpeg stream is playing the correct footage.
  streamStartMs: number;

  // IMMUTABLE for as long as we're within the same recording segment — the
  // full window of the underlying recording. Used ONLY to clamp seek targets
  // and to scale the seekbar/timeline, never as a position origin.
  recordingStartMs: number;
  recordingEndMs: number;
  durationSeconds: number;

  // Kept for building new seek URLs
  nvrId: string;
  channel: number;
  nvrType: NVRType;
  recordingEndTime: string; // ISO
}

interface GroupedNvr { name: string; status: 'online' | 'offline'; cameras: PlaybackCamera[] }
interface GroupedStation { name: string; city: string; nvrs: Record<string, GroupedNvr> }

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');

// Build the stream URL — no API call, just query params
function buildStreamUrl(
  nvrId: string,
  channel: number,
  startTime: string,  // ISO — where to start streaming from
  endTime: string,    // ISO — end of the recording window
  _nvrType: NVRType,
  download = false,   // if true, backend sends Content-Disposition: attachment
): string {
  const params = new URLSearchParams({
    nvrId,
    channel: String(channel),
    startTime,
    endTime,
  });
  if (download) {
    params.set('download', 'true');
  }

  // Natively playing a video stream doesn't attach Axios interceptor headers,
  // so we must send the auth token via a query parameter.
  const { token } = useSessionStore.getState();
  if (token) {
    params.set('token', token);
  }

  return `${API_BASE_URL}/playback/stream?${params.toString()}`;
}

// A chunk counts as "not finished yet" if more than this much of it is still
// un-played when the video fires `ended`. The browser fires `ended` whenever
// the HTTP response terminates — including when the backend ffmpeg dies
// early (NVR stall → 10s RTSP timeout) — so `ended` alone can't be trusted
// as "chunk complete". The tolerance covers second-granularity truncation in
// NVR RTSP URLs (≤1s) plus the ~250ms gap between the last timeupdate and
// the ended event.
const PREMATURE_END_TOLERANCE_MS = 2000;

// Consecutive re-requests allowed for the same segment's remainder before we
// give up and advance anyway — guards against looping forever on a dead NVR
// playback slot.
const MAX_PREMATURE_END_RETRIES = 2;

export default function PlaybackPage() {
  const navigate = useNavigate();

  const [selectedCamera, setSelectedCamera] = useState<SelectedCamera | null>(null);
  const [selectedDate, setSelectedDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [activeStream, setActiveStream] = useState<ActiveStream | null>(null);
  const [currentAbsoluteMs, setCurrentAbsoluteMs] = useState<number | null>(null);
  const playbackElapsedSeconds = activeStream && currentAbsoluteMs !== null
    ? Math.max(0, (activeStream.streamStartMs - activeStream.recordingStartMs) / 1000 + (currentAbsoluteMs - activeStream.streamStartMs) / 1000)
    : null;
  const playbackDurationSeconds = activeStream
    ? Math.max(0, (activeStream.recordingEndMs - activeStream.recordingStartMs) / 1000)
    : null;
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [expandedStations, setExpandedStations] = useState<Record<string, boolean>>({});
  const [expandedNvrs, setExpandedNvrs] = useState<Record<string, boolean>>({});
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [stationQuery, setStationQuery] = useState('');

  // Play/pause + pending state
  const [isPlaying, setIsPlaying] = useState(false);
  const [isStreamPending, setIsStreamPending] = useState(false);

  const { isDownloading } = useDownloadStore();

  // Calendar dropdown state
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarYear, setCalendarYear] = useState(() => new Date().getFullYear());
  const [calendarMonth, setCalendarMonth] = useState(() => new Date().getMonth() + 1); // 1–12
  const calendarRef = useRef<HTMLDivElement>(null);

  // Last reported playback position (absolute ms). A ref, not state — it's
  // written on every timeupdate (~4×/s, must not re-render) and read inside
  // handleSegmentEnded, where state would be stale.
  const lastPositionRef = useRef<number>(0);
  // Consecutive premature-end retries for the segment identified by its
  // start ms. Keyed by segment so a seek/user jump to another segment
  // resets the budget without any explicit reset logic.
  const prematureEndRetriesRef = useRef<{ segmentStartMs: number | null; count: number }>({
    segmentStartMs: null,
    count: 0,
  });

  const { data: cameras, isLoading: isLoadingCameras } = usePlaybackCameras();
  // All NVRs (same cached ['nvrs'] query the Stations page uses) — so NVRs
  // without discovered cameras still show in the sidebar.
  const { data: allNvrs } = useAllNVRs();
  const liveSelectedNvr = cameras?.find((camera) => camera.nvrId === selectedCamera?.nvrId)?.nvr;
  const selectedNvrStatus = liveSelectedNvr?.status ?? selectedCamera?.nvrStatus;
  const selectedNvrOffline = selectedNvrStatus === 'offline';

  // New HiFocus (ISAPI) NVRs keep main- and sub-stream recordings separately,
  // so the user picks which one to list. Other NVRs: no selector, unchanged.
  const [recordingStream, setRecordingStream] = useState<RecordingStream>('main');
  const isHifocusIsapi = !!selectedCamera && !!cameras?.some(
    (camera) =>
      camera.nvrId === selectedCamera.nvrId &&
      camera.channel === selectedCamera.channel &&
      camera.protocol === HIFOCUS_ISAPI_PROTOCOL,
  );
  const streamParam: RecordingStream | undefined = isHifocusIsapi ? recordingStream : undefined;

  // New HiFocus (ISAPI) firmware can't stream recordings to our server (no
  // RTSP/ONVIF playback; only HiFocus's own plugin can). So for these NVRs,
  // playback opens the NVR's own web interface instead.
  // See nvrWeb.ts: one named tab per NVR; the user logs in there once and
  // later clicks only re-focus it (no reload, so it stays logged in).
  // Only ADMIN / SUPER_ADMIN may open the NVR web interface and see its login.
  const canAccessNvrWeb = useCanAccessNvrWeb();
  const nvrWebUrl = canAccessNvrWeb ? buildNvrWebUrl(liveSelectedNvr) : null;
  const selectedNvrId = selectedCamera?.nvrId ?? null;
  const openNvrWebInterface = useCallback(() => {
    if (!canAccessNvrWeb || !nvrWebUrl || !selectedNvrId) return;
    if (!openNvrWebInterface_(selectedNvrId, nvrWebUrl)) {
      toast.error('The browser blocked the NVR tab. Allow pop-ups for this site and try again.');
    }
  }, [canAccessNvrWeb, nvrWebUrl, selectedNvrId]);

  const { data: recordings, isLoading: isLoadingRecordings, error: recordingsError } = usePlaybackRecordings(
    selectedCamera?.nvrId ?? null,
    selectedCamera?.channel ?? null,
    selectedDate,
    !selectedNvrOffline,
    streamParam,
  );

  const { data: recordingDays, isLoading: isLoadingDays } = useRecordingDays(
    selectedCamera?.nvrId ?? null,
    selectedCamera?.channel ?? null,
    calendarYear,
    calendarMonth,
    !selectedNvrOffline,
    streamParam,
  );

  // Readable reason when the NVR recording search fails or times out.
  const recordingsErrorMessage = (() => {
    if (!recordingsError) return null;
    const e = recordingsError as { code?: string; message?: string; response?: { data?: { message?: string; error?: string } } };
    if (e.code === 'ECONNABORTED') return 'the NVR took too long to answer';
    return e.response?.data?.message || e.response?.data?.error || e.message || 'unknown error';
  })();

  function handleRecordingStreamChange(stream: RecordingStream) {
    if (stream === recordingStream) return;
    setRecordingStream(stream);
    // The segment list changes, so stop whatever was playing.
    setActiveStream(null);
    setCurrentAbsoluteMs(null);
    setIsPlaying(false);
    setIsStreamPending(false);
  }

  const groupedRecordings = useMemo(() => {
    if (!cameras) return {};
    const acc: Record<string, GroupedStation> = {};

    // NVRs that have no discovered cameras yet (e.g. never reachable) still
    // appear, so every station with an NVR is listed.
    for (const nvr of allNvrs ?? []) {
      const stationId = nvr.station?.id || 'unknown-station';
      acc[stationId] ??= {
        name: nvr.station?.name || 'Unknown Station',
        city: nvr.station?.city || 'Unknown Location',
        nvrs: {},
      };
      acc[stationId].nvrs[nvr.id] ??= {
        name: nvr.name || 'Unknown NVR',
        status: nvr.status?.toLowerCase() === 'online' ? 'online' : 'offline',
        cameras: [],
      };
    }

    for (const camera of cameras) {
      const stationId = camera.nvr?.station?.id || 'unknown-station';
      const nvrId = camera.nvr?.id || 'unknown-nvr';
      acc[stationId] ??= {
        name: camera.nvr?.station?.name || 'Unknown Station',
        city: camera.nvr?.station?.city || 'Unknown Location',
        nvrs: {},
      };
      acc[stationId].nvrs[nvrId] ??= { name: camera.nvr?.name || 'Unknown NVR', status: camera.nvr.status, cameras: [] };
      // Live status from the cameras list wins (kept fresh by socket events).
      acc[stationId].nvrs[nvrId].status = camera.nvr.status;
      acc[stationId].nvrs[nvrId].cameras.push(camera);
    }

    // Stable order: stations A→Z, cameras by channel.
    for (const station of Object.values(acc)) {
      for (const nvr of Object.values(station.nvrs)) nvr.cameras.sort((a, b) => a.channel - b.channel);
    }
    return Object.fromEntries(Object.entries(acc).sort(([, a], [, b]) => a.name.localeCompare(b.name)));
  }, [cameras, allNvrs]);

  // Sidebar station search — matches station name or city (case-insensitive).
  const filteredStations = useMemo(() => {
    const q = stationQuery.trim().toLowerCase();
    const entries = Object.entries(groupedRecordings);
    if (!q) return entries;
    return entries.filter(([, station]) =>
      `${station.name} ${station.city}`.toLowerCase().includes(q),
    );
  }, [groupedRecordings, stationQuery]);

  useEffect(() => {
    if (!selectedCamera || !liveSelectedNvr) return;
    setSelectedCamera((current) => current ? { ...current, nvrStatus: liveSelectedNvr.status } : current);
    if (liveSelectedNvr.status === 'offline') {
      setActiveStream(null);
      setCurrentAbsoluteMs(null);
      setIsPlaying(false);
      setIsStreamPending(false);
      setCalendarOpen(false);
    }
  }, [selectedCamera?.nvrId, liveSelectedNvr?.status]);

  // Unmount: nothing to clean up — the browser closes the HTTP connection
  // when the <video> unmounts, which kills ffmpeg on the backend automatically.

  function handleCameraSelect(camera: PlaybackCamera) {
    setSelectedCamera({
      nvrId: camera.nvrId,
      channel: camera.channel,
      name: camera.cameraName,
      nvrType: camera.nvr.type,
      nvrStatus: camera.nvr.status,
    });
    setActiveStream(null);
    setCurrentAbsoluteMs(null);
    setPlaybackSpeed(1);
    setIsPlaying(false);
    setIsStreamPending(false);
  }

  function handleDateChange(date: string) {
    // Stop and clear everything from the previous date so the new date starts
    // cleanly. The calendar backdrop prevents this from being accidentally
    // triggered by click-through to the video overlay (that was the old bug).
    setSelectedDate(date);
    setActiveStream(null);
    setCurrentAbsoluteMs(null);
    setIsPlaying(false);
    setIsStreamPending(false);
  }

  // Called when stream is ready (canPlay) — lifts the pending overlay
  const handleStreamReady = useCallback(() => {
    setIsStreamPending(false);
  }, []);

  // Record the live playback position for the premature-end check in
  // handleSegmentEnded (a ref — must not re-render at 4Hz) while keeping the
  // timeline's displayed position in state.
  const handleTimeUpdate = useCallback((absoluteMs: number) => {
    lastPositionRef.current = absoluteMs;
    setCurrentAbsoluteMs(absoluteMs);
  }, []);

  // Called by the player's custom seekbar when user drags to a new position
  const handleSeekbarJump = useCallback((absoluteMs: number) => {
    if (selectedNvrOffline) {
      toast.warning('Recordings cannot be played while this NVR is offline.');
      return;
    }
    if (isDownloading) {
      toast.warning('Cannot play or seek video while a download is in progress due to single RTSP connection limit.');
      return;
    }
    if (!activeStream || !selectedCamera) return;

    const clamped = Math.max(
      activeStream.recordingStartMs,
      Math.min(absoluteMs, activeStream.recordingEndMs),
    );

    // Build a new URL starting from the seek position — changing streamUrl
    // causes the <video key={streamUrl}> to remount and start from there.
    const newStreamUrl = buildStreamUrl(
      activeStream.nvrId,
      activeStream.channel,
      new Date(clamped).toISOString(),
      activeStream.recordingEndTime,
      activeStream.nvrType,
    );

    setIsStreamPending(true);
    setActiveStream(prev => prev ? { ...prev, streamUrl: newStreamUrl, streamStartMs: clamped } : prev);
    lastPositionRef.current = clamped;
    setCurrentAbsoluteMs(clamped);
  }, [activeStream, selectedCamera, isDownloading, selectedNvrOffline]);

  // Called by the bottom timeline when user clicks on a recording segment
  const handleTimelineJump = useCallback((absoluteMs: number) => {
    if (selectedNvrOffline) {
      toast.warning('Recordings cannot be played while this NVR is offline.');
      return;
    }
    if (isDownloading) {
      toast.warning('Cannot play or seek video while a download is in progress due to single RTSP connection limit.');
      return;
    }
    if (!recordings || !selectedCamera || recordings.length === 0) return;

    // New HiFocus (ISAPI) NVR: in-app playback is not possible — point the
    // user to the NVR's own Playback page, at the time they clicked.
    if (isHifocusIsapi) {
      const at = dayjs(absoluteMs).format('YYYY-MM-DD HH:mm:ss');
      const streamLabel = recordingStream === 'sub' ? '2nd Stream' : 'Main Stream';
      if (!canAccessNvrWeb) {
        // VIEWER: no NVR web access — tell them what to ask an admin for.
        toast.info('This recording can only be played by an administrator', {
          description: `Ask an admin to play Channel ${selectedCamera.channel} · ${at} (${streamLabel}) in the NVR web interface.`,
          duration: 10000,
        });
        return;
      }
      toast.info(`Play this recording in the NVR web interface`, {
        description: `Channel ${selectedCamera.channel} · ${at} · Use Playback in the NVR page (select ${streamLabel}).`,
        action: nvrWebUrl ? { label: 'Open NVR', onClick: openNvrWebInterface } : undefined,
        duration: 10000,
      });
      return;
    }

    // Find which recording segment contains this timestamp
    let targetRecording = recordings.find((r: PlaybackRecording) => {
      const start = new Date(r.startTime).getTime();
      let end = start + 5 * 60 * 1000;
      if (r.endTime) end = new Date(r.endTime).getTime();
      else if (r.durationSeconds) end = start + r.durationSeconds * 1000;
      return absoluteMs >= start && absoluteMs <= end;
    });

    // Fallback: if clicked outside an exact segment, find closest segment
    if (!targetRecording) {
      let minDiff = Infinity;
      recordings.forEach((r: PlaybackRecording) => {
        const start = new Date(r.startTime).getTime();
        let end = start + 5 * 60 * 1000;
        if (r.endTime) end = new Date(r.endTime).getTime();
        else if (r.durationSeconds) end = start + r.durationSeconds * 1000;
        const diff = Math.min(Math.abs(absoluteMs - start), Math.abs(absoluteMs - end));
        if (diff < minDiff) {
          minDiff = diff;
          targetRecording = r;
        }
      });
    }

    if (!targetRecording) return;

    // Resolve the end time of this recording segment
    let endTimeStr = targetRecording.endTime;
    if (!endTimeStr) {
      if (targetRecording.durationSeconds) {
        endTimeStr = new Date(
          new Date(targetRecording.startTime).getTime() + targetRecording.durationSeconds * 1000
        ).toISOString();
      } else {
        endTimeStr = new Date(
          new Date(targetRecording.startTime).getTime() + 5 * 60 * 1000
        ).toISOString();
      }
    }

    const recordingStartMs = new Date(targetRecording.startTime).getTime();
    const recordingEndMs = new Date(endTimeStr).getTime();
    const durationSeconds = Math.round((recordingEndMs - recordingStartMs) / 1000);
    const seekMs = Math.max(recordingStartMs, Math.min(absoluteMs, recordingEndMs));

    const streamUrl = buildStreamUrl(
      selectedCamera.nvrId,
      selectedCamera.channel,
      new Date(seekMs).toISOString(),  // start from seek point
      endTimeStr,
      selectedCamera.nvrType,
    );

    setIsStreamPending(true);
    setIsPlaying(true);
    setActiveStream({
      streamUrl,
      streamStartMs: seekMs, // ← actual seek point; where stream begins
      recordingStartMs,      // segment bounds — for clamping/scaling only, not a position origin
      recordingEndMs,
      durationSeconds,
      nvrId: selectedCamera.nvrId,
      channel: selectedCamera.channel,
      nvrType: selectedCamera.nvrType,
      recordingEndTime: endTimeStr,
    });
    lastPositionRef.current = seekMs;
    setCurrentAbsoluteMs(seekMs);
  }, [recordings, selectedCamera, isDownloading, selectedNvrOffline, isHifocusIsapi, recordingStream, canAccessNvrWeb, nvrWebUrl, openNvrWebInterface]);

  // Auto-advance: when the current segment ends, load the next one.
  //
  // The browser fires `ended` whenever the HTTP response terminates — which
  // also happens when the backend ffmpeg exits early (NVR stall → RTSP I/O
  // timeout, or a vendor URL ending the stream shy of the chunk's real end).
  // Unconditionally advancing on `ended` skipped the rest of the chunk.
  // Instead, verify against the last reported position: if a meaningful
  // portion of the chunk is still un-played, treat it as a premature stop
  // and re-request the REMAINDER of the same chunk; only advance to the next
  // chunk once this one genuinely completed (or retries ran out).
  const handleSegmentEnded = useCallback(() => {
    if (!recordings || !activeStream) return;

    const lastPos = Math.max(lastPositionRef.current, activeStream.streamStartMs);
    const remainingMs = activeStream.recordingEndMs - lastPos;
    const retries = prematureEndRetriesRef.current;
    const isSameSegment = retries.segmentStartMs === activeStream.recordingStartMs;
    const retryCount = isSameSegment ? retries.count : 0;

    if (remainingMs > PREMATURE_END_TOLERANCE_MS && retryCount < MAX_PREMATURE_END_RETRIES) {
      retries.segmentStartMs = activeStream.recordingStartMs;
      retries.count = retryCount + 1;
      console.warn(
        `[playback] segment ended early with ${Math.round(remainingMs / 1000)}s unplayed ` +
        `— resuming remainder (retry ${retries.count}/${MAX_PREMATURE_END_RETRIES})`
      );

      setIsStreamPending(true);
      setIsPlaying(true);
      setActiveStream(prev => prev ? {
        ...prev,
        streamUrl: buildStreamUrl(
          prev.nvrId,
          prev.channel,
          new Date(lastPos).toISOString(),
          prev.recordingEndTime,
          prev.nvrType,
        ),
        streamStartMs: lastPos,
      } : prev);
      lastPositionRef.current = lastPos;
      setCurrentAbsoluteMs(lastPos);
      return;
    }

    if (remainingMs > PREMATURE_END_TOLERANCE_MS) {
      toast.warning(
        `Recording chunk ended early with ${Math.round(remainingMs / 1000)}s unplayed ` +
        `after ${MAX_PREMATURE_END_RETRIES} retries — advancing to the next chunk.`
      );
    }

    // Chunk genuinely complete (or unrecoverable) — advance immediately.
    // Next = first recording starting after this segment's start, so a
    // refetched/changed recordings list can't silently stall playback
    // (the old exact-equality lookup returned -1 → playback just stopped).
    const sorted = [...recordings].sort(
      (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
    );
    const nextRecording = sorted.find(
      (r) => new Date(r.startTime).getTime() > activeStream.recordingStartMs
    ) ?? null;

    if (nextRecording) {
      // Start next segment from its beginning
      handleTimelineJump(new Date(nextRecording.startTime).getTime());
    } else {
      // No more segments — stop playback
      setIsPlaying(false);
    }
  }, [recordings, activeStream, handleTimelineJump]);

  // Toggle play/pause (called by timeline button and video overlay click)
  const handlePlayPause = useCallback(() => {
    setIsPlaying(p => !p);
  }, []);

  // Stop active playback if a background download starts
  useEffect(() => {
    if (isDownloading && activeStream) {
      setActiveStream(null);
      setCurrentAbsoluteMs(null);
      setIsPlaying(false);
      setIsStreamPending(false);
      toast.warning('Playback stopped because a download has started. Only one RTSP connection is supported at a time.');
    }
  }, [isDownloading, activeStream]);

  // Reset calendar to current month whenever the user picks a different camera
  useEffect(() => {
    if (selectedCamera) {
      const now = new Date();
      setCalendarYear(now.getFullYear());
      setCalendarMonth(now.getMonth() + 1);
    }
  }, [selectedCamera]);

  // Close calendar on Escape key
  useEffect(() => {
    if (!calendarOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setCalendarOpen(false);
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [calendarOpen]);

  const toggleStation = (id: string) =>
    setExpandedStations(prev => ({ ...prev, [id]: !prev[id] }));
  const toggleNvr = (id: string) =>
    setExpandedNvrs(prev => ({ ...prev, [id]: !prev[id] }));

  // Build a 7-column grid for the given month; null cells = empty padding
  function buildCalendarGrid(year: number, month: number): (number | null)[] {
    const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0 = Sun
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const cells: (number | null)[] = Array(firstDow).fill(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }

  const calendarGrid = buildCalendarGrid(calendarYear, calendarMonth);
  const todayStr = format(new Date(), 'yyyy-MM-dd');

  const now = new Date();
  const minYear = 2000;
  const maxYear = now.getFullYear();
  const maxMonth = now.getMonth() + 1;
  const canGoPrev = calendarYear > minYear || calendarMonth > 1;
  const canGoNext = calendarYear < maxYear || (calendarYear === maxYear && calendarMonth < maxMonth + 12);

  function navMonth(delta: number) {
    let m = calendarMonth + delta;
    let y = calendarYear;
    if (m < 1) { m = 12; y -= 1; }
    if (m > 12) { m = 1; y += 1; }
    if (y < minYear) return;
    setCalendarYear(y);
    setCalendarMonth(m);
  }

  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];

  return (
    <div className="h-screen w-full bg-canvas flex flex-col overflow-hidden font-sans">
      <Topbar />

      <div className="flex-1 flex overflow-hidden">

        {/* ── Sidebar ─────────────────────────────────────────────────────── */}
        <div className={`bg-surface border-r border-surface-elevated flex flex-col shrink-0 transition-all duration-300 ${sidebarCollapsed ? 'w-14' : 'w-80'
          }`}>
          <div className="p-4 border-b border-surface-elevated flex items-center justify-between gap-2">
            {!sidebarCollapsed ? (
              <>
                <button
                  onClick={() => navigate('/stations')}
                  className="flex items-center gap-2 text-muted-foreground hover:text-heading transition-colors group"
                >
                  <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform text-brand" />
                  <span className="text-xs font-bold uppercase tracking-widest">Back</span>
                </button>
                <button
                  onClick={() => setSidebarCollapsed(true)}
                  className="p-1 rounded-sm hover:bg-surface-raised text-muted-foreground hover:text-heading transition-colors"
                  title="Collapse Sidebar"
                >
                  <PanelLeft className="w-4 h-4" />
                </button>
              </>
            ) : (
              <div className="flex flex-col items-center gap-4 w-full">
                <button
                  onClick={() => setSidebarCollapsed(false)}
                  className="p-1 rounded-sm hover:bg-surface-raised text-muted-foreground hover:text-heading transition-colors"
                  title="Expand Sidebar"
                >
                  <PanelLeft className="w-4 h-4 rotate-180" />
                </button>
                <button
                  onClick={() => navigate('/stations')}
                  className="p-1 rounded-sm hover:bg-surface-raised text-muted-foreground hover:text-heading transition-colors"
                  title="Back"
                >
                  <ArrowLeft className="w-4 h-4 text-brand" />
                </button>
              </div>
            )}
          </div>

          {!sidebarCollapsed && (
            <>
              <SectionLabel>Playback Cameras</SectionLabel>

              {/* Station search */}
              <div className="px-3 pt-3">
                <div className="flex items-center gap-2 bg-canvas border border-line rounded-[2px] px-2 py-1.5 focus-within:border-brand/60 transition-colors">
                  <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <input
                    value={stationQuery}
                    onChange={(e) => setStationQuery(e.target.value)}
                    placeholder="Search station"
                    aria-label="Search station"
                    className="flex-1 min-w-0 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
                  />
                  {stationQuery && (
                    <button
                      type="button"
                      onClick={() => setStationQuery('')}
                      title="Clear search"
                      aria-label="Clear search"
                      className="p-0.5 rounded-[2px] text-muted-foreground hover:text-heading transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto no-scrollbar p-3 space-y-2">
                {isLoadingCameras ? (
                  <div className="flex items-center justify-center p-8">
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-brand" />
                  </div>
                ) : Object.keys(groupedRecordings).length === 0 ? (
                  <div className="text-center p-8">
                    <AlertCircle className="w-8 h-8 text-faint mx-auto mb-2" />
                    <p className="text-[10px] text-muted-foreground uppercase font-bold tracking-widest">No cameras available</p>
                  </div>
                ) : filteredStations.length === 0 ? (
                  <div className="text-center p-8">
                    <Search className="w-8 h-8 text-faint mx-auto mb-2" />
                    <p className="text-[10px] text-muted-foreground uppercase font-bold tracking-widest">No stations match &quot;{stationQuery.trim()}&quot;</p>
                  </div>
                ) : (
                  filteredStations.map(([stationId, station]) => (
                    <div key={stationId} className="space-y-1">
                      <button
                        onClick={() => toggleStation(stationId)}
                        className="w-full flex items-center justify-between p-2.5 rounded-sm bg-surface-raised border border-line hover:border-line-hover transition-all"
                      >
                        <div className="flex items-center gap-2">
                          <MapPin className="w-3.5 h-3.5 text-brand" />
                          <div className="text-left">
                            <span className="text-[11px] font-bold text-heading tracking-wider">{station.name}</span>
                            <p className="text-[10px] text-muted-foreground">{station.city}</p>
                          </div>
                        </div>
                        {expandedStations[stationId]
                          ? <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
                          : <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />}
                      </button>

                      {expandedStations[stationId] && (
                        <div className="ml-3 pl-3 border-l border-line space-y-1 py-1">
                          {Object.entries(station.nvrs).map(([nvrId, nvr]) => (
                            <div key={nvrId} className="space-y-1">
                              <button
                                onClick={() => toggleNvr(nvrId)}
                                className="w-full flex items-center justify-between p-2 rounded-sm bg-surface-raised/50 hover:bg-surface-raised transition-colors"
                              >
                                <div className="flex items-center gap-2">
                                  <Server className="w-3.5 h-3.5 text-brand" />
                                  <span className="text-[10px] font-bold text-foreground uppercase tracking-wide">{nvr.name}</span>
                                  <span className={`ml-1 rounded-sm px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider ${nvr.status === 'offline' ? 'bg-red-500/10 text-danger-text' : 'bg-emerald-500/10 text-success-text'}`}>
                                    {nvr.status}
                                  </span>
                                </div>
                                {expandedNvrs[nvrId]
                                  ? <ChevronDown className="w-3 h-3 text-muted-foreground" />
                                  : <ChevronRight className="w-3 h-3 text-muted-foreground" />}
                              </button>

                              {expandedNvrs[nvrId] && (
                                <div className="ml-2 space-y-1 py-1">
                                  {nvr.cameras.length === 0 && (
                                    <p className="px-2 py-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                                      No cameras discovered
                                    </p>
                                  )}
                                  {nvr.cameras.map((camera: PlaybackCamera) => {
                                    const isSelected =
                                      selectedCamera?.nvrId === camera.nvrId &&
                                      selectedCamera?.channel === camera.channel;
                                    return (
                                      <button
                                        key={`${camera.nvrId}-${camera.channel}`}
                                        onClick={() => handleCameraSelect(camera)}
                                        className={`w-full flex items-center gap-3 p-2 rounded-sm transition-all ${isSelected
                                            ? 'bg-brand/20 border border-brand/40'
                                            : 'hover:bg-surface-elevated border border-transparent'
                                          }`}
                                      >
                                        <Video className={`w-3.5 h-3.5 ${isSelected ? 'text-brand' : 'text-muted-foreground'}`} />
                                        <div className="flex flex-col items-start overflow-hidden text-left">
                                          <span className={`text-[11px] font-semibold truncate w-full ${isSelected ? 'text-heading' : 'text-muted-foreground'}`}>
                                            {camera.cameraName}
                                          </span>
                                          <span className="text-[9px] text-muted-foreground">CH{camera.channel}</span>
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        {/* ── Main content ─────────────────────────────────────────────────── */}
        <div className="flex-1 min-w-0 flex flex-col bg-canvas relative">
          {!selectedCamera ? (
            <div className="flex-1 flex flex-col items-center justify-center">
              <Film className="w-12 h-12 text-faint mb-4" />
              <h2 className="text-xl font-bold text-heading mb-2 tracking-tight uppercase">
                Select camera to begin playback
              </h2>
              <p className="text-muted-foreground text-xs font-bold uppercase tracking-widest opacity-50">
                Traverse stations and NVRs in the sidebar
              </p>
            </div>
          ) : (
            <>
              {/* Header */}
              <div className="h-16 border-b border-surface-elevated bg-surface flex items-center justify-between px-6 sticky top-0 z-30">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-sm bg-brand/10 border border-brand/20 flex items-center justify-center">
                    <Video className="w-5 h-5 text-brand" />
                  </div>
                  <div>
                    <h1 className="text-lg font-bold text-heading uppercase tracking-tight">{selectedCamera.name}</h1>
                    <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-widest">
                      CH{selectedCamera.channel.toString().padStart(2, '0')} - PLAYBACK MODE
                      {selectedCamera.nvrType === 'HIFOCUS' && (
                        <span className="ml-2 text-warning">· HiFocus</span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  {/* Main / Sub recording stream — new HiFocus (ISAPI) NVRs only */}
                  {!selectedNvrOffline && isHifocusIsapi && (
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
                            onClick={() => handleRecordingStreamChange(stream)}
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
                  )}

                  {/* Open the NVR's own web interface — new HiFocus (ISAPI) NVRs only */}
                  {!selectedNvrOffline && isHifocusIsapi && nvrWebUrl && (
                    <button
                      type="button"
                      onClick={openNvrWebInterface}
                      title={`Play recordings in the NVR web interface (${nvrWebUrl})`}
                      className="flex items-center gap-2 bg-surface-raised hover:bg-brand/10 border border-line hover:border-brand/50 rounded-sm px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-muted-foreground hover:text-brand transition-all"
                    >
                      <ExternalLink className="w-4 h-4 text-brand" />
                      <span>Open in NVR</span>
                    </button>
                  )}

                  {!selectedNvrOffline && <button
                    type="button"
                    disabled={selectedNvrOffline}
                    onClick={() => {
                      const meta = cameras?.find(
                        (c) =>
                          c.nvrId === selectedCamera.nvrId &&
                          c.channel === selectedCamera.channel,
                      );
                      const params = new URLSearchParams({
                        nvrId: selectedCamera.nvrId,
                        channel: String(selectedCamera.channel),
                        cameraName: selectedCamera.name,
                        nvrName: meta?.nvr.name ?? '',
                        stationName: meta?.nvr.station?.name ?? '',
                        nvrType: selectedCamera.nvrType,
                      });
                      // Keep the chosen Main/Sub stream on the download page (new HiFocus only)
                      if (isHifocusIsapi) params.set('stream', recordingStream);
                      navigate(`/playback/download?${params.toString()}`);
                    }}
                    title={selectedNvrOffline ? 'NVR is offline' : undefined}
                    className="flex items-center gap-2 bg-surface-raised hover:bg-brand/10 border border-line hover:border-brand/50 rounded-sm px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-muted-foreground hover:text-brand transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Download className="w-4 h-4 text-brand" />
                    <span>Download Manager</span>
                  </button>}

                  {/* Custom calendar date picker */}
                  {!selectedNvrOffline && <div className="relative" ref={calendarRef}>
                    {/* Trigger button */}
                    <button
                      type="button"
                      onClick={() => {
                        if (!calendarOpen) {
                          const [y, m] = selectedDate.split('-').map(Number);
                          if (y && m) {
                            setCalendarYear(y);
                            setCalendarMonth(m);
                          }
                        }
                        setCalendarOpen(o => !o);
                      }}
                      className="flex items-center gap-2 bg-surface-raised border border-line rounded-sm px-3 py-1.5
                                 text-heading hover:border-line-hover transition-colors"
                    >
                      <Calendar className="w-4 h-4 text-brand shrink-0" />
                      <span className="font-mono text-sm font-bold uppercase tracking-wider">{selectedDate}</span>
                    </button>

                    {/* Dropdown panel */}
                    {calendarOpen && (
                      <>
                        {/* Fixed backdrop to prevent clicks outside from triggering video overlay / timeline buttons */}
                        <div
                          className="fixed inset-0 z-40 bg-transparent"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCalendarOpen(false);
                          }}
                        />
                        <div
                          className="absolute right-0 top-full mt-1 z-50
                                   bg-surface border border-surface-elevated rounded-sm shadow-xl"
                          style={{ minWidth: 280 }}
                          onClick={(e) => e.stopPropagation()}
                        >

                          {/* Month navigation */}
                          <div className="flex items-center justify-between px-3 py-2.5 border-b border-surface-elevated">
                            <button
                              type="button"
                              disabled={!canGoPrev}
                              onClick={(e) => {
                                e.stopPropagation();
                                navMonth(-1);
                              }}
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
                              onClick={(e) => {
                                e.stopPropagation();
                                navMonth(1);
                              }}
                              className="w-7 h-7 flex items-center justify-center rounded-sm
                                       text-muted-foreground hover:text-heading hover:bg-surface-elevated
                                       disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                            >
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          </div>

                          {/* Day-of-week header */}
                          <div className="grid grid-cols-7 px-2 pt-2 pb-1">
                            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => (
                              <div key={d} className="flex items-center justify-center"
                                style={{ height: 24 }}>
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
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDateChange(dateStr);
                                    setCalendarOpen(false);
                                  }}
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
                      </>
                    )}
                  </div>}
                </div>
              </div>

              {/* Player + Timeline wrapper — stream-pending overlay applied here */}
              <div className="flex-1 min-h-0 flex flex-col relative">

                {/* Stream-pending overlay — blocks all interaction while new stream is loading */}
                {isStreamPending && (
                  <div className="absolute inset-0 z-50 bg-black/30 flex items-center justify-center cursor-wait">
                    <div className="flex items-center gap-3 bg-surface/90 border border-brand/30 rounded-sm px-5 py-3">
                      <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-t-2 border-brand" />
                      <span className="text-[11px] font-bold uppercase tracking-widest text-brand">
                        Loading stream…
                      </span>
                    </div>
                  </div>
                )}

                {/* Player */}
                {selectedNvrOffline ? (
                  <div data-theme="dark" className="flex-1 min-h-0 bg-black flex items-center justify-center">
                    <div className="text-center px-6">
                      <Server className="w-10 h-10 text-danger-text mx-auto mb-4" />
                      <p className="text-danger-text-soft text-sm font-bold uppercase tracking-wider">NVR is Offline — Recordings are unavailable.</p>
                    </div>
                  </div>
                ) : <div data-theme="dark" className="flex-1 min-h-0 h-0 bg-black flex items-center justify-center relative">
                  {activeStream ? (
                    <PlaybackVideoPlayer
                      key={activeStream.streamUrl}
                      streamUrl={activeStream.streamUrl}
                      streamStartMs={activeStream.streamStartMs}
                      segmentStartMs={activeStream.recordingStartMs}
                      segmentEndMs={activeStream.recordingEndMs}
                      durationSeconds={activeStream.durationSeconds}
                      playbackSpeed={playbackSpeed}
                      isPlaying={isPlaying}
                      isHiFocus={selectedCamera.nvrType === 'HIFOCUS'}
                      onPlayPause={handlePlayPause}
                      onSeekToAbsolute={handleSeekbarJump}
                      onTimeUpdate={handleTimeUpdate}
                      onStreamReady={handleStreamReady}
                      onEnded={handleSegmentEnded}
                    />
                  ) : isHifocusIsapi ? (
                    /* New HiFocus (ISAPI) NVR — explain how to play/download in the NVR web interface */
                    <NvrWebInfoPanel
                      nvrId={selectedCamera.nvrId}
                      canAccessNvr={canAccessNvrWeb}
                      channel={selectedCamera.channel}
                      cameraName={selectedCamera.name}
                      date={selectedDate}
                      stream={recordingStream}
                      onOpenNvr={nvrWebUrl ? openNvrWebInterface : undefined}
                    />
                  ) : (
                    <div className="text-center">
                      <Play className="w-12 h-12 text-brand mb-4 mx-auto" />
                      <p className="text-muted-foreground text-xs font-bold uppercase tracking-widest">
                        Select footage or time to start playback
                      </p>
                    </div>
                  )}
                </div>}

                {/* Timeline */}
                {!selectedNvrOffline && <PlaybackTimeline
                  dateStr={selectedDate}
                  recordings={recordings || []}
                  currentAbsoluteMs={currentAbsoluteMs}
                  playbackElapsedSeconds={playbackElapsedSeconds}
                  playbackDurationSeconds={playbackDurationSeconds}
                  onSeek={handleTimelineJump}
                  isLoading={isLoadingRecordings}
                  errorMessage={recordingsErrorMessage}
                  className="h-32 shrink-0"
                  isPlaying={isPlaying}
                  isHiFocus={selectedCamera.nvrType === 'HIFOCUS'}
                  isHikvision={selectedCamera.nvrType === 'HIKVISION'}
                  hasStarted={Boolean(activeStream)}
                  onPlayPause={handlePlayPause}
                />}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
