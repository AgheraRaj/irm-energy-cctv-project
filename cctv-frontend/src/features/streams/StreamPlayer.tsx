import { useEffect, useRef, useCallback, useState } from "react";
import axios from "axios";
import Hls from "hls.js";
import { Loader2, RefreshCw, WifiOff } from "lucide-react";

interface StreamPlayerProps {
  streamUrl: string;
}

export const StreamPlayer = ({ streamUrl }: StreamPlayerProps) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCountRef = useRef(0);
  const isMountedRef = useRef(true);
  const [useHlsFallback, setUseHlsFallback] = useState(false);
  const [isConnecting, setIsConnecting] = useState(true);
  const [connectionFailed, setConnectionFailed] = useState(false);
  const startWebRTCRef = useRef<() => Promise<void>>(null);

  const MAX_RETRIES = 3;
  const RETRY_DELAY_MS = 2000;

  const lastUrlRef = useRef<string>(streamUrl);

  const cleanup = useCallback(() => {
    console.log(`[StreamPlayer] Cleanup called for ${streamUrl}`);
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (connectionTimeoutRef.current) {
      clearTimeout(connectionTimeoutRef.current);
      connectionTimeoutRef.current = null;
    }
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (pcRef.current) {
      const pc = pcRef.current;
      pc.oniceconnectionstatechange = null;
      pc.onconnectionstatechange = null;
      pc.ontrack = null;
      pc.onsignalingstatechange = null;
      pc.close();
      pcRef.current = null;
      console.log(`[StreamPlayer] PeerConnection closed`);
    }
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
      video.removeAttribute("src");
      video.load();
    }
  }, [streamUrl]);

  const scheduleReconnect = useCallback(() => {
    if (!isMountedRef.current || retryTimerRef.current) return;

    cleanup();
    setIsConnecting(false);
    setConnectionFailed(true);
    const delay = Math.min(30_000, 2_000 * 2 ** Math.min(retryCountRef.current, 4));
    retryCountRef.current = Math.min(retryCountRef.current + 1, 5);
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      if (!isMountedRef.current) return;
      retryCountRef.current = 0;
      setConnectionFailed(false);
      setIsConnecting(true);
      // Switching back to WebRTC makes the normal transport flow retry.
      setUseHlsFallback(false);
    }, delay);
  }, [cleanup]);

  const buildWhepUrl = useCallback((url: string): string => {
    try {
      const normalized = url.replace(/^rtsp:\/\//i, "http://");
      const urlObj = new URL(normalized);

      urlObj.username = "";
      urlObj.password = "";

      if (urlObj.port === "554") urlObj.port = "8889";

      // Align hostname with current browser host if pointing to a LAN IP or localhost
      if (typeof window !== "undefined" && window.location.hostname) {
        if (urlObj.hostname.startsWith("192.168.") || urlObj.hostname === "localhost" || urlObj.hostname === "127.0.0.1") {
          urlObj.hostname = window.location.hostname;
        }
      }

      const base = urlObj.toString().replace(/\/?$/, "");
      return base.endsWith("/whep") ? base : `${base}/whep`;
    } catch {
      return url.endsWith("/whep") ? url : `${url}/whep`;
    }
  }, []);

  const buildHlsUrl = useCallback((url: string): string => {
    try {
      const whep = buildWhepUrl(url);
      const urlObj = new URL(whep);
      urlObj.port = "8888";
      urlObj.pathname = urlObj.pathname.replace(/\/whep$/, "/index.m3u8");
      return urlObj.toString();
    } catch {
      return url.replace(":8889", ":8888").replace(/\/whep$/, "/index.m3u8");
    }
  }, [buildWhepUrl]);

  const startHLS = useCallback(() => {
    const video = videoRef.current;
    if (!video || !isMountedRef.current) return;
    setIsConnecting(true);
    setConnectionFailed(false);

    if (connectionTimeoutRef.current) clearTimeout(connectionTimeoutRef.current);
    connectionTimeoutRef.current = setTimeout(() => {
      connectionTimeoutRef.current = null;
      scheduleReconnect();
    }, 600_000);

    if (pcRef.current) {
      const pc = pcRef.current;
      pc.oniceconnectionstatechange = null;
      pc.onconnectionstatechange = null;
      pc.ontrack = null;
      pc.close();
      pcRef.current = null;
    }

    const hlsUrl = buildHlsUrl(streamUrl);
    console.log(`[HLS] Falling back to HLS stream: ${hlsUrl}`);

    if (Hls.isSupported()) {
      if (hlsRef.current) {
        hlsRef.current.destroy();
      }
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 30,
      });
      hlsRef.current = hls;
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        console.log(`[HLS] Manifest parsed, playing ${streamUrl}`);
        video.play().catch((e) => console.warn(`[Video] HLS play error:`, e));
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          console.error("[HLS] Fatal error:", data);
          hls.destroy();
          if (hlsRef.current === hls) hlsRef.current = null;
          scheduleReconnect();
        }
      });
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = hlsUrl;
      video.play().catch((e) => console.warn(`[Video] Native HLS play error:`, e));
    } else {
      scheduleReconnect();
    }
  }, [buildHlsUrl, streamUrl, scheduleReconnect]);

  const scheduleRetry = useCallback(() => {
    if (!isMountedRef.current) return;
    if (retryTimerRef.current) {
      console.log(`[StreamPlayer] Retry already scheduled, skipping`);
      return;
    }

    // Tear down the failed transport before scheduling another attempt so an
    // old peer connection cannot keep running alongside the retry.
    cleanup();

    if (retryCountRef.current >= MAX_RETRIES) {
      console.warn(`[StreamPlayer] WebRTC failed after ${MAX_RETRIES} attempts, switching to HLS`);
      if (connectionTimeoutRef.current) {
        clearTimeout(connectionTimeoutRef.current);
        connectionTimeoutRef.current = null;
      }
      retryCountRef.current = 0;
      setConnectionFailed(false);
      setUseHlsFallback(true);
      return;
    }

    retryCountRef.current += 1;
    const delay = RETRY_DELAY_MS * retryCountRef.current;
    console.log(`[StreamPlayer] Retrying WebRTC in ${delay}ms (attempt ${retryCountRef.current}/${MAX_RETRIES})`);

    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      if (isMountedRef.current && startWebRTCRef.current) {
        console.log(`[StreamPlayer] Executing retry for ${streamUrl}`);
        startWebRTCRef.current();
      }
    }, delay);
  }, [streamUrl, cleanup]);

  const startWebRTC = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !isMountedRef.current) return;
    setIsConnecting(true);
    setConnectionFailed(false);
    if (connectionTimeoutRef.current) clearTimeout(connectionTimeoutRef.current);

    if (pcRef.current) {
      console.log(`[StreamPlayer] Closing existing connection before restart`);
      cleanup();
    }

    let connection: RTCPeerConnection | null = null;
    try {
      const whepUrl = buildWhepUrl(streamUrl);
      console.log(`[WHEP] Connecting to ${whepUrl}`);

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      });
      connection = pc;
      pcRef.current = pc;
      connectionTimeoutRef.current = setTimeout(() => {
        connectionTimeoutRef.current = null;
        if (!isMountedRef.current || pcRef.current !== pc) return;
        scheduleRetry();
      }, 600_000);

      pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });

      pc.ontrack = (event) => {
        if (!videoRef.current) return;
        console.log(`[WHEP] Received track for ${streamUrl}`);
        if (event.streams?.[0]) {
          videoRef.current.srcObject = event.streams[0];
        } else {
          videoRef.current.srcObject = new MediaStream([event.track]);
        }
        videoRef.current.play().catch((e) => console.warn(`[Video] autoplay failed:`, e));
      };

      pc.oniceconnectionstatechange = () => {
        const state = pc.iceConnectionState;
        console.log(`[ICE] state for ${streamUrl}: ${state}`);

        if (state === "failed") {
          console.warn(`[ICE] Connection failed for ${streamUrl}`);
          scheduleRetry();
        }

        if (state === "connected" || state === "completed") {
          console.log(`[ICE] Successfully connected for ${streamUrl}`);
          retryCountRef.current = 0;
          setConnectionFailed(false);
          if (retryTimerRef.current) {
            clearTimeout(retryTimerRef.current);
            retryTimerRef.current = null;
          }
        }
      };

      pc.onconnectionstatechange = () => {
        console.log(`[PC] state for ${streamUrl}: ${pc.connectionState}`);
        if (pc.connectionState === "failed") {
          console.warn(`[PC] Connection failed for ${streamUrl}`);
          scheduleRetry();
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      // Wait for ICE gathering with timeout
      await new Promise<void>((resolve) => {
        if (pc.iceGatheringState === "complete") return resolve();
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") resolve();
        };
        setTimeout(resolve, 15000);
      });

      const res = await axios.post(whepUrl, pc.localDescription!.sdp, {
        headers: { "Content-Type": "application/sdp" },
        responseType: "text",
        timeout: 600000,
      });

      if (!isMountedRef.current || pcRef.current !== pc) {
        pc.close();
        return;
      }

      await pc.setRemoteDescription({ type: "answer", sdp: res.data });
      console.log(`[WHEP] Remote description set for ${streamUrl}`);
    } catch (err: any) {
      console.error(`[WHEP] Connection error for ${streamUrl}:`, err);
      if (!isMountedRef.current || (connection && pcRef.current !== connection)) return;
      // If server rejected codec (e.g. 400 codecs not supported by client), switch to HLS directly
      if (err?.response?.status === 400) {
        console.warn(`[WHEP] Codec not supported over WebRTC, switching to HLS`);
        setUseHlsFallback(true);
        return;
      }
      if (isMountedRef.current) scheduleRetry();
    }
  }, [streamUrl, cleanup, buildWhepUrl, scheduleRetry]);

  useEffect(() => {
    startWebRTCRef.current = startWebRTC;
  }, [startWebRTC]);

  useEffect(() => {
    console.log(`[StreamPlayer] Mount/Update for ${streamUrl}`);
    isMountedRef.current = true;

    if (useHlsFallback) {
      startHLS();
    } else if (!pcRef.current || lastUrlRef.current !== streamUrl) {
      console.log(`[StreamPlayer] Starting WebRTC (URL changed: ${lastUrlRef.current !== streamUrl})`);
      lastUrlRef.current = streamUrl;
      retryCountRef.current = 0;
      startWebRTC();
    }
  }, [streamUrl, startWebRTC, useHlsFallback, startHLS]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      console.log(`[StreamPlayer] Unmounting for ${streamUrl}`);
      isMountedRef.current = false;
      cleanup();
    };
  }, [streamUrl, cleanup]);

  return (
    <div className="relative h-full w-full bg-black">
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        className="h-full w-full object-contain bg-black"
        onPlaying={() => {
          setIsConnecting(false);
          setConnectionFailed(false);
          if (connectionTimeoutRef.current) {
            clearTimeout(connectionTimeoutRef.current);
            connectionTimeoutRef.current = null;
          }
          retryCountRef.current = 0;
          console.log(`[Video] playing: ${streamUrl}`);
        }}
        onPause={() => console.log(`[Video] paused: ${streamUrl}`)}
        onEnded={() => console.log(`[Video] ended: ${streamUrl}`)}
        onStalled={() => {
          setIsConnecting(true);
          console.log(`[Video] stalled: ${streamUrl}`);
        }}
        onWaiting={() => {
          setIsConnecting(true);
          if (connectionTimeoutRef.current) clearTimeout(connectionTimeoutRef.current);
          connectionTimeoutRef.current = setTimeout(() => {
            connectionTimeoutRef.current = null;
            if (useHlsFallback) scheduleReconnect();
            else scheduleRetry();
          }, 45_000);
          console.log(`[Video] waiting: ${streamUrl}`);
        }}
        onError={(e) => {
          console.error(`[Video] error: ${streamUrl}`, e);
          if (useHlsFallback) scheduleReconnect();
          else scheduleRetry();
        }}
      />
      {connectionFailed ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/85 text-critical">
          <WifiOff className="h-6 w-6 opacity-80" />
          <span className="text-[10px] font-bold uppercase tracking-widest">Connection failed - retrying</span>
          <button
            type="button"
            onClick={() => {
              if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
              retryTimerRef.current = null;
              retryCountRef.current = 0;
              setConnectionFailed(false);
              setIsConnecting(true);
              if (useHlsFallback) setUseHlsFallback(false);
              else startWebRTCRef.current?.();
            }}
            className="mt-1 inline-flex items-center gap-1 rounded border border-white/20 px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-heading hover:bg-white/10"
          >
            <RefreshCw className="h-3 w-3" /> Retry now
          </button>
        </div>
      ) : isConnecting ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 text-muted-foreground">
          <Loader2 className="h-6 w-6 animate-spin text-brand" />
          <span className="text-[10px] font-bold uppercase tracking-widest">Connecting...</span>
        </div>
      ) : null}
    </div>
  );
};
