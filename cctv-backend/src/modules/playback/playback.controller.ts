import { Response, NextFunction } from "express";
import { z } from "zod";
import { AuthRequest } from "../../middleware/auth.js";
import { AppError } from "../../middleware/errorHandler.js";
import prisma from "../../config/db.js";
import { decrypt } from "../../utils/crypto.js";
import {
  searchHikvisionRecordings,
  type RecordingSegment,
} from "./hikvision.search.js";
import { searchHifocusRecLog } from "./hifocus.reclog.js";
import {
  searchHifocusIsapiRecordings,
  getHifocusIsapiRecordingDays,
  IsapiNotSupportedError,
  HIFOCUS_ISAPI_PROTOCOL,
  resolveTimeZone,
  zonedWallClockToDate,
  parseIsapiStream,
  type IsapiStreamType,
} from "../detection/hifocus.isapi.js";
import { mergeIntervals, splitIntoFixedDurationSegments, toSegmentDTOs } from "./segment.utils.js";

// ── HiFocus recording search (both firmware families) ────────────────────────
// Newer HiFocus NVRs have NO CGI (reqLogin/doLogin) and NO ONVIF — only a
// Hikvision-style ISAPI. Discovery tags their cameras protocol 'HIFOCUS_ISAPI',
// so we use that to pick the API. Calling the old CGI searchHifocusRecLog on
// these NVRs is what used to cause the generic 500 error.

const isIsapiHifocusNvr = async (nvrId: string): Promise<boolean> => {
  const cam = await prisma.camera.findFirst({
    where: { nvrId, protocol: HIFOCUS_ISAPI_PROTOCOL },
    select: { id: true },
  });
  return cam !== null;
};

const searchHifocusAnyFamily = async (
  nvr: { id: string; ip: string; httpPort: number; username: string },
  password: string,
  channel: number,
  startTime: Date,
  endTime: Date,
  // ISAPI firmware reports NVR-local wall-clock time, so it is searched by
  // the NVR-local window (e.g. local midnight → local midnight), not UTC.
  // stream: 'main' | 'sub' (user's choice, new ISAPI NVRs only); undefined = both.
  isapiWindow: { startTime: Date; endTime: Date; timeZone: string; stream?: IsapiStreamType },
): Promise<RecordingSegment[]> => {
  const isapiFirst = await isIsapiHifocusNvr(nvr.id);

  const runIsapi = () =>
    searchHifocusIsapiRecordings(
      nvr.ip,
      nvr.httpPort,
      nvr.username,
      password,
      channel,
      isapiWindow.startTime,
      isapiWindow.endTime,
      isapiWindow.timeZone,
      isapiWindow.stream,
    );
  const runCgi = () =>
    searchHifocusRecLog(nvr.ip, nvr.httpPort, nvr.username, password, channel, startTime, endTime);

  try {
    if (isapiFirst) return await runIsapi();

    try {
      return await runCgi();
    } catch (cgiErr) {
      // Protocol not yet known (cameras not discovered yet) — try ISAPI before giving up.
      console.warn(
        `HiFocus ${nvr.ip}: CGI recording search failed (${cgiErr instanceof Error ? cgiErr.message : String(cgiErr)}), trying ISAPI`,
      );
      return await runIsapi();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`HiFocus ${nvr.ip} ch${channel}: recording search failed: ${message}`);
    if (err instanceof IsapiNotSupportedError) {
      throw new AppError(502, `NVR does not support recording search: ${message}`);
    }
    throw new AppError(502, `NVR recording search failed: ${message}`);
  }
};

const recordingsQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const recordingDaysQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});

// ── GET /api/playback/recordings/:nvrId/:channel ─────────────────────────────
// Hikvision: unchanged — ISAPI already returns real per-clip segments.
// HiFocus: now goes through queryChlRecLog + merge/split, instead of the
// ONVIF GetRecordingInformation call that only returned one all-day span.

