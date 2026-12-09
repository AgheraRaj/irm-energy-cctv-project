import { useMemo, useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { ChevronDown, ChevronRight, GripVertical, Loader2, MapPin, Search, Server, Video } from 'lucide-react';
import { usePlaybackCameras } from '../recordings/useRecordings';
import { useGridStore } from '../../store/useGridStore';
import { addCameraToNextCell, playbackCameraToCamera } from './gridPlacement';
import type { PlaybackCamera } from '../../types/playback';

/**
 * Cameras from ALL stations, grouped Station → NVR → camera, for building a
 * custom grid. Click a camera to put it in the next empty cell (the grid grows
 * to the next layout when full), or drag it onto a specific cell.
 *
 * Offline cameras can be added too: the cell shows OFFLINE and starts the
 * stream by itself when the camera comes back (socket status updates).
 */

interface StationGroup {
  name: string;
  city: string;
  nvrs: Record<string, { name: string; status: 'online' | 'offline'; cameras: PlaybackCamera[] }>;
}

export function CameraPicker({ onGridFull }: { onGridFull?: () => void }) {
  const { data: cameras, isLoading } = usePlaybackCameras();
  const activeChannels = useGridStore((s) => s.activeChannels);
  const [query, setQuery] = useState('');
  const [openStations, setOpenStations] = useState<Record<string, boolean>>({});

  const inGrid = useMemo(() => new Set(activeChannels.filter(Boolean).map((c) => c!.id)), [activeChannels]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: Record<string, StationGroup> = {};
    for (const cam of cameras ?? []) {
      const station = cam.nvr.station;
      const haystack = `${cam.cameraName} ${cam.nvr.name} ${station?.name ?? ''} ${station?.city ?? ''} ch${cam.channel}`.toLowerCase();
      if (q && !haystack.includes(q)) continue;

      const sid = station?.id ?? 'unknown';
      out[sid] ??= { name: station?.name ?? 'Unknown Station', city: station?.city ?? '', nvrs: {} };
      out[sid].nvrs[cam.nvrId] ??= { name: cam.nvr.name, status: cam.nvr.status, cameras: [] };
      out[sid].nvrs[cam.nvrId].cameras.push(cam);
    }
    for (const s of Object.values(out)) {
      for (const n of Object.values(s.nvrs)) n.cameras.sort((a, b) => a.channel - b.channel);
    }
    return Object.entries(out).sort(([, a], [, b]) => a.name.localeCompare(b.name));
  }, [cameras, query]);

  const searching = query.trim().length > 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 pb-2">
        <div className="flex items-center gap-2 bg-canvas border border-line rounded-[2px] px-2 py-1.5 focus-within:border-brand/60">
          <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search camera, NVR or station"
            aria-label="Search cameras"
            className="flex-1 min-w-0 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
          />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-3 pb-3 space-y-1.5">
        {isLoading ? (
          <div className="flex justify-center p-4">
            <Loader2 className="w-4 h-4 animate-spin text-brand" />
          </div>
        ) : groups.length === 0 ? (
          <p className="text-center text-[10px] font-bold uppercase tracking-widest text-muted-foreground p-4">
            {searching ? 'No cameras match your search' : 'No cameras available'}
          </p>
        ) : (
          groups.map(([sid, station]) => {
            const open = searching || openStations[sid];
            return (
              <div key={sid} className="space-y-1">
                <button
                  type="button"
                  onClick={() => setOpenStations((o) => ({ ...o, [sid]: !o[sid] }))}
                  className="w-full flex items-center justify-between p-2 rounded-[2px] bg-surface-raised border border-line hover:border-line-hover transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <MapPin className="w-3.5 h-3.5 text-brand shrink-0" />
                    <div className="text-left min-w-0">
                      <p className="text-[11px] font-bold text-heading truncate">{station.name}</p>
                      {station.city && <p className="text-[10px] text-muted-foreground truncate">{station.city}</p>}
                    </div>
                  </div>
                  {open ? <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />}
                </button>

                {open && (
                  <div className="ml-2 pl-2 border-l border-line space-y-1">
                    {Object.entries(station.nvrs).map(([nid, nvr]) => (
                      <div key={nid}>
                        <div className="flex items-center gap-1.5 px-1 py-1">
                          <Server className="w-3 h-3 text-brand" />
                          <span className="text-[10px] font-bold uppercase tracking-wide text-foreground truncate">{nvr.name}</span>
                          <span className={`ml-auto rounded-[2px] px-1 py-0.5 text-[8px] font-bold uppercase tracking-wider ${nvr.status === 'offline' ? 'bg-red-500/10 text-danger-text' : 'bg-emerald-500/10 text-success-text'}`}>
                            {nvr.status}
                          </span>
                        </div>
                        <div className="flex flex-col gap-[1px] bg-surface-elevated">
                          {nvr.cameras.map((cam) => (
                            <PickerRow key={cam.cameraId} cam={cam} inGrid={inGrid.has(cam.cameraId)} onGridFull={onGridFull} />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function PickerRow({ cam, inGrid, onGridFull }: { cam: PlaybackCamera; inGrid: boolean; onGridFull?: () => void }) {
  const camera = playbackCameraToCamera(cam);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `picker-${cam.cameraId}`,
    data: camera,
    disabled: inGrid,
  });

  const handleClick = () => {
    if (inGrid) return;
    if (!addCameraToNextCell(camera)) onGridFull?.();
  };

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={handleClick}
      title={inGrid ? 'Already in this grid' : 'Click to add, or drag onto a cell'}
      className={`flex items-center justify-between px-2 py-1.5 bg-surface transition-colors
        ${inGrid ? 'opacity-50 cursor-not-allowed' : 'hover:bg-surface-elevated cursor-pointer'}
        ${isDragging ? 'opacity-30 border border-brand relative z-10' : ''}`}
    >
      <div className="flex items-center min-w-0">
        <GripVertical className={`w-3.5 h-3.5 mr-1.5 shrink-0 ${inGrid ? 'text-transparent' : 'text-faint'}`} />
        <span className="font-mono text-[10px] text-muted-foreground w-6 shrink-0">{cam.channel.toString().padStart(2, '0')}</span>
        <div className="min-w-0">
          <p className="text-xs text-foreground truncate">{cam.cameraName}</p>
          <div className="flex items-center mt-0.5">
            <span className={`w-1.5 h-1.5 rounded-sm mr-1.5 ${camera.isOnline ? 'bg-online' : 'bg-critical'}`} />
            <span className="text-[9px] font-mono text-muted-foreground uppercase">{camera.isOnline ? 'online' : 'offline'}</span>
          </div>
        </div>
      </div>
      {inGrid ? (
        <span className="text-[8px] font-bold bg-brand/20 text-brand px-1 py-0.5 rounded-[1px] border border-brand/30 shrink-0">IN GRID</span>
      ) : (
        <Video className={`w-3.5 h-3.5 shrink-0 ${camera.isOnline ? 'text-online/70' : 'text-muted-foreground/50'}`} />
      )}
    </div>
  );
}
