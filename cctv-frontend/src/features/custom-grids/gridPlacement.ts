import { useGridStore } from '../../store/useGridStore';
import type { Camera } from '../../types/camera';
import type { PlaybackCamera } from '../../types/playback';

/** Camera-list entry (all stations) -> Camera object the live grid understands. */
export function playbackCameraToCamera(cam: PlaybackCamera): Camera {
  const online = cam.nvr.status === 'online' && cam.isOnline;
  return {
    id: cam.cameraId,
    nvrId: cam.nvrId,
    channel: cam.channel,
    name: cam.cameraName,
    isOnline: online,
    isActive: true,
    protocol: cam.protocol ?? null,
    nvrName: cam.nvr.name,
    stationName: cam.nvr.station?.name,
    geographicAreaName: cam.nvr.station?.city,
    streamUrl: undefined,
    status: online ? undefined : 'offline',
  };
}

/** Put a camera in the first empty cell; grow the layout if the grid is full. */
export function addCameraToNextCell(camera: Camera): boolean {
  const store = useGridStore.getState();
  if (store.activeChannels.some((c) => c?.id === camera.id)) return false;

  let target = store.activeChannels.findIndex((c) => c === null);
  if (target === -1) {
    const next = store.activeChannels.length;
    if (next < 4) store.setLayout('2x2');
    else if (next < 9) store.setLayout('3x3');
    else if (next < 16) store.setLayout('4x4');
    else return false; // 4x4 is full
    target = next;
  }
  store.addChannel(camera, target);
  return true;
}
