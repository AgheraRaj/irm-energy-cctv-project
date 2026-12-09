// Helpers for the newer HiFocus (ISAPI) NVRs, whose recordings can only be
// played / downloaded in the NVR's OWN web interface (HiFocus plugin, private
// protocol) — see the info panel in NvrWebInfoPanel.tsx.
//
// Access rule: only ADMIN / SUPER_ADMIN may open the NVR web interface and see
// its login. VIEWER users get neither (the backend enforces the same rule on
// GET /api/nvrs/:id/web-credentials).

import { useQuery } from '@tanstack/react-query';
import { apiService } from '../../services/api';
import { isAdminOrAbove } from '../../lib/roles';
import { useSessionStore } from '../../store/useSessionStore';

/** True when the logged-in user may open NVR web interfaces and see their login. */
export function useCanAccessNvrWeb(): boolean {
  const role = useSessionStore((s) => s.user?.role);
  return isAdminOrAbove(role);
}

export interface NvrWebCredentials {
  nvrId: string;
  webUrl: string;
  username: string;
  password: string;
}

/** NVR web login — only fetched when `enabled` (i.e. the user is an admin). */
export function useNvrWebCredentials(nvrId: string | null, enabled: boolean) {
  return useQuery<NvrWebCredentials>({
    queryKey: ['nvr-web-credentials', nvrId],
    enabled: enabled && !!nvrId,
    staleTime: 5 * 60 * 1000,
    gcTime: 5 * 60 * 1000, // don't keep a password in memory longer than needed
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data } = await apiService.nvrs.webCredentials(nvrId!);
      return data;
    },
  });
}

export interface NvrWebTarget {
  ip: string;
  httpPort?: number;
}

/** Base URL of the NVR web interface, e.g. "http://10.1.99.69:8081/". */
export function buildNvrWebUrl(nvr: NvrWebTarget | null | undefined): string | null {
  if (!nvr?.ip) return null;
  const port = nvr.httpPort && nvr.httpPort !== 80 ? `:${nvr.httpPort}` : '';
  return `http://${nvr.ip}${port}/`;
}

/**
 * Open (or bring back) the NVR's web interface on its Playback page.
 *
 * The NVR only shows Playback to a logged-in user, and its login lives in the
 * NVR tab itself — RELOADING that tab logs the user out again. So:
 *  - first click: open ONE named tab per NVR at "/?t=<n>#playback"
 *    (the URL the NVR itself uses for Playback; it shows the login page first);
 *  - later clicks: find that same tab by name and only FOCUS it — no reload,
 *    so it stays logged in and stays on Playback where the user left it.
 *
 * Returns false when the browser blocked the new tab (pop-up blocker).
 */
export function openNvrWebInterface(nvrId: string, baseUrl: string): boolean {
  const tabName = `nvr-web-${nvrId}`;

  // Returns the existing tab with this name, or opens a new blank one.
  // (No 'noopener': with it the browser always makes a new tab and the
  // logged-in NVR tab could never be re-used. The NVR is our own device.)
  const tab = window.open('', tabName);
  if (!tab) return false;

  // A tab that is already showing the NVR is cross-origin: reading its URL
  // throws. A brand-new tab is still our own "about:blank".
  let isNewTab: boolean;
  try {
    isNewTab = tab.location.href === 'about:blank';
  } catch {
    isNewTab = false; // cross-origin -> the NVR tab already exists
  }

  if (isNewTab) {
    tab.location.href = `${baseUrl}?t=${Date.now()}#playback`;
  }
  tab.focus();
  return true;
}
