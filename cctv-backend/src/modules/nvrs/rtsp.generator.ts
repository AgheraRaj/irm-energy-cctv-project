interface NVRData {
  username: string;
  password: string; // already decrypted before passing here
  ip: string;
  rtspPort: number;
  type: "HIKVISION" | "HIFOCUS";
}

/**
 * @param cameraProtocol the camera's `protocol` column, set by discovery. For HIFOCUS it tells
 *   the two firmware families apart: 'HIFOCUS_ISAPI' (newer models) vs 'HIFOCUS_CGI' (older).
 */
export const generateRTSP = (nvr: NVRData, channel: number, cameraProtocol?: string | null): string => {
  switch (nvr.type) {
    case "HIKVISION":
      // channel 2 sub-stream = 202, not 0202
      return `rtsp://${nvr.username}:${nvr.password}@${nvr.ip}:${nvr.rtspPort}/Streaming/Channels/${channel}02`;

    case "HIFOCUS":
      if (cameraProtocol === "HIFOCUS_ISAPI") {
        // Newer HiFocus firmware (e.g. HD-NVR-2110I, DVRS_V13.x), per the NVR's own docs:
        //   rtsp://<user>:<pass>@<ip>:<port>/<channel>/<stream>   stream: 1 = main, 2 = sub
        // NOTE: this firmware does NOT reject unknown paths — /Streaming/Channels/{ch}02 etc. silently
        // return one default camera for every channel, so a wrong format "works" but shows the same feed.
        // Credentials URL-encoded: these NVRs commonly use passwords containing '@' etc.
        return `rtsp://${encodeURIComponent(nvr.username)}:${encodeURIComponent(nvr.password)}@${nvr.ip}:${nvr.rtspPort}/${channel}/2`;
      }
      // Older HiFocus (CGI) firmware. User confirmed this format works in VLC: /chID=1&streamType=main
      return `rtsp://${nvr.username}:${nvr.password}@${nvr.ip}:${nvr.rtspPort}/?chID=${channel}&streamType=sub`;

    default:
      throw new Error(`Unsupported NVR type: ${nvr.type}`);
  }
};
