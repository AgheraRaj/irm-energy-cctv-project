import { useEffect, useRef, useState } from 'react';
import { useDroppable, useDraggable } from '@dnd-kit/core';

import type { Camera } from '../../types/camera';
import { useGridStore } from '../../store/useGridStore';
import { StreamPlayer } from '../streams/StreamPlayer';
import { Loader2, WifiOff, X, GripHorizontal } from 'lucide-react';
import { apiService } from '../../services/api';
import { USE_MOCKDATA } from '../../config';

import { formatDistanceToNow } from 'date-fns';

interface GridCellProps {
  index: number;
  channel: Camera | null;
}

export const GridCell = ({ index, channel }: GridCellProps) => {
  const { removeChannel, addChannel } = useGridStore();
  const resolveRetryCount = useRef(0);
  const resolveRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  
  const { isOver, setNodeRef: setDropRef } = useDroppable({
    id: `cell-${index}`,
    data: { index },
  });

  // Auto-resolve stream if missing URL
  useEffect(() => {
    if (channel && !channel.streamUrl && channel.isOnline !== false) {
      let cancelled = false;
      let controller: AbortController | null = null;
      if (resolveRetryTimer.current) {
        clearTimeout(resolveRetryTimer.current);
        resolveRetryTimer.current = null;
      }
      const scheduleRetry = () => {
        resolveRetryCount.current = Math.min(resolveRetryCount.current + 1, 5);
        const delayMs = Math.min(30_000, 2_000 * 2 ** (resolveRetryCount.current - 1));
        resolveRetryTimer.current = setTimeout(() => {
          resolveRetryTimer.current = null;
          const current = useGridStore.getState().activeChannels[index];
          if (!cancelled && current?.id === channel.id && current.isOnline !== false) {
            void resolve();
          }
        }, delayMs);
      };
      const markResolveFailed = (message: string) => {
        setResolveError(message);
        const current = useGridStore.getState().activeChannels[index];
        if (current?.id === channel.id && current.isOnline !== false) {
          addChannel({ ...current, status: 'no-signal', streamUrl: undefined }, index);
          scheduleRetry();
        }
      };
      const resolve = async () => {
        setResolveError(null);
        try {
          if (USE_MOCKDATA) {
            await new Promise(r => setTimeout(r, 1000));
            if (cancelled) return;
            const current = useGridStore.getState().activeChannels[index];
            if (!current || current.id !== channel.id || current.isOnline === false) return;
            resolveRetryCount.current = 0;
            addChannel({ ...current, status: 'online', streamUrl: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' }, index);
          } else {
            controller = new AbortController();
            const res = await apiService.streams.resolve(
              [{ nvrId: channel.nvrId, channel: channel.channel }],
              controller.signal,
            );
            if (cancelled) return;
            if (res.data?.[0]?.whepUrl) {
              const current = useGridStore.getState().activeChannels[index];
              if (!current || current.id !== channel.id || current.isOnline === false) return;
              resolveRetryCount.current = 0;
              addChannel({ ...current, status: 'online', streamUrl: res.data[0].whepUrl }, index);
            } else {
              markResolveFailed(res.data?.[0]?.error || 'The stream service returned no playback URL.');
            }
          }
        } catch (e) {
          if (cancelled) return;
          console.error('Auto-resolve failed:', e);
          const error = e as { message?: string; response?: { data?: { message?: string } } };
          markResolveFailed(error.response?.data?.message || error.message || 'Unable to contact the stream service.');
        }
      };
      resolve();
      return () => {
        cancelled = true;
        controller?.abort();
        if (resolveRetryTimer.current) clearTimeout(resolveRetryTimer.current);
        resolveRetryTimer.current = null;
      };
    }
    return;
  }, [channel?.id, channel?.streamUrl, channel?.isOnline, channel?.nvrId, channel?.channel, index, addChannel]);


  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    transform,
    isDragging,
  } = useDraggable({
    id: `draggable-cell-${index}`,
    data: { ...channel, fromIndex: index },
    disabled: !channel,
  });

  const cellRef = useRef<HTMLDivElement>(null);

  // Combined ref setter
  const setRefs = (element: HTMLDivElement | null) => {
    setDropRef(element);
    setDragRef(element);
    cellRef.current = element;
  };

  const style = transform ? {
    transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`,
    zIndex: isDragging ? 50 : undefined,
    opacity: isDragging ? 0.5 : 1,
  } : undefined;


  useEffect(() => {
    if (channel?.streamUrl) {
      console.log(`[GridCell] Cell ${index} has streamUrl: ${channel.streamUrl}`);
    } else if (channel) {
      console.log(`[GridCell] Cell ${index} waiting for streamUrl (status: ${channel.status})`);
    }
  }, [channel?.streamUrl, index]);

  if (!channel) {
    return (
      <div
        ref={setRefs}
        className={`w-full h-full border ${
          isOver ? 'border-brand bg-brand/5' : 'border-surface-elevated bg-surface'
        } flex items-center justify-center transition-colors relative group`}
      >
        <div className="text-center">
          <span className="font-mono text-faint text-xl block mb-2">{index + 1}</span>
          <span className="text-[10px] font-bold tracking-widest text-faint uppercase">EMPTY</span>
        </div>


      </div>
    );
  }

  const isOffline = !channel.isOnline;
  const isNoSignal = channel.status === 'no-signal';

  return (
    <div
      ref={setRefs}
      data-theme="dark"
      style={style}
      className={`w-full h-full border relative group ${
        isOver ? 'border-brand' : 'border-surface-elevated'
      } bg-black overflow-hidden flex items-center justify-center`}
    >
      {/* Overlay top bar */}
      <div className="absolute top-0 left-0 right-0 p-2 z-10 flex justify-between items-center bg-gradient-to-b from-black/80 to-transparent">
        <div className="flex items-start gap-2 min-w-0">
          {/* Drag Handle */}
          <div 
            {...attributes} 
            {...listeners} 
            className="cursor-grab active:cursor-grabbing p-0.5 hover:bg-white/10 rounded-sm text-faint group-hover:text-dim transition-colors"
          >
            <GripHorizontal className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono text-brand text-[10px] font-bold">CH{channel.channel.toString().padStart(2, '0')}</span>
              <span className="font-sans text-heading text-xs font-semibold truncate max-w-[150px] drop-shadow-md">{channel.name}</span>
            </div>
            {(channel.nvrName || channel.stationName || channel.geographicAreaName) && (
              <p className="mt-0.5 max-w-[260px] truncate font-mono text-[9px] text-heading/65 drop-shadow-md">
                {[channel.nvrName, channel.stationName, channel.geographicAreaName].filter(Boolean).join(' • ')}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-sm ${
            isOffline || isNoSignal ? 'bg-critical' :
            channel.status === 'warning' ? 'bg-warning' :
            channel.streamUrl ? 'bg-online' :
            'bg-online'
          } shadow-[0_0_8px_currentColor]`} />
          
          <button 
            onClick={() => removeChannel(index)}
            className="p-1 hover:bg-white/10 rounded-sm text-muted-foreground hover:text-heading transition-all opacity-0 group-hover:opacity-100"
            title="Clear channel"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {isOffline ? (
        <div className="flex flex-col items-center justify-center text-critical">
          <WifiOff className="w-8 h-8 mb-2 opacity-50" />
          <span className="text-[10px] font-bold tracking-widest uppercase">OFFLINE</span>
          {channel.lastSeenAt && (
            <span className="text-[9px] font-mono mt-1 opacity-70">
              Last seen: {formatDistanceToNow(new Date(channel.lastSeenAt))} ago
            </span>
          )}
        </div>
      ) : channel.streamUrl ? (
        <StreamPlayer streamUrl={channel.streamUrl} />
      ) : isNoSignal ? (
        <div className="flex flex-col items-center justify-center text-critical">
          <WifiOff className="w-8 h-8 mb-2 opacity-70" />
          <span className="text-[10px] font-bold tracking-widest uppercase">CONNECTION FAILED</span>
          {resolveError && (
            <span className="mt-1 max-w-[80%] text-center text-[9px] font-mono text-muted-foreground">
              {resolveError}
            </span>
          )}
          <span className="mt-1 text-[9px] font-mono text-muted-foreground">Retrying automatically</span>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center text-brand">
          <Loader2 className="w-8 h-8 mb-2 animate-spin" />
          <span className="text-[10px] font-bold tracking-widest uppercase">CONNECTING...</span>
        </div>
      )}
    </div>
  );
};
