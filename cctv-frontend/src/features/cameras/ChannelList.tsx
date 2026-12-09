import { useEffect } from 'react';
import { useChannels } from './useChannels';
import { Loader2, AlertCircle, Video, GripVertical } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import type { Camera } from '../../types/camera';
import type { NVR } from '../../types/nvr';
import { useDraggable } from '@dnd-kit/core';
import { useGridStore } from '../../store/useGridStore';

interface ChannelListProps {
  nvrId: string | null;
  nvr?: NVR | null;
}

export const ChannelList = ({ nvrId, nvr }: ChannelListProps) => {
  const { data: channels, isLoading, isError } = useChannels(nvrId);

  useEffect(() => {
    if (!nvr) return;

    const { activeChannels, addChannel } = useGridStore.getState();
    activeChannels.forEach((channel, index) => {
      if (channel?.nvrId === nvr.id && !channel.nvrName) {
        addChannel({
          ...channel,
          nvrName: nvr.name,
          stationName: nvr.station.name,
          geographicAreaName: nvr.station.city,
        }, index);
      }
    });
  }, [nvr]);

  if (!nvrId) {
    return (
      <div className="flex-1 flex items-center justify-center p-4 text-muted-foreground">
        <p className="text-xs uppercase tracking-widest font-bold text-center">Select an NVR<br />to view channels</p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex-1 flex justify-center p-4">
        <Loader2 className="w-4 h-4 animate-spin text-brand" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex-1 p-4 text-center">
        <AlertCircle className="w-4 h-4 text-critical inline-block mb-2" />
        <p className="text-xs text-critical">Failed to load channels</p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto no-scrollbar flex flex-col gap-[1px] bg-surface-elevated">
      {channels?.map((cam, index) => {
        const channel = cam && nvr
          ? {
              ...cam,
              nvrName: nvr.name,
              stationName: nvr.station.name,
              geographicAreaName: nvr.station.city,
            }
          : cam;

        return (
        <DraggableChannelRow
          key={channel?.id || `empty-${index}`}
          channel={channel}
          ordinal={index}                             // list position — used for stable drag ids only
          displayNumber={cam?.channel ?? index + 1}   // vendor channel no. — display only
        />
        );
      })}
    </div>
  );
};

interface DraggableChannelRowProps {
  channel: Camera | null;
  ordinal: number;
  displayNumber: number;
}

const DraggableChannelRow = ({ channel, ordinal, displayNumber }: DraggableChannelRowProps) => {
  const { activeChannels } = useGridStore();
  const isInUse = channel?.id ? activeChannels.some(c => c?.id === channel.id) : false;

  const isEmpty = !channel || !channel.id;
  const isOffline = !isEmpty && !channel.isOnline;

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: channel?.id ? `channel-${channel.id}` : `empty-${ordinal}`,
    data: channel ?? {},
    disabled: isEmpty || isOffline || isInUse,
  });

  const handleRowClick = () => {
    if (isEmpty || isOffline || isInUse || !channel) return;
    const store = useGridStore.getState();

    // Grid placement is independent of camera.channel — that value is a
    // vendor-assigned node id (HiFocus parses it out of a GUID) and is not
    // guaranteed to be a contiguous 1..N index.
    let targetCellIndex = store.activeChannels.findIndex(c => c === null);

    if (targetCellIndex === -1) {
      // Every slot in the current layout is occupied — grow to the next size up.
      const nextIndex = store.activeChannels.length;

      if (nextIndex < 4) store.setLayout('2x2');
      else if (nextIndex < 9) store.setLayout('3x3');
      else if (nextIndex < 16) store.setLayout('4x4');
      else return; // 4x4 is the largest layout — grid is full, nothing to do.

      targetCellIndex = nextIndex;
    }

    store.addChannel(channel, targetCellIndex);
  };

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={handleRowClick}
      className={`flex items-center justify-between px-3 py-2 bg-surface transition-colors
        ${isEmpty || isInUse ? 'opacity-50' : ''}
        ${isDragging ? 'opacity-30 border border-brand z-10 relative' : ''}
        ${!isEmpty && !isOffline && !isInUse ? 'hover:bg-surface-elevated cursor-pointer' : ''}
        ${isOffline || isInUse ? 'cursor-not-allowed' : ''}
        ${isOffline ? 'opacity-60' : ''}
      `}
    >
      <div className="flex items-center">
        {!isEmpty && !isOffline ? (
          <GripVertical className="w-3.5 h-3.5 mr-2 text-faint" />
        ) : (
          <div className="w-5.5" />
        )}
        <span className="font-mono text-[10px] text-muted-foreground w-6 mr-1">
          {displayNumber.toString().padStart(2, '0')}
        </span>

        {isEmpty ? (
          <span className="text-xs text-faint font-bold uppercase tracking-wider ml-1">NO CAM</span>
        ) : (
          <div className="flex flex-col ml-1">
            <span className="text-sm text-foreground truncate max-w-[120px]">{channel.name}</span>
            <div className="flex items-center mt-0.5">
              <span className={`w-1.5 h-1.5 rounded-sm mr-1.5 ${channel.isOnline ? 'bg-online' : 'bg-critical'
                }`} />
              <span className="text-[9px] font-mono text-muted-foreground uppercase">
                {channel.isOnline ? 'online' : 'offline'}
              </span>
              {isOffline && channel.lastSeenAt && (
                <span className="text-[8px] font-mono text-muted-foreground/60 ml-2">
                  ({formatDistanceToNow(new Date(channel.lastSeenAt))} ago)
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {!isEmpty && (
        <div className="flex items-center gap-2">
          {isInUse && (
            <span className="text-[8px] font-bold bg-brand/20 text-brand px-1 py-0.5 rounded-[1px] border border-brand/30">
              IN USE
            </span>
          )}
          <Video className={`w-3.5 h-3.5 ${channel.isOnline ? 'text-online/70' : 'text-muted-foreground/50'}`} />
        </div>
      )}
    </div>
  );
};
