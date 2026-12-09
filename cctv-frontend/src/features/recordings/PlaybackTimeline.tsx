import { useRef, useState, useEffect, useLayoutEffect, type MouseEvent as ReactMouseEvent, useMemo } from 'react';
import { Pause, Play } from 'lucide-react';
import dayjs from 'dayjs';
import type { PlaybackRecording } from '../../types/playback';

function getRecordingEndTime(recording: PlaybackRecording) {
  if (recording.endTime) return recording.endTime;
  if (recording.durationSeconds) {
    return new Date(new Date(recording.startTime).getTime() + recording.durationSeconds * 1000).toISOString();
  }
  return null;
}

function formatDuration(seconds: number): string {
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const remainingSeconds = wholeSeconds % 60;
  return [hours, minutes, remainingSeconds].map(value => String(value).padStart(2, '0')).join(':');
}
interface PlaybackTimelineProps {
  dateStr: string; // YYYY-MM-DD
  recordings: PlaybackRecording[];
  currentAbsoluteMs?: number | null;
  playbackElapsedSeconds?: number | null;
  playbackDurationSeconds?: number | null;
  onSeek: (absoluteMs: number) => void;
  isLoading?: boolean;
  /** Recording search failed — shown instead of "No recordings". */
  errorMessage?: string | null;
  className?: string;

  // Play/pause integration
  isPlaying: boolean;
  isHiFocus?: boolean;
  isHikvision?: boolean;
  hasStarted: boolean;   // true once the user has clicked play for the first time (resets on camera/date change)
  onPlayPause: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 1000;
const SECONDS_PER_DAY = 86400;

export function PlaybackTimeline({
  dateStr,
  recordings,
  currentAbsoluteMs,
  playbackElapsedSeconds,
  playbackDurationSeconds,
  onSeek,
  isLoading = false,
  errorMessage = null,
  className,
  isPlaying,
  isHiFocus: _isHiFocus = false,
  isHikvision = false,
  hasStarted,
  onPlayPause,
}: PlaybackTimelineProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pendingZoomAnchorRef = useRef<{ pointerX: number; timeRatio: number } | null>(null);

  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  const [isDragging, setIsDragging] = useState(false);
  const [startX, setStartX] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [dragged, setDragged] = useState(false);
  const [hoverAbsoluteMs, setHoverAbsoluteMs] = useState<number | null>(null);

  // Keep the time under the pointer fixed while zooming the timeline.
  useEffect(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();

      const rect = container.getBoundingClientRect();
      const pointerX = Math.min(container.clientWidth, Math.max(0, e.clientX - rect.left));
      const contentWidthBefore = content.getBoundingClientRect().width;
      if (contentWidthBefore <= 0) return;

      const timeRatio = (container.scrollLeft + pointerX) / contentWidthBefore;
      const deltaScale = e.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? container.clientHeight
          : 1;
      const zoomFactor = Math.exp(-(e.deltaY * deltaScale) / 700);
      const currentZoom = zoomRef.current;
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, currentZoom * zoomFactor));
      if (nextZoom === currentZoom) return;

      pendingZoomAnchorRef.current = { pointerX, timeRatio };
      zoomRef.current = nextZoom;
      setZoom(nextZoom);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [zoom]);

  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    const container = containerRef.current;
    const content = contentRef.current;
    if (!anchor || !container || !content) return;

    // Apply the scroll adjustment after React has committed the new content
    // width, keeping the time under the pointer at the same viewport x.
    const targetScrollLeft = anchor.timeRatio * content.getBoundingClientRect().width - anchor.pointerX;
    const maxScrollLeft = container.scrollWidth - container.clientWidth;
    container.scrollLeft = Math.min(maxScrollLeft, Math.max(0, targetScrollLeft));
    pendingZoomAnchorRef.current = null;
  }, [zoom]);

function getDayStartMs(dateStr: string, useUtcClock: boolean): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return useUtcClock
    ? Date.UTC(y, m - 1, d)
    : new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

