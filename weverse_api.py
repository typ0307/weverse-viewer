"""Weverse VOD resolver: post -> inKey -> rmcnmv play chain.

Native port of the public API flow (reference: yt-dlp `yt_dlp/extractor/weverse.py`).

Public Weverse VODs (no login) resolve to per-resolution signed MP4 URLs via:
  1. POST post/v1.0/post-{id}/preview   (no-auth variant)           -> videoId / infraVideoId
  2. POST video/v1.1/vod/{videoId}/inKey -> inKey
  3. GET  rmcnmv/vod/play/v2.0/{infraVideoId}?key=...&...          -> videos.list[].source

Requires request-time HMAC-SHA1 signing (public key) + Origin/Referer headers.
"""

import base64
import hashlib
import hmac
import re
import time
import uuid
import urllib.parse

import requests

API_BASE = "https://global.apis.naver.com/weverse/wevweb"
RMC_BASE = "https://global.apis.naver.com/rmcnmv/rmcnmv/vod/play/v2.0"
SIGNING_KEY = b"1b9cb6378d959b45714bec49971ade22e6e24e42"
APP_ID = "be4d79eb8fc7bd008ee82c8ec4ff6fd4"
API_HEADERS = {
    "Accept": "application/json",
    "Origin": "https://weverse.io",
    "Referer": "https://weverse.io/",
}


class WeverseError(Exception):
    """Base error. `status` carries the HTTP status (or None)."""

    def __init__(self, message, status=None, live_status=None, membership=False):
        super().__init__(message)
        self.status = status
        self.live_status = live_status
        self.membership = membership


def _update_query(url, query):
    """Append (percent-encoded) query params to a path/url string."""
    if not query:
        return url
    sep = "&" if "?" in url else "?"
    parts = [f"{urllib.parse.quote(str(k), safe='')}={urllib.parse.quote(str(v), safe='')}" for k, v in query.items()]
    return f"{url}{sep}{'&'.join(parts)}"


def _api_key(path, extra_query):
    path = _update_query(path, extra_query)
    wmsgpad = int(time.time() * 1000)
    return path, wmsgpad


def _call_api(session, path, data=None, timeout=30):
    """Signed call to the wevweb API base. Returns parsed JSON."""
    path, wmsgpad = _api_key(path, {
        "appId": APP_ID,
        "language": "en",
        "os": "WEB",
        "platform": "WEB",
        "wpf": "pc",
    })
    message = f"{path[:255]}{wmsgpad}".encode()
    wmd = base64.b64encode(
        hmac.new(SIGNING_KEY, message, digestmod=hashlib.sha1).digest()
    ).decode()
    url = f"{API_BASE}{path}"
    headers = dict(API_HEADERS)
    if data is not None:
        headers["Content-Type"] = "application/json"
    resp = session.request(
        "POST" if data is not None else "GET",
        url,
        params={"wmsgpad": wmsgpad, "wmd": wmd},
        headers=headers,
        data=data,
        timeout=timeout,
    )
    if resp.status_code == 405:
        # GET vs POST mismatch; retry once with the opposite method.
        method = "GET" if data is not None else "POST"
        resp = session.request(
            method, url, params={"wmsgpad": wmsgpad, "wmd": wmd},
            headers=headers, data=data or b"{}", timeout=timeout,
        )
    if resp.status_code != 200:
        raise WeverseError(
            f"API error {resp.status_code}: {resp.text[:300]}", status=resp.status_code
        )
    return resp.json()


def _availability(data):
    video = ((data or {}).get("extension") or {}).get("video") or {}
    return bool(video.get("paid")) or bool(video.get("membershipOnly"))


