import { api } from '../lib/axios';
import type { NVR } from '../types/nvr';
import type { Camera } from '../types/camera';
import type { PlaybackCamera, PlaybackRecording } from '../types/playback';
import type { User as AppUser } from '../types/user';
import type { GeographicArea } from '../types/geographicArea';
import type { CustomGrid, CustomGridInput } from '../types/customGrid';

/**
 * Centralized API service for backend interactions.
 */

export const apiService = {
  // --- Auth ---
  auth: {
    login: (credentials: any) => api.post('/auth/login', credentials),
    me: () => api.get('/auth/me'),
  },

  // --- NVRs (flat endpoints) ---
  nvrs: {
    list: () => api.get<NVR[]>('/nvrs'),
    listByStation: (stationId: string) => api.get<NVR[]>(`/nvrs/station/${stationId}`),
    get: (id: string) => api.get<NVR>(`/nvrs/${id}`),
    create: (data: any) => api.post<NVR>('/nvrs', data),
    update: (id: string, data: any) => api.put<NVR>(`/nvrs/${id}`, data),
    delete: (id: string) => api.delete(`/nvrs/${id}`),
    // NVR web-interface login (decrypted). Backend allows ADMIN / SUPER_ADMIN only.
    webCredentials: (id: string) =>
      api.get<{ nvrId: string; webUrl: string; username: string; password: string }>(
        `/nvrs/${id}/web-credentials`,
      ),
    count: () =>
      api.get<{
        total: number;
        limit: number;
        remaining: number;
        hasValidLicense?: boolean;
        licenseCount?: number;
        machineId?: string;
        baseLimitReached?: boolean;
      } | { error: string }>('/nvrs/count'),

    // Detection
    detection: {
      start: (nvrId: string) => api.post(`/nvrs/${nvrId}/detection/start`),
      stop: (nvrId: string) => api.post(`/nvrs/${nvrId}/detection/stop`),
      active: () => api.get<{ isRunning: boolean; activeNvrIds: string[] }>('/detection/active'),
    },
  },

  // --- Cameras & Streams ---
  cameras: {
    listByNvr: (nvrId: string) => api.get<Camera[]>(`/nvrs/${nvrId}/cameras`),
  },

  streams: {
    resolve: (payload: { nvrId: string; channel: number }[], signal?: AbortSignal) =>
      api.post('/streams/resolve', payload, { timeout: 600000, signal }),
  },

  // --- Custom camera grids (per user) ---
  customGrids: {
    list: () => api.get<CustomGrid[]>('/custom-grids'),
    get: (id: string) => api.get<CustomGrid>(`/custom-grids/${id}`),
    create: (data: CustomGridInput) => api.post<CustomGrid>('/custom-grids', data),
    update: (id: string, data: CustomGridInput) => api.put<CustomGrid>(`/custom-grids/${id}`, data),
    delete: (id: string) => api.delete(`/custom-grids/${id}`),
  },

  // --- NVR Playback ---
  playback: {
    // Every camera of every NVR, with NVR + station details (one request).
    cameras: () => api.get<PlaybackCamera[]>('/playback/cameras'),

    // stream ('main' | 'sub') is only used by new HiFocus (ISAPI) NVRs;
    // omitted = backend searches both streams.
    recordings: (nvrId: string, channel: number, date: string, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, stream?: 'main' | 'sub') =>
      api.get<PlaybackRecording[]>(`/playback/recordings/${nvrId}/${channel}`, {
        params: { date, timeZone, ...(stream ? { stream } : {}) },
        // A day's search is capped server-side (~45s per stream); never let
        // the timeline wait for the global 10-minute timeout.
        timeout: 120_000,
      }),

    recordingDays: (nvrId: string, channel: number, year: number, month: number, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, stream?: 'main' | 'sub') =>
      api.get<{ days: number[] }>(`/playback/recording-days/${nvrId}/${channel}`, {
        params: { year, month, timeZone, ...(stream ? { stream } : {}) },
      }),
  },

  // --- Users ---
  users: {
    list: () => api.get<AppUser[]>('/users'),
    get: (id: string) => api.get<AppUser>(`/users/${id}`),
    create: (data: { email: string; password: string; role: 'ADMIN' | 'VIEWER' }) =>
      api.post<AppUser>('/users', data),
    update: (id: string, data: { email?: string; role?: 'ADMIN' | 'VIEWER' }) =>
      api.put<AppUser>(`/users/${id}`, data),
    delete: (id: string) => api.delete(`/users/${id}`),
    setStatus: (id: string, isActive: boolean) =>
      api.patch<AppUser>(`/users/${id}/status`, { isActive }),
    resetPassword: (id: string, password: string) =>
      api.patch(`/users/${id}/password`, { password }),
    changeOwnPassword: (currentPassword: string, newPassword: string) =>
      api.patch('/users/me/password', { currentPassword, newPassword }),
  },

  geographicAreas: {
    list: () => api.get<GeographicArea[]>('/geographic-areas'),
    create: (data: { name: string }) => api.post<GeographicArea>('/geographic-areas', data),
  },
};
