"""Optional sidecar Range proxy for Weverse VOD MP4 playback.

Direct playback of the signed CDN URL usually works (verified: the Akamai/pstatic
host answers 200/206 `video/mp4` with `Accept-Ranges: bytes` and no Referer check).
If a browser/environment blocks direct playback (Referer/CORS/token expiry), run
this proxy and point the player at `http://localhost:PORT/?url=...`.

The proxy forwards `Range` headers to the CDN with the proper `Referer`/`Origin`,
adds CORS headers, and re-resolves the VOD URL when the upstream returns 403
(token expiry) or 401.
"""

import argparse
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import weverse_api as api

CDN_HEADERS = {
    "Referer": "https://weverse.io/",
    "Origin": "https://weverse.io",
    "User-Agent": "Mozilla/5.0",
}


class _Resolver:
    """Caches resolution keyed by the original weverse URL, re-resolving on 403."""

    def __init__(self):
        self._lock = threading.Lock()
        self._cache = {}  # weverse_url -> (resolution_label, cdn_url)

    def resolve(self, weverse_url, label=None):
        key = weverse_url
        with self._lock:
            cached = self._cache.get(key)
            if cached:
                return cached[1]
        data = api.resolve(weverse_url)
        streams = data["resolutions"]
        if not streams:
            raise RuntimeError("No playable streams")
        if label:
            for s in streams:
                if s["label"] == label:
                    cdn_url = s["url"]
                    break
            else:
                cdn_url = streams[0]["url"]
        else:
            cdn_url = streams[0]["url"]
        with self._lock:
            self._cache[key] = (label, cdn_url)
        return cdn_url

    def invalidate(self, weverse_url):
        with self._lock:
            self._cache.pop(weverse_url, None)


class ProxyHandler(BaseHTTPRequestHandler):
    resolver = _Resolver()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)
        weverse_url = (qs.get("url") or [""])[0]
        label = (qs.get("label") or [None])[0]
        if not weverse_url:
            self.send_error(400, "Missing ?url=<weverse live url>")
            return

        cdn_url = self.resolver.resolve(weverse_url, label)

        headers = dict(CDN_HEADERS)
        if self.headers.get("Range"):
            headers["Range"] = self.headers["Range"]

        try:
            import requests

            upstream = requests.get(cdn_url, headers=headers, stream=True, timeout=30)

            if upstream.status_code in (401, 403):
                self.resolver.invalidate(weverse_url)
                cdn_url = self.resolver.resolve(weverse_url, label)
                upstream.close()
                upstream = requests.get(cdn_url, headers=headers, stream=True, timeout=30)

            self.send_response(upstream.status_code)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Range")
            for k, v in upstream.headers.items():
                if k.lower() in ("content-length", "content-range", "content-type", "accept-ranges"):
                    self.send_header(k, v)
            self.end_headers()
            for chunk in upstream.iter_content(chunk_size=64 * 1024):
                if chunk:
                    self.wfile.write(chunk)
            upstream.close()
        except Exception as e:
            self.send_error(502, f"Proxy error: {e}")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Range")
        self.end_headers()

    def log_message(self, fmt, *args):
        pass


def main():
    p = argparse.ArgumentParser(description="Weverse VOD Range proxy")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--host", default="127.0.0.1")
    args = p.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), ProxyHandler)
    print(f"Proxy listening on http://{args.host}:{args.port}/?url=<weverse live url>")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
