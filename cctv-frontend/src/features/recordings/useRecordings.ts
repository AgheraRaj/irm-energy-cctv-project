import { useQuery } from '@tanstack/react-query';
import { apiService } from '../../services/api';
import type { PlaybackCamera, PlaybackRecording } from '../../types/playback';

export interface RecordingWithMeta extends PlaybackRecording {
  nvrId: string;
  channel: number;
  stationName: string;
  nvrName: string;
  cameraName: string;
}

/**
 * Playback data hooks backed by NVR storage and MediaMTX playback sessions.
 */

// Same pattern as the Stations & NVRs page: load the list ONCE, then keep
// NVR/camera status live via socket events (nvr:status, camera:status,
// camera:new — patched into this cache in SocketProvider.tsx).
// No polling: the old 10s refetchInterval fired 1 + (number of NVRs)
// requests every 10 seconds, which tripped the API rate limit (429).
export const PLAYBACK_CAMERAS_QUERY_KEY = ['playback', 'cameras'] as const;

export function usePlaybackCameras() {
  return useQuery<PlaybackCamera[]>({
    queryKey: PLAYBACK_CAMERAS_QUERY_KEY,
    staleTime: Infinity, // socket keeps it fresh; avoid refetch on every mount/focus
    refetchOnWindowFocus: false,
    // ONE request for every camera of every NVR (with NVR + station).
    // The old way (NVR list + one 16-slot request per NVR + slice(0, count))
    // dropped real cameras, never returned channels > 16 and sent
    // 1 + (number of NVRs) requests per load.
    queryFn: async () => {
      const { data } = await apiService.playback.cameras();
      return data;
    },
  });
}

/** Discovery protocol of the newer HiFocus NVR firmware (ISAPI, main/sub recordings). */
export const HIFOCUS_ISAPI_PROTOCOL = 'HIFOCUS_ISAPI';

/** Which recorded stream to list. Only sent for new HiFocus (ISAPI) NVRs. */
export type RecordingStream = 'main' | 'sub';

export function usePlaybackRecordings(
  nvrId: string | null,
  channel: number | null,
  date: string | null,
  nvrOnline = false,
  stream?: RecordingStream,
) {
  return useQuery<PlaybackRecording[]>({
    queryKey: ['playback', 'recordings', nvrId, channel, date, stream ?? 'all'],
    enabled: nvrOnline === true && !!nvrId && channel !== null && !!date,
    staleTime: 0,
    // A slow/failed NVR search is not retried automatically (that doubled the
    // "loading" time); the timeline shows the error instead.
    retry: false,
    queryFn: async () => {
      if (!nvrId || channel === null || !date) return [];
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const { data } = await apiService.playback.recordings(nvrId, channel, date, timeZone, stream);
      return data;
    },
  });
}

export function useRecordingDays(
  nvrId: string | null,
  channel: number | null,
  year: number,
  month: number,
  nvrOnline = false,
  stream?: RecordingStream,
) {
  return useQuery<number[]>({
    queryKey: ['playback', 'recording-days', nvrId, channel, year, month, stream ?? 'all'],
    enabled: nvrOnline === true && !!nvrId && channel !== null,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const { data } = await apiService.playback.recordingDays(nvrId!, channel!, year, month, timeZone, stream);
      return data.days;
    },
  });
}

/**
 * Fetches recordings for ALL cameras for a given date in parallel.
 * Used by DownloadPage to populate the full recordings table.
 */
export function useAllRecordingsForDate(date: string | null) {
  const { data: cameras } = usePlaybackCameras();

  return useQuery<RecordingWithMeta[]>({
    queryKey: [
      'playback',
      'all-recordings',
      date,
      cameras?.map((c) => `${c.nvrId}-${c.channel}`).join(',') ?? '',
    ],
    enabled: !!date && !!cameras && cameras.length > 0,
    queryFn: async () => {
      if (!date || !cameras || cameras.length === 0) return [];

      const results = await Promise.allSettled(
        cameras.map(async (camera: PlaybackCamera) => {
          const { data } = await apiService.playback.recordings(
            camera.nvrId,
            camera.channel,
            date,
            Intl.DateTimeFormat().resolvedOptions().timeZone,
          );
          return (data as PlaybackRecording[]).map((rec): RecordingWithMeta => ({
            ...rec,
            nvrId: camera.nvrId,
            channel: camera.channel,
            stationName: camera.nvr.station?.name ?? 'Unknown Station',
            nvrName: camera.nvr.name ?? 'Unknown NVR',
            cameraName: camera.cameraName,
          }));
        }),
      );

      return results
        .filter(
          (r): r is PromiseFulfilledResult<RecordingWithMeta[]> =>
            r.status === 'fulfilled',
        )
        .flatMap((r) => r.value);
    },
  });
}


