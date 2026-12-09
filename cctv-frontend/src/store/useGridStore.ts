import type { Camera } from '../types/camera';
import { create } from 'zustand';

export type GridLayout = '1x1' | '2x2' | '3x3' | '4x4';

interface GridState {
  layout: GridLayout;
  activeChannels: (Camera | null)[]; // Array index corresponds to cell index
  setLayout: (layout: GridLayout) => void;
  addChannel: (channel: Camera, cellIndex: number) => void;
  updateChannelStatus: (cameraId: string, status: string, lastSeenAt?: string) => void;
  updateNvrStatus: (nvrId: string, status: string, lastSeenAt?: string, offlineSince?: string) => void;
  updateNvrMetadata: (nvrId: string, metadata: { nvrName: string; stationName?: string; geographicAreaName?: string }) => void;
  removeChannel: (cellIndex: number) => void;
  populateGrid: (layout: GridLayout, cameras: Camera[]) => void;
  resetGrid: () => void;
  clearGrid: () => void;
  refreshStreams: () => void;
}

export const getSlotCount = (layout: GridLayout): number => {
  switch (layout) {
    case '1x1': return 1;
    case '2x2': return 4;
    case '3x3': return 9;
    case '4x4': return 16;
    default: return 4;
  }
};

/**
 * Returns the expected grid layout based on the number of connected cameras:
 *   No NVR selected / 0 cameras -> 1x1
 *   1 camera                    -> 1x1
 *   2-4 cameras                 -> 2x2
 *   5-9 cameras                 -> 3x3
 *   10-16 cameras               -> 4x4
 */
export const getAutoGridLayout = (count: number): GridLayout => {
  if (count <= 1) return '1x1';
  if (count <= 4) return '2x2';
  if (count <= 9) return '3x3';
  return '4x4';
};

export const useGridStore = create<GridState>((set) => ({
  layout: '1x1',
  activeChannels: [null],
  setLayout: (layout) => set((state) => {
    const newCount = getSlotCount(layout);
    const newChannels = new Array(newCount).fill(null);
    // Keep streams that still have a cell
    for (let i = 0; i < Math.min(state.activeChannels.length, newCount); i++) {
      newChannels[i] = state.activeChannels[i];
    }
    return { layout, activeChannels: newChannels };
  }),
  addChannel: (channel, cellIndex) => set((state) => {
    const newChannels = [...state.activeChannels];

    // Uniqueness: Remove camera from any other slot it might be in
    const existingIndex = newChannels.findIndex(c => c?.id === channel.id);
    if (existingIndex !== -1) {
      newChannels[existingIndex] = null;
    }

    newChannels[cellIndex] = channel;
    return { activeChannels: newChannels };
  }),
  updateChannelStatus: (cameraId, status, lastSeenAt) => set((state) => ({
    activeChannels: state.activeChannels.map((cam) =>
      cam?.id === cameraId
        ? {
          ...cam,
          status,
          isOnline: status === 'online',
          // Drop the old URL on offline transitions so GridCell unmounts the
          // player and closes its WebRTC connection immediately.
          streamUrl: status === 'online' ? cam.streamUrl : undefined,
          lastSeenAt: lastSeenAt || cam.lastSeenAt,
        } as Camera
        : cam
    )
  })),

  updateNvrStatus: (nvrId, status, _lastSeenAt, offlineSince) => set((state) => ({
    activeChannels: state.activeChannels.map((cam) => {
      if (cam?.nvrId === nvrId) {
        const isOnline = status === 'online'
        if (isOnline) return cam
        return {
          ...cam,
          status: 'offline',
          isOnline: false,
          streamUrl: undefined,
          lastSeenAt: cam.lastSeenAt,
          offlineSince: offlineSince || cam.offlineSince,
        } as Camera
      }
      return cam
    })
  })),

  updateNvrMetadata: (nvrId, metadata) => set((state) => ({
    activeChannels: state.activeChannels.map((cam) => {
      if (cam?.nvrId === nvrId) {
        return {
          ...cam,
          nvrName: metadata.nvrName || cam.nvrName,
          stationName: metadata.stationName ?? cam.stationName,
          geographicAreaName: metadata.geographicAreaName ?? cam.geographicAreaName,
        };
      }
      return cam;
    }),
  })),

  removeChannel: (cellIndex) => set((state) => {
    const newChannels = [...state.activeChannels];
    newChannels[cellIndex] = null;
    return { activeChannels: newChannels };
  }),

  populateGrid: (layout, cameras) => set(() => {
    const slotCount = getSlotCount(layout);
    const newChannels: (Camera | null)[] = new Array(slotCount).fill(null);
    for (let i = 0; i < Math.min(cameras.length, slotCount); i++) {
      newChannels[i] = cameras[i];
    }
    return { layout, activeChannels: newChannels };
  }),

  resetGrid: () => set(() => ({
    layout: '1x1',
    activeChannels: [null],
  })),

  // Empty every cell but keep the current layout, so the user can drag cameras back in.
  // Removing a camera from its cell unmounts its player, which stops that stream.
  clearGrid: () => set((state) => ({
    activeChannels: new Array(getSlotCount(state.layout)).fill(null),
  })),

  refreshStreams: () => set((state) => ({
    activeChannels: state.activeChannels.map(cam => cam ? { ...cam, streamUrl: undefined } : null)
  })),
}));