export const recordings = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { nvrId, channel: channelParam } = req.params as {
      nvrId: string;
      channel: string;
    };
    const channel = parseInt(channelParam, 10);
    if (isNaN(channel) || channel < 1)
      throw new AppError(400, "Invalid channel.");

    const queryParsed = recordingsQuerySchema.safeParse(req.query);
    if (!queryParsed.success)
      throw new AppError(400, queryParsed.error.issues[0].message);

    const { date } = queryParsed.data;
    const startTime = new Date(`${date}T00:00:00Z`);
    const endTime = new Date(`${date}T23:59:59Z`);

    const nvr = await prisma.nVR.findUnique({ where: { id: nvrId } });
    if (!nvr) throw new AppError(404, `NVR ${nvrId} not found.`);

    const password = decrypt(nvr.password);

    if (nvr.type === "HIKVISION") {
      const segments = await searchHikvisionRecordings(
        nvr.ip,
        nvr.httpPort,
        nvr.username,
        password,
        channel,
        startTime,
        endTime,
      );
      res.status(200).json(segments);
      return;
    }

    if (nvr.type === "HIFOCUS") {
      const timeZone = resolveTimeZone(req.query.timeZone);
      const rawSegments = await searchHifocusAnyFamily(
        nvr,
        password,
        channel,
        startTime,
        endTime,
        {
          startTime: zonedWallClockToDate(`${date}T00:00:00`, timeZone),
          endTime: new Date(zonedWallClockToDate(`${date}T23:59:59`, timeZone).getTime() + 999),
          timeZone,
          stream: parseIsapiStream(req.query.stream),
        },
      );

      const merged = mergeIntervals(rawSegments);
      const hourly = splitIntoFixedDurationSegments(merged);

      res.status(200).json(toSegmentDTOs(hourly));
      return;
    }

    throw new AppError(400, `Unsupported NVR type: ${nvr.type}`);
  } catch (err) {
    next(err);
  }
};

// ── GET /api/playback/recording-days/:nvrId/:channel ─────────────────────────
// Unchanged — day-level bucketing doesn't need fine-grained hourly
// segmentation, so this still uses the original per-vendor search functions.
// (Swap the HIFOCUS branch to searchHifocusRecLog too if you want this to
// reflect the richer recType data — not required for day-level presence.)

export const recordingDays = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { nvrId, channel: channelParam } = req.params as {
      nvrId: string;
      channel: string;
    };
    const channel = parseInt(channelParam, 10);
    if (isNaN(channel) || channel < 1)
      throw new AppError(400, "Invalid channel.");

    const parsed = recordingDaysQuerySchema.safeParse(req.query);
    if (!parsed.success)
      throw new AppError(400, parsed.error.issues[0].message);

    const { year, month } = parsed.data;

    // Full month window in UTC
    const startTime = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
    const endTime = new Date(Date.UTC(year, month, 0, 23, 59, 59)); // last day of month

    const nvr = await prisma.nVR.findUnique({ where: { id: nvrId } });
    if (!nvr) throw new AppError(404, `NVR ${nvrId} not found.`);

    const password = decrypt(nvr.password);

    // Newer HiFocus (ISAPI) firmware: the NVR returns the month calendar
    // directly — same call its own web UI's playback calendar makes.
    if (nvr.type === "HIFOCUS" && (await isIsapiHifocusNvr(nvr.id))) {
      try {
        const isapiDays = await getHifocusIsapiRecordingDays(
          nvr.ip,
          nvr.httpPort,
          nvr.username,
          password,
          channel,
          year,
          month,
          parseIsapiStream(req.query.stream),
        );
        res.status(200).json({ days: isapiDays });
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`HiFocus ${nvr.ip} ch${channel}: recording calendar failed: ${message}`);
        throw new AppError(502, `NVR recording calendar failed: ${message}`);
      }
    }

    const days = new Set<number>();

    let segments: RecordingSegment[];

    if (nvr.type === "HIKVISION") {
      segments = await searchHikvisionRecordings(
        nvr.ip,
        nvr.httpPort,
        nvr.username,
        password,
        channel,
        startTime,
        endTime,
      );
    } else if (nvr.type === "HIFOCUS") {
      const timeZone = resolveTimeZone(req.query.timeZone);
      const mm = String(month).padStart(2, "0");
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      segments = await searchHifocusAnyFamily(
        nvr,
        password,
        channel,
        startTime,
        endTime,
        {
          startTime: zonedWallClockToDate(`${year}-${mm}-01T00:00:00`, timeZone),
          endTime: zonedWallClockToDate(`${year}-${mm}-${String(lastDay).padStart(2, "0")}T23:59:59`, timeZone),
          timeZone,
          stream: parseIsapiStream(req.query.stream),
        },
      );
    } else {
      throw new AppError(400, `Unsupported NVR type: ${nvr.type}`);
    }

    for (const seg of segments) {
      const cursor = new Date(seg.startTime);
      cursor.setUTCHours(0, 0, 0, 0);
      while (cursor <= seg.endTime) {
        if (
          cursor.getUTCMonth() + 1 === month &&
          cursor.getUTCFullYear() === year
        ) {
          days.add(cursor.getUTCDate());
        }
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    }
    res.status(200).json({ days: Array.from(days).sort((a, b) => a - b) });
  } catch (err) {
    next(err);
  }
};
