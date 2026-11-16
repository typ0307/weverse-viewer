/**
 * Weverse VOD resolver: post -> inKey -> rmcnmv play chain.
 *
 * Public Weverse VODs (no login) resolve to per-resolution signed MP4 URLs via:
 *   1. GET  post/v1.0/post-{id}/preview          -> videoId / infraVideoId
 *   2. POST video/v1.1/vod/{videoId}/inKey        -> inKey
 *   3. GET  rmcnmv/vod/play/v2.0/{infraVideoId}   -> videos.list[].source
 *
 * Requests are HMAC-SHA1 signed per call (public key) and need Origin/Referer.
 * Server-only (uses node:crypto).
 */
import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import type { Resolved, Stream } from "./types";

export type { Resolved, Stream };

const API_BASE = "https://global.apis.naver.com/weverse/wevweb";
const RMC_BASE = "https://global.apis.naver.com/rmcnmv/rmcnmv/vod/play/v2.0";
const SIGNING_KEY = "1b9cb6378d959b45714bec49971ade22e6e24e42";
const APP_ID = "be4d79eb8fc7bd008ee82c8ec4ff6fd4";
const API_HEADERS: Record<string, string> = {
  Accept: "application/json",
  Origin: "https://weverse.io",
  Referer: "https://weverse.io/",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
};


export class WeverseError extends Error {
  constructor(
    message: string,
    public status: number = 400,
  ) {
    super(message);
  }
}

const URL_RE = /^https?:\/\/(?:www\.|m\.)?weverse\.io\/([^/?#]+)\/live\/([\d-]+)/;

export function parseWeverseUrl(url: string) {
  const m = URL_RE.exec(url.trim());
  return m ? { artist: m[1], postId: m[2] } : null;
}

function withQuery(url: string, query: Record<string, string | number>) {
  const parts = Object.entries(query).map(
    ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`,
  );
  if (!parts.length) return url;
  return `${url}${url.includes("?") ? "&" : "?"}${parts.join("&")}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

async function callApi(path: string, body?: string): Promise<Json> {
  const signedPath = withQuery(path, {
    appId: APP_ID,
    language: "en",
    os: "WEB",
    platform: "WEB",
    wpf: "pc",
  });
  const wmsgpad = Date.now();
  const wmd = createHmac("sha1", SIGNING_KEY)
    .update(`${signedPath.slice(0, 255)}${wmsgpad}`)
    .digest("base64");
  const url = withQuery(`${API_BASE}${signedPath}`, { wmsgpad, wmd });

  const headers = { ...API_HEADERS };
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const send = (method: "GET" | "POST", payload?: string) =>
    fetch(url, { method, headers, body: payload, cache: "no-store" });

  let resp = await send(body !== undefined ? "POST" : "GET", body);
  if (resp.status === 405) {
    // GET vs POST mismatch; retry once with the opposite method.
    resp = body !== undefined ? await send("GET") : await send("POST", body ?? "{}");
  }
  if (resp.status === 404) {
    throw new WeverseError("게시물을 찾을 수 없습니다. 주소를 다시 확인해 주세요.", 404);
  }
  if (resp.status === 401 || resp.status === 403) {
    throw new WeverseError("로그인이 필요한 영상이라 재생할 수 없습니다.", 403);
  }
  if (!resp.ok) {
    const text = (await resp.text()).slice(0, 300);
    throw new WeverseError(`Weverse API 오류 (${resp.status}): ${text}`, 502);
  }
  return resp.json();
}

function liveStatus(post: Json) {
  const video = post?.extension?.video ?? {};
  if (video.type === "LIVE") {
    const map: Record<string, string> = {
      ONAIR: "is_live",
      STANDBY: "is_upcoming",
      DELAY: "is_upcoming",
      DONE: "post_live",
    };
    return map[video.status] ?? "is_live";
  }
  return video.liveToVod ? "was_live" : "not_live";
}

export async function resolve(rawUrl: string): Promise<Resolved> {
  const parsed = parseWeverseUrl(rawUrl);
  if (!parsed) {
    throw new WeverseError("올바른 weverse.io/{아티스트}/live/{ID} 주소가 아닙니다.");
  }
  const { artist, postId } = parsed;

  // 1) post
  const post = await callApi(`/post/v1.0/post-${postId}/preview?fieldSet=postV1`);

  switch (liveStatus(post)) {
    case "is_upcoming":
      throw new WeverseError("아직 시작하지 않은 라이브입니다.", 409);
    case "is_live":
      throw new WeverseError("진행 중인 라이브입니다. 아직 다시보기가 생성되지 않았습니다.", 409);
    case "post_live":
      throw new WeverseError("라이브가 종료되었지만 다시보기 VOD가 아직 준비되지 않았습니다.", 409);
  }

  const video = post?.extension?.video;
  if (!video) throw new WeverseError("이 게시물에서 영상을 찾을 수 없습니다.", 404);
  if (video.paid || video.membershipOnly) {
    throw new WeverseError("멤버십 한정(로그인 필요) 영상은 지원하지 않습니다.", 403);
  }

  // 2) inKey
  const { inKey } = await callApi(`/video/v1.1/vod/${video.videoId}/inKey?preview=false`, "{}");

  // 3) play v2.0
  const playUrl = withQuery(`${RMC_BASE}/${video.infraVideoId}`, {
    key: inKey,
    sid: String(video.serviceId ?? "2070"),
    pid: randomUUID(),
    nonce: Date.now(),
    devt: "html5_pc",
    prv: "N",
    aup: "N",
    stpb: "N",
    cpl: "en",
    env: "prod",
    lc: "en",
    adi: '[{"adSystem":"null"}]',
    adu: "/",
  });
  const resp = await fetch(playUrl, { headers: API_HEADERS, cache: "no-store" });
  if (!resp.ok) {
    throw new WeverseError(`재생 정보 API 오류 (${resp.status})`, 502);
  }
  const info = await resp.json();

  const resolutions: Stream[] = [];
  for (const v of info?.videos?.list ?? []) {
    if (!v?.source) continue;
    const enc = v.encodingOption ?? {};
    const br = v.bitrate ?? {};
    resolutions.push({
      url: v.source,
      label: enc.name ?? (enc.height ? `${enc.height}P` : String(enc.id ?? "?")),
      width: enc.width ?? null,
      height: enc.height ?? null,
      size: v.size ?? null,
      vbr: br.video ?? null,
      abr: br.audio ?? null,
    });
  }
  resolutions.sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.width ?? 0) - (a.width ?? 0));
  if (!resolutions.length) throw new WeverseError("재생 가능한 스트림이 없습니다.", 404);

  const thumbnail =
    post?.extension?.mediaInfo?.thumbnail?.url ??
    info?.meta?.cover?.source ??
    null;
  const duration = Number(info?.meta?.duration ?? video.playTime ?? 0) || null;

  return {
    title: post?.extension?.mediaInfo?.title || post?.title || "",
    artist: post?.community?.communityName || artist,
    postId,
    thumbnail,
    duration,
    resolutions,
  };
}
