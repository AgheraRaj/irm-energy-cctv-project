// src/modules/playback/hikvision.search.ts

import axios from "axios";
import crypto, { randomUUID } from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import { env } from "../../config/env.js";
import { withRetry } from "../../utils/retry.js";

export interface RecordingSegment {
  startTime: Date;
  endTime: Date;
  channel: number;
  token?: string;
  playbackURI?: string;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: true,
});

const PAGE_SIZE = 40;

const parseHikvisionTimestamp = (value: string, timeZone: string): Date => {
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return new Date(value);

  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/);
  if (!match) return new Date(value);

  const [, y, mo, d, h, mi, s, fraction = ""] = match;
  const millis = Number((fraction + "000").slice(0, 3));
  const wallAsUtc = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s, millis);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  let instant = wallAsUtc;
  for (let i = 0; i < 2; i++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(p => [p.type, p.value]));
    const represented = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    instant = wallAsUtc - (represented - instant);
  }
  return new Date(instant);
};

const buildSearchXML = (
  channel: number,
  startTime: Date,
  endTime: Date,
  searchResultPosition: number,
  searchID: string,
): string => {
  const trackID = channel * 100 + 1;
  const start = startTime.toISOString().split('.')[0] + 'Z';
  const end = endTime.toISOString().split('.')[0] + 'Z';

  return `<?xml version="1.0" encoding="utf-8"?><CMSearchDescription><searchID>${searchID}</searchID><trackList><trackID>${trackID}</trackID></trackList><timeSpanList><timeSpan><startTime>${start}</startTime><endTime>${end}</endTime></timeSpan></timeSpanList><maxResults>${PAGE_SIZE}</maxResults><searchResultPostion>${searchResultPosition}</searchResultPostion><metadataList><metadataDescriptor>//recordType.meta.std-cgi.com</metadataDescriptor></metadataList></CMSearchDescription>`;
};

const digestPost = async (
  url: string,
  body: string,
  username: string,
  password: string,
  timeoutMs: number
): Promise<string> => {
  let wwwAuth = "";
  try {
    const probe = await axios.post<string>(url, body, {
      headers: { "Content-Type": "application/xml" },
      responseType: "text",
      timeout: timeoutMs,
      transformRequest: [(data) => data],
    });
    return probe.data;
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === 401) {
      wwwAuth = (err.response.headers["www-authenticate"] as string) ?? "";
    } else {
      throw err;
    }
  }

  if (!wwwAuth.toLowerCase().startsWith("digest ")) {
    const fallback = await axios.post<string>(url, body, {
      auth: { username, password },
      headers: { "Content-Type": "application/xml" },
      responseType: "text",
      timeout: timeoutMs,
      transformRequest: [(data) => data],
    });
    return fallback.data;
  }

  const realm = wwwAuth.match(/realm="([^"]+)"/i)?.[1] ?? "";
  const nonce = wwwAuth.match(/nonce="([^"]+)"/i)?.[1] ?? "";
  const qop = wwwAuth.match(/qop="?([^",\s]+)"?/i)?.[1];

  const uri = new URL(url).pathname;

  const ha1 = crypto.createHash("md5").update(`${username}:${realm}:${password}`).digest("hex");
  const ha2 = crypto.createHash("md5").update(`POST:${uri}`).digest("hex");

  let authHeader: string;

  if (qop) {
    const nc = "00000001";
    const cnonce = crypto.randomBytes(8).toString("hex");
    const resp = crypto
      .createHash("md5")
      .update(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
      .digest("hex");
    authHeader =
      `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", ` +
      `qop=${qop}, nc=${nc}, cnonce="${cnonce}", response="${resp}"`;
  } else {
    const resp = crypto.createHash("md5").update(`${ha1}:${nonce}:${ha2}`).digest("hex");
    authHeader =
      `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${resp}"`;
  }

  const response = await axios.post<string>(url, body, {
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/xml",
    },
    responseType: "text",
    timeout: timeoutMs,
    transformRequest: [(data) => data],
  });

  return response.data;
};