def resolve(url):
    """Resolve a weverse.io/{artist}/live/{id} URL to a list of Stream dicts.

    Returns {"title": str, "resolutions": [ {label,url,width,height,vbr,abr,filesize} ]}
    Order by resolution descending. Raises WeverseError on failure.
    """
    m = re.match(r"https?://(?:www\.|m\.)?weverse\.io/([^/?#]+)/live/([\d-]+)", url)
    if not m:
        raise WeverseError("Not a valid weverse.io/live/ URL")
    artist, post_id = m.group(1), m.group(2)

    session = requests.Session()
    session.headers.setdefault("User-Agent", "Mozilla/5.0")

    # 1) post API
    post = _call_api(session, f"/post/v1.0/post-{post_id}/preview?fieldSet=postV1")

    live_status = _extract_live_status(post)
    if live_status == "is_upcoming":
        raise WeverseError("Livestream has not yet started", live_status=live_status)
    if live_status == "is_live":
        raise WeverseError(
            "진행중인 라이브입니다. 아직 다시보기가 생성되지 않았습니다.",
            live_status=live_status,
        )
    if live_status == "post_live":
        raise WeverseError(
            "라이브가 종료되었지만 다시보기 VOD가 아직 준비되지 않았습니다.",
            live_status=live_status,
        )

    if _availability(post):
        raise WeverseError(
            "멤버십 한정(로그인 필요) 영상입니다. 현재 로그인을 지원하지 않습니다.",
            membership=True,
        )

    video = post["extension"]["video"]
    api_video_id = video["videoId"]
    infra_video_id = video["infraVideoId"]
    title = _extract_title(post)
    service_id = str(video.get("serviceId") or "2070")

    # 2) inKey
    in_key = _call_api(
        session, f"/video/v1.1/vod/{api_video_id}/inKey?preview=false",
        data=b"{}",
    )["inKey"]

    # 3) play v2.0
    play_url = f"{RMC_BASE}/{infra_video_id}"
    query = {
        "key": in_key,
        "sid": service_id,
        "pid": str(uuid.uuid4()),
        "nonce": int(time.time() * 1000),
        "devt": "html5_pc",
        "prv": "Y" if _membership_only(post) else "N",
        "aup": "N",
        "stpb": "N",
        "cpl": "en",
        "env": "prod",
        "lc": "en",
        "adi": '[{"adSystem":"null"}]',
        "adu": "/",
    }
    play_url = _update_query(play_url, query)
    resp = session.get(play_url, headers=API_HEADERS, timeout=30)
    if resp.status_code != 200:
        raise WeverseError(f"play API error {resp.status_code}: {resp.text[:300]}", status=resp.status_code)
    video_info = resp.json()

    streams = []
    for v in (video_info.get("videos") or {}).get("list") or []:
        src = v.get("source")
        if not src:
            continue
        enc = v.get("encodingOption") or {}
        br = v.get("bitrate") or {}
        w, h = enc.get("width"), enc.get("height")
        label = enc.get("name") or (f"{h}p" if h else str(enc.get("id") or "?"))
        streams.append({
            "url": src,
            "label": label,
            "resolution": (w or 0, h or 0),
            "width": w,
            "height": h,
            "size": v.get("size"),
            "vbr": br.get("video"),
            "abr": br.get("audio"),
        })

    streams.sort(key=lambda s: (s["resolution"][1] or 0, s["resolution"][0] or 0), reverse=True)
    return {"title": title, "resolutions": streams}


def _extract_title(data):
    try:
        return ((data.get("extension") or {}).get("mediaInfo") or {}).get("title") or data.get("title")
    except Exception:
        return ""


def _membership_only(data):
    try:
        video = (data.get("extension") or {}).get("video") or {}
        return bool(video.get("membershipOnly"))
    except Exception:
        return False


def _extract_live_status(data):
    try:
        video = (data.get("extension") or {}).get("video") or {}
    except Exception:
        video = {}
    if video.get("type") == "LIVE":
        status_map = {"ONAIR": "is_live", "STANDBY": "is_upcoming", "DELAY": "is_upcoming", "DONE": "post_live"}
        return status_map.get(video.get("status"), "is_live")
    return "was_live" if video.get("liveToVod") else "not_live"


if __name__ == "__main__":
    import sys
    sample = sys.argv[1] if len(sys.argv) > 1 else "https://weverse.io/hearts2hearts/live/3-239216023"
    try:
        result = resolve(sample)
        print("title:", result["title"])
        print("resolutions:", len(result["resolutions"]))
        for s in result["resolutions"]:
            print(f"  {s['label']}  {s['width']}x{s['height']}  size={s['size']}  vbr={s['vbr']}  url={s['url'][:120]}")
    except WeverseError as e:
        print(f"ERROR: {e} (status={e.status})")
        sys.exit(1)