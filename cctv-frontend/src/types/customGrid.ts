import type { GridLayout } from '../store/useGridStore';

/** One saved cell — returned by GET /api/custom-grids(/:id). */
export interface CustomGridCell {
  position: number; // 0-based cell index
  nvrId: string;
  channel: number;
  /** null = the camera no longer exists on that NVR. */
  camera: {
    id: string;
    name: string;
    isOnline: boolean;
    isActive: boolean;
    lastSeenAt: string | null;
    offlineSince: string | null;
    protocol: string | null;
  } | null;
  nvr: {
    id: string;
    name: string;
    type: string;
    status: string; // 'ONLINE' | 'OFFLINE'
  };
  station: {
    id: string;
    name: string;
    city: string;
  };
}

export interface CustomGrid {
  id: string;
  name: string;
  layout: GridLayout;
  createdAt: string;
  updatedAt: string;
  cameraCount: number;
  cells: CustomGridCell[];
}

/** POST / PUT body. */
export interface CustomGridInput {
  name: string;
  layout: GridLayout;
  cells: { position: number; nvrId: string; channel: number }[];
}