const searchPage = async (
  url: string,
  username: string,
  password: string,
  channel: number,
  startTime: Date,
  endTime: Date,
  searchResultPosition: number,
  searchID: string,
): Promise<{ items: any[]; isEnd: boolean }> => {
  const xmlBody = buildSearchXML(channel, startTime, endTime, searchResultPosition, searchID);
  console.debug(`Hikvision search page: pos=${searchResultPosition} ch=${channel}`);

  const responseData = await withRetry(
    async () => {
      try {
        return await digestPost(url, xmlBody, username, password, 60000);
      } catch (err) {
        if (axios.isAxiosError(err) && err.response) {
          console.error(`Hikvision search raw response: ${err.response.data}`);
          if (err.response.status >= 400 && err.response.status < 500) {
            const nonRetryable = new Error(`Hikvision search rejected (HTTP ${err.response.status})`);
            (nonRetryable as any).nonRetryable = true;
            throw nonRetryable;
          }
        }
        throw err;
      }
    },
    {
      retries: env.PLAYBACK_SEARCH_RETRIES,
      baseDelayMs: 500,
      isRetryable: (err) => !(err as any)?.nonRetryable,
      label: `Hikvision search (${channel}, pos=${searchResultPosition})`,
    }
  );

  const parsed = parser.parse(responseData);
  const result = parsed?.CMSearchResult;
  const matchList = result?.matchList?.searchMatchItem ?? result?.matchList?.matchElement;
  const items = matchList ? (Array.isArray(matchList) ? matchList : [matchList]) : [];
  const rawTotalMatches = result?.totalMatches;
  const totalMatches = rawTotalMatches === undefined || rawTotalMatches === ""
    ? Number.NaN
    : Number(rawTotalMatches);
  const responseStatus = result?.responseStatus;
  const responseStatusStrg = String(result?.responseStatusStrg ?? "").trim().toUpperCase();

  const isEnd = responseStatusStrg
    ? responseStatusStrg !== "MORE"
    : responseStatus === false || responseStatus === "false"
      ? true
      : items.length === 0
        ? true
        : Number.isFinite(totalMatches)
          ? searchResultPosition + items.length >= totalMatches
          : items.length < PAGE_SIZE;

  return { items, isEnd };
};

export const searchHikvisionRecordings = async (
  ip: string,
  httpPort: number,
  username: string,
  password: string,
  channel: number,
  startTime: Date,
  endTime: Date,
  timeZone: string = "UTC",
): Promise<RecordingSegment[]> => {
  const url = `http://${ip}:${httpPort}/ISAPI/ContentMgmt/search`;

  const allItems: any[] = [];
  let position = 0;
  const searchID = `{${randomUUID().toUpperCase()}}`;
  let reachedEnd = false;

  for (let page = 0; page < 1000; page++) {
    const { items, isEnd } = await searchPage(url, username, password, channel, startTime, endTime, position, searchID);
    allItems.push(...items);
    if (isEnd || items.length === 0) {
      reachedEnd = true;
      break;
    }
    position += items.length;
  }

  if (!reachedEnd) {
    console.warn(`Hikvision search for ch${channel} hit the pagination safety cap — results may be incomplete.`);
  }

  return allItems
    .map((item: {
      timeSpan?: { startTime?: string; endTime?: string };
      startTime?: string;
      endTime?: string;
      mediaSegmentDescriptor?: { playbackURI?: string };
    }): RecordingSegment | null => {
      const start = item?.timeSpan?.startTime ?? item?.startTime;
      const end = item?.timeSpan?.endTime ?? item?.endTime;
      if (!start || !end) return null;

      const playbackURI = item?.mediaSegmentDescriptor?.playbackURI;

      return {
        channel,
        startTime: parseHikvisionTimestamp(start, timeZone),
        endTime: parseHikvisionTimestamp(end, timeZone),
        ...(playbackURI ? { playbackURI: String(playbackURI) } : {}),
      };
    })
    .filter((s): s is RecordingSegment => s !== null);
};