function getAxisDayString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function getAxisTime(ms: number, useUtcClock: boolean): string {
  return useUtcClock
    ? new Date(ms).toISOString().slice(11, 19)
    : dayjs(ms).local().format('HH:mm:ss');
}

function getNowOnAxis(dateStr: string, useUtcClock: boolean): number {
  if (!useUtcClock) return new Date().getTime();
  const [year, month, day] = dateStr.split('-').map(Number);
  const now = new Date();
  return Date.UTC(year, month - 1, day, now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
}
  const handleMouseDown = (e: ReactMouseEvent) => {
    if (!containerRef.current) return;
    setIsDragging(true);
    setDragged(false);
    setStartX(e.pageX - containerRef.current.offsetLeft);
    setScrollLeft(containerRef.current.scrollLeft);
  };

  const handleMouseUp = (e: ReactMouseEvent) => {
    setIsDragging(false);
    if (!dragged && containerRef.current && contentRef.current) {
      const rect = contentRef.current.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const percentage = clickX / contentRef.current.clientWidth;

      const dayStartMs = getDayStartMs(dateStr, isHikvision);
      const absoluteMs = dayStartMs + percentage * SECONDS_PER_DAY * 1000;
      onSeek(absoluteMs);
    }
  };

  const handleMouseMove = (e: ReactMouseEvent) => {
    if (contentRef.current) {
      const rect = contentRef.current.getBoundingClientRect();
      const hoverX = e.clientX - rect.left;
      const percentage = hoverX / contentRef.current.clientWidth;
      const dayStartMs = getDayStartMs(dateStr, isHikvision);
      setHoverAbsoluteMs(dayStartMs + percentage * SECONDS_PER_DAY * 1000);
    }

    if (!isDragging || !containerRef.current) return;
    e.preventDefault();
    setDragged(true);
    const x = e.pageX - containerRef.current.offsetLeft;
    const walk = (x - startX) * 1.5;
    containerRef.current.scrollLeft = scrollLeft - walk;
  };

  const handleMouseLeave = () => {
    setIsDragging(false);
    setHoverAbsoluteMs(null);
  };

  const ticks = useMemo(() => {
    const t = [];
    const numHours = 24;
    for (let i = 0; i <= numHours; i++) {
      const label = `${i.toString().padStart(2, '0')}:00`;
      const halfLabel = zoom > 15 ? `${i.toString().padStart(2, '0')}:30` : '';

      t.push({ type: 'hour', percent: (i / 24) * 100, label });
      if (zoom > 5 && i < 24) {
        t.push({ type: 'half', percent: ((i + 0.5) / 24) * 100, label: halfLabel });
      }
      if (zoom > 15 && i < 24) {
        t.push({ type: 'quarter', percent: ((i + 0.25) / 24) * 100, label: '' });
        t.push({ type: 'quarter', percent: ((i + 0.75) / 24) * 100, label: '' });
      }
      if (zoom > 40 && i < 24) {
        for (let m = 1; m < 60; m++) {
          if (m !== 15 && m !== 30 && m !== 45) {
            t.push({ type: 'minute', percent: ((i + m / 60) / 24) * 100, label: zoom > 100 && m % 5 === 0 ? `${m}m` : '' });
          }
        }
      }
    }
    return t;
  }, [zoom]);

  const playingDateStr = useMemo(() => {
    if (!currentAbsoluteMs) return null;
    return isHikvision
      ? getAxisDayString(currentAbsoluteMs)
      : dayjs(currentAbsoluteMs).local().format('YYYY-MM-DD');
  }, [currentAbsoluteMs, isHikvision]);

  const isCurrentDate = playingDateStr === dateStr;

  let currentPipePercent: number | null = null;
  if (currentAbsoluteMs !== null && currentAbsoluteMs !== undefined) {
    const dayStartMs = getDayStartMs(dateStr, isHikvision);
    const rawPercent = ((currentAbsoluteMs - dayStartMs) / (SECONDS_PER_DAY * 1000)) * 100;
    currentPipePercent = Math.min(100, Math.max(0, rawPercent));
  }

  let hoverPipePercent = null;
  if (hoverAbsoluteMs) {
    const dayStartMs = getDayStartMs(dateStr, isHikvision);
    hoverPipePercent = ((hoverAbsoluteMs - dayStartMs) / (SECONDS_PER_DAY * 1000)) * 100;
  }

  const isToday = dateStr === dayjs().format('YYYY-MM-DD');

  let nowPipePercent: number | null = null;
  if (isToday) {
    const nowMs = getNowOnAxis(dateStr, isHikvision);
    const dayStartMs = getDayStartMs(dateStr, isHikvision);
    nowPipePercent = ((nowMs - dayStartMs) / (SECONDS_PER_DAY * 1000)) * 100;
  }

  const formatTime = (ms: number) => {
    return getAxisTime(ms, isHikvision);
  };

  // Play/Pause button handler
  function handlePlayPauseClick() {
    if (!hasStarted) {
      // First click after a date change — seek to the first recording of the viewed date.
      // If there are no recordings on this date, do nothing.
      if (recordings && recordings.length > 0) {
        const sorted = [...recordings].sort(
          (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
        );
        onSeek(new Date(sorted[0].startTime).getTime());
      }
      return;
    }
    onPlayPause();
  }

  const noRecordings = !isLoading && (!recordings || recordings.length === 0);

  return (
    <div className={`w-full overflow-hidden bg-canvas-sunken border-t border-surface-elevated select-none flex flex-col ${className}`}>
      <div className="px-4 py-1.5 flex items-center justify-between border-b border-surface-elevated bg-surface">
        <div className="flex items-center gap-2">
          {playbackElapsedSeconds !== null && playbackElapsedSeconds !== undefined && playbackDurationSeconds !== null && playbackDurationSeconds !== undefined && (
            <span className="font-mono text-[10px] font-semibold tracking-wide text-muted-foreground" aria-label="Elapsed playback time / total recording duration">
              {formatDuration(playbackElapsedSeconds)} / {formatDuration(playbackDurationSeconds)}
            </span>
          )}
          {playingDateStr && !isCurrentDate && (
            <span className="text-[9px] font-mono font-bold text-warning bg-warning/10 border border-warning/30 px-1.5 py-0.5 rounded-sm">
              Playing footage from {playingDateStr}
            </span>
          )}
        </div>
        <span className="text-[9px] font-mono text-subtle uppercase">Scroll to zoom • Click to jump to time</span>
      </div>
      <div className="flex flex-row flex-1 overflow-hidden">
        {/* Play/Pause Button */}
        <div className="flex items-center justify-center px-4 border-r border-surface-elevated bg-canvas">
          <button
            onClick={handlePlayPauseClick}
            disabled={noRecordings}
            className={[
              'w-10 h-10 rounded-full flex items-center justify-center transition-colors',
              noRecordings
                ? 'bg-line cursor-not-allowed opacity-40'
                : 'bg-brand hover:bg-brand-hover shadow-[0_0_10px_rgba(37,99,235,0.4)] cursor-pointer',
            ].join(' ')}
            title={
              noRecordings
                ? 'No recordings for this date'
                : !hasStarted
                  ? 'Start playback from beginning'
                  : isPlaying
                    ? 'Pause'
                    : 'Play'
            }
          >
            {isPlaying
              ? <Pause className="w-4 h-4 text-white" fill="currentColor" />
              : <Play className="w-4 h-4 text-white ml-0.5" fill="currentColor" />}
          </button>
        </div>

        <div
          ref={containerRef}
          className="flex-1 overflow-x-auto overflow-y-hidden scrollbar-hide cursor-grab active:cursor-grabbing relative"
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
        >
          <div
            ref={contentRef}
            className="h-full relative transition-none"
            style={{ width: `${zoom * 100}%` }}
          >
            {/* Ticks Container */}
            <div className="absolute inset-x-0 top-0 h-6 border-b border-surface-elevated pointer-events-none">
              {ticks.map((tick, i) => (
                <div
                  key={i}
                  className="absolute top-0 h-full"
                  style={{ left: `${tick.percent}%` }}
                >
                  <div className={`absolute top-0 left-0 w-px bg-line-hover -translate-x-1/2 ${tick.type === 'hour' ? 'h-3' : tick.type === 'half' ? 'h-2' : 'h-1'}`} />
                  {tick.label && (
                    <span
                      className="absolute top-3 text-[9px] font-mono text-muted-foreground mt-0.5 leading-none bg-canvas-sunken px-0.5 z-10 whitespace-nowrap"
                      style={{
                        transform: tick.percent === 0 ? 'translateX(0)' : tick.percent >= 99.9 ? 'translateX(-100%)' : 'translateX(-50%)'
                      }}
                    >
                      {tick.label}
                    </span>
                  )}
                </div>
              ))}
            </div>

            {/* Timeline Track */}
            <div className="absolute inset-x-0 top-8 bottom-3 bg-surface rounded-sm pointer-events-none mx-0.5 border border-surface-elevated">
              {!isLoading && recordings?.map((recording, index) => {
                const endTime = getRecordingEndTime(recording);
                if (!endTime) return null;

                const dayStartMs = getDayStartMs(dateStr, isHikvision);
                const startMs = new Date(recording.startTime).getTime();
                const endMs = new Date(endTime).getTime();

                const left = ((startMs - dayStartMs) / (SECONDS_PER_DAY * 1000)) * 100;
                const width = ((endMs - startMs) / (SECONDS_PER_DAY * 1000)) * 100;

                if (left + width < 0 || left > 100) return null;

                return (
                  <div
                    key={`rec-${recording.startTime}-${index}`}
                    className="absolute top-0 h-full bg-recording border-x border-brand/80 shadow-[0_0_10px_rgba(37,99,235,0.2)]"
                    style={{ left: `${Math.max(0, left)}%`, width: `${Math.max(width, 0.05)}%` }}
                  />
                );
              })}
              {!isLoading && noRecordings && (
                <div className="absolute inset-0 flex items-center justify-center px-4">
                  {errorMessage ? (
                    <span className="text-[9px] font-bold uppercase tracking-widest text-danger-text truncate" title={errorMessage}>
                      Could not load recordings — {errorMessage}
                    </span>
                  ) : (
                    <span className="text-[9px] font-bold uppercase tracking-widest text-faint">
                      No recordings available for this date
                    </span>
                  )}
                </div>
              )}
              {isLoading && (
                <div className="absolute inset-0 flex items-center justify-center bg-overlay backdrop-blur-sm">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-heading animate-pulse">
                    Loading timeline…
                  </span>
                </div>
              )}
            </div>

            {/* Now Marker (for Today's Recordings) */}
            {nowPipePercent !== null && nowPipePercent >= 0 && nowPipePercent <= 100 && (
              <div
                className="absolute top-8 bottom-3 w-px border-r border-dashed border-cyan z-20 pointer-events-none mx-0.5"
                style={{ left: `${nowPipePercent}%` }}
                title="Current Time (Now)"
              >
                <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-cyan text-[8px] font-mono font-bold text-black px-1 rounded-[2px] leading-tight">
                  NOW
                </div>
              </div>
            )}

            {/* Active Playhead */}
            {currentPipePercent !== null && (
              <div
                className="absolute top-8 bottom-3 w-0.5 bg-red-500 z-30 shadow-[0_0_8px_rgba(239,68,68,0.8)] pointer-events-none mx-0.5"
                style={{ left: `${currentPipePercent}%` }}
              />
            )}

            {/* Hover Playhead */}
            {hoverPipePercent !== null && (
              <div
                className="absolute top-0 bottom-3 w-px bg-heading/50 z-20 pointer-events-none flex flex-col items-center mx-0.5"
                style={{ left: `${hoverPipePercent}%`, transform: 'translateX(-50%)' }}
              >
                <div className="px-1.5 py-0.5 mt-1 bg-surface-raised border border-line rounded-[2px] text-heading text-[9px] font-mono whitespace-nowrap shadow-md">
                  {formatTime(hoverAbsoluteMs!)}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      <style dangerouslySetInnerHTML={{
        __html: `
        .scrollbar-hide::-webkit-scrollbar { display: none; }
        .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
      `}} />
    </div>
  );
}
