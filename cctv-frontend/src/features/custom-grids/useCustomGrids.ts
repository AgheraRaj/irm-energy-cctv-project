import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiService } from '../../services/api';
import type { Camera } from '../../types/camera';
import type { CustomGrid, CustomGridCell, CustomGridInput } from '../../types/customGrid';
import { getSlotCount, type GridLayout } from '../../store/useGridStore';

export const CUSTOM_GRIDS_QUERY_KEY = ['custom-grids'] as const;

/** All of the logged-in user's saved grids (newest first). */
export function useCustomGrids() {
  return useQuery<CustomGrid[]>({
    queryKey: CUSTOM_GRIDS_QUERY_KEY,
    queryFn: async () => (await apiService.customGrids.list()).data,
  });
}

/** One saved grid, with fresh camera status + station details. */
export function useCustomGrid(id: string | null) {
  return useQuery<CustomGrid>({
    queryKey: [...CUSTOM_GRIDS_QUERY_KEY, id],
    enabled: !!id,
    refetchOnWindowFocus: false, // live status comes from socket events
    queryFn: async () => (await apiService.customGrids.get(id!)).data,
  });
}

export function useSaveCustomGrid() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string | null; input: CustomGridInput }) =>
      (id ? await apiService.customGrids.update(id, input) : await apiService.customGrids.create(input)).data,
    onSuccess: (grid) => {
      queryClient.setQueryData([...CUSTOM_GRIDS_QUERY_KEY, grid.id], grid);
      queryClient.invalidateQueries({ queryKey: CUSTOM_GRIDS_QUERY_KEY, exact: true });
    },
  });
}

export function useDeleteCustomGrid() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiService.customGrids.delete(id);
      return id;
    },
    onSuccess: (id) => {
      queryClient.removeQueries({ queryKey: [...CUSTOM_GRIDS_QUERY_KEY, id] });
      queryClient.invalidateQueries({ queryKey: CUSTOM_GRIDS_QUERY_KEY, exact: true });
    },
  });
}

// ── Conversions between a saved grid and the live grid store ────────────────

/** Saved cell -> Camera object the live grid (GridCell) understands. */
export function cellToCamera(cell: CustomGridCell): Camera {
  const nvrOnline = cell.nvr.status?.toUpperCase() === 'ONLINE';
  const cam = cell.camera;
  return {
    // A removed camera gets a stable placeholder id so the cell still renders (as offline).
    id: cam?.id ?? `missing-${cell.nvrId}-${cell.channel}`,
    nvrId: cell.nvrId,
    channel: cell.channel,
    name: cam?.name ?? `Camera removed (CH${cell.channel})`,
    isOnline: !!cam && nvrOnline && cam.isOnline,
    isActive: cam?.isActive ?? false,
    lastSeenAt: cam?.lastSeenAt ?? null,
    offlineSince: cam?.offlineSince ?? null,
    protocol: cam?.protocol ?? null,
    nvrName: cell.nvr.name,
    stationName: cell.station.name,
    geographicAreaName: cell.station.city,
    streamUrl: undefined, // GridCell resolves the stream itself
    status: !!cam && nvrOnline && cam.isOnline ? undefined : 'offline',
  };
}

/** Saved grid -> positional cell array for the given layout. */
export function gridToSlots(grid: CustomGrid): (Camera | null)[] {
  const slots: (Camera | null)[] = new Array(getSlotCount(grid.layout)).fill(null);
  for (const cell of grid.cells) {
    if (cell.position >= 0 && cell.position < slots.length) slots[cell.position] = cellToCamera(cell);
  }
  return slots;
}

/** Live grid store -> request body cells. */
export function slotsToCells(slots: (Camera | null)[]): CustomGridInput['cells'] {
  return slots.flatMap((cam, position) => (cam ? [{ position, nvrId: cam.nvrId, channel: cam.channel }] : []));
}

/** Comparable signature of a layout + its cells (for "unsaved changes"). */
export function gridSignature(layout: GridLayout, cells: CustomGridInput['cells']): string {
  return `${layout}|${[...cells]
    .sort((a, b) => a.position - b.position)
    .map((c) => `${c.position}:${c.nvrId}:${c.channel}`)
    .join(',')}`;
}
