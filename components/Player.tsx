"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Stream } from "@/lib/types";
import { fmtTime } from "@/lib/format";
import * as I from "./icons";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const HIDE_DELAY = 2800;

type Props = {
  postId: string;
  title: string;
  poster: string | null;
  streams: Stream[];
  quality: number;
  onQualityChange: (i: number) => void;
  flipped: boolean;
  onFlipChange: (v: boolean) => void;
  onReload: () => Promise<void>;
};

type FsDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void>;
};
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };

function readNum(key: string, fallback: number) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : Number(v);
  } catch {
    return fallback;
  }
}

export default function Player({
  postId,
  title,
  poster,
  streams,
  quality,
  onQualityChange,
  flipped,
  onFlipChange,
  onReload,
}: Props) {
  const stream = streams[quality] ?? streams[0];
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [visible, setVisible] = useState(true);
  const [menu, setMenu] = useState<null | "quality" | "speed">(null);
  const [nativeFs, setNativeFs] = useState(false);
  const [pseudoFs, setPseudoFs] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [scrub, setScrub] = useState<number | null>(null);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [flash, setFlash] = useState<{ id: number; text: string; side: "l" | "r" | "c"; ms?: number } | null>(null);

  const fullscreen = nativeFs || pseudoFs;

  // resume position/state across src changes (quality switch, token reload)
  const resume = useRef({ time: 0, play: true });
  const posKey = `wv.pos.${postId}`;
  const restoredPos = useRef(false);
  const lastSave = useRef(0);

  const savePosition = useCallback(() => {
    if (!restoredPos.current) return;
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    try {
      if (v.currentTime < 5 || v.ended) localStorage.removeItem(posKey);
      else localStorage.setItem(posKey, String(Math.floor(v.currentTime)));
    } catch {}
  }, [posKey]);

  // Save on tab close / hide / switching to another video.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden") savePosition();
    };
    window.addEventListener("pagehide", savePosition);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      savePosition();
      window.removeEventListener("pagehide", savePosition);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [savePosition]);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tapTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastTap = useRef({ t: 0, zone: "" });
  const pointerType = useRef("mouse");

  /* ---------- controls visibility ---------- */
  const poke = useCallback(() => {
    setVisible(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      const v = videoRef.current;
      if (v && !v.paused) setVisible(false);
    }, HIDE_DELAY);
  }, []);

  useEffect(() => {
    if (!playing || menu) {
      clearTimeout(hideTimer.current);
      setVisible(true);
    } else {
      poke();
    }
  }, [playing, menu, poke]);

  /* ---------- restore volume ---------- */
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const vol = Math.min(1, Math.max(0, readNum("wv.volume", 1)));
    v.volume = vol;
    setVolume(vol);
  }, []);

  /* ---------- src change => remember position ---------- */
  const prevUrl = useRef(stream.url);
  if (prevUrl.current !== stream.url) {
    const v = videoRef.current;
    if (v) resume.current = { time: v.currentTime, play: !v.paused || resume.current.play };
    prevUrl.current = stream.url;
  }

  const tryPlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.play().catch(() => setPlaying(false));
  }, []);

  /* ---------- video events ---------- */
  const onLoadedMetadata = () => {
    const v = videoRef.current!;
    setDuration(v.duration);
    setError(false);
    if (!restoredPos.current) {
      restoredPos.current = true;
      const saved = readNum(posKey, 0);
      if (saved >= 5 && saved < v.duration - 5) {
        resume.current.time = saved;
        setFlash({ id: Date.now(), text: `${fmtTime(saved)}부터 이어보기`, side: "c", ms: 2200 });
      } else if (saved > 0) {
        try {
          localStorage.removeItem(posKey);
        } catch {}
      }
    }
    if (resume.current.time > 0) v.currentTime = Math.min(resume.current.time, v.duration - 0.5);
    v.playbackRate = rate;
    if (resume.current.play) tryPlay();
  };
  const onTimeUpdate = () => {
    const v = videoRef.current!;
    setTime(v.currentTime);
    if (Date.now() - lastSave.current > 5000) {
      lastSave.current = Date.now();
      savePosition();
    }
    if (v.buffered.length) {
      // buffered range that contains the playhead
      for (let i = 0; i < v.buffered.length; i++) {
        if (v.buffered.start(i) <= v.currentTime + 0.5 && v.buffered.end(i) >= v.currentTime) {
          setBuffered(v.buffered.end(i));
          break;
        }
      }
    }
  };

  /* ---------- actions ---------- */
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      resume.current.play = true;
      tryPlay();
    } else {
      resume.current.play = false;
      v.pause();
    }
  }, [tryPlay]);

  const seekBy = useCallback((d: number, side: "l" | "r" | "c" = d < 0 ? "l" : "r") => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    v.currentTime = Math.min(Math.max(0, v.currentTime + d), v.duration);
    setTime(v.currentTime);
    setFlash({ id: Date.now(), text: `${d > 0 ? "+" : "−"}${Math.abs(d)}초`, side });
  }, []);

  const setVol = useCallback((vol: number) => {
    const v = videoRef.current;
    if (!v) return;
    vol = Math.min(1, Math.max(0, vol));
    v.volume = vol;
    v.muted = vol === 0;
    try {
      localStorage.setItem("wv.volume", String(vol));
    } catch {}
  }, []);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    if (!v.muted && v.volume === 0) v.volume = 0.5;
  }, []);

  const changeRate = (r: number) => {
    const v = videoRef.current;
    if (v) v.playbackRate = r;
    setRate(r);
    setMenu(null);
  };

  const toggleFullscreen = useCallback(async () => {
    const d = document as FsDoc;
    const el = wrapRef.current as FsEl | null;
    if (!el) return;
    if (d.fullscreenElement || d.webkitFullscreenElement) {
      await (d.exitFullscreen?.() ?? d.webkitExitFullscreen?.());
      return;
    }
    try {
      if (el.requestFullscreen) await el.requestFullscreen();
      else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
      else throw new Error("fullscreen unsupported");
      setPseudoFs(false);
      return;
    } catch {
      /* fall through to pseudo fullscreen */
    }
    // iPhone Safari: no element fullscreen → fill the viewport ourselves so the flip survives
    setPseudoFs(true);
  }, []);

  // Fill only the current browser window (e.g. a half-screen split), without
  // taking over the whole monitor like native fullscreen does.
  const toggleWindowFill = useCallback(async () => {
    if (pseudoFs) {
      setPseudoFs(false);
      return;
    }
    const d = document as FsDoc;
    if (d.fullscreenElement || d.webkitFullscreenElement) {
      await (d.exitFullscreen?.() ?? d.webkitExitFullscreen?.());
    }
    setPseudoFs(true);
  }, [pseudoFs]);

  const rotate = useCallback(() => {
    const next = (rotation + 90) % 360;
    setRotation(next);
    setFlash({ id: Date.now(), text: `${next}° 회전`, side: "c" });
  }, [rotation]);

  /* ---------- stage size (for fitting rotated video) ---------- */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setStage({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onChange = () => {
      const d = document as FsDoc;
      setNativeFs(!!(d.fullscreenElement || d.webkitFullscreenElement));
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, []);

  useEffect(() => {
    if (!pseudoFs) return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prev;
    };
  }, [pseudoFs]);

  const reload = useCallback(async () => {
    const v = videoRef.current;
    if (v && v.currentTime > 0) resume.current = { time: v.currentTime, play: true };
    setReloading(true);
    try {
      await onReload();
      setError(false);
    } finally {
      setReloading(false);
    }
  }, [onReload]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable=true]")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const v = videoRef.current;
      if (!v) return;
      let handled = true;
      switch (e.key.toLowerCase()) {
        case " ":
        case "k":
          togglePlay();
          break;
        case "arrowleft":
          seekBy(-5);
          break;
        case "arrowright":
          seekBy(5);
          break;
        case "j":
          seekBy(-10);
          break;
        case "l":
          seekBy(10);
          break;
        case "arrowup":
          setVol(v.volume + 0.1);
          break;
        case "arrowdown":
          setVol(v.volume - 0.1);
          break;
        case "m":
          toggleMute();
          break;
        case "f":
          toggleFullscreen();
          break;
        case "t":
          toggleWindowFill();
          break;
        case "r":
          if (e.shiftKey) rotate();
          else onFlipChange(!flipped);
          break;
        case "escape":
          if (pseudoFs) setPseudoFs(false);
          else if (menu) setMenu(null);
          else handled = false;
          break;
        default:
          handled = false;
      }
      if (handled) {
        e.preventDefault();
        poke();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, seekBy, setVol, toggleMute, toggleFullscreen, toggleWindowFill, rotate, onFlipChange, flipped, pseudoFs, menu, poke]);

  /* ---------- stage taps / clicks ---------- */
  const onStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (menu) {
      setMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = (e.clientX - rect.left) / rect.width;
    const zone = rx < 0.33 ? "l" : rx > 0.67 ? "r" : "c";
    const now = Date.now();
    const isDouble = now - lastTap.current.t < 280 && lastTap.current.zone === zone;
    lastTap.current = { t: now, zone };
    clearTimeout(tapTimer.current);

    if (isDouble) {
      lastTap.current.t = 0;
      if (zone === "c" || pointerType.current === "mouse") toggleFullscreen();
      else seekBy(zone === "l" ? -10 : 10);
      return;
    }
    tapTimer.current = setTimeout(() => {
      if (pointerType.current === "mouse") {
        togglePlay();
        poke();
      } else if (visible && playing) {
        clearTimeout(hideTimer.current);
        setVisible(false);
      } else {
        poke();
      }
    }, pointerType.current === "mouse" ? 200 : 260);
  };

  /* ---------- seek bar ---------- */
  const ratioAt = (clientX: number) => {
    const r = trackRef.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  };
  const onTrackDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setScrub(ratioAt(e.clientX) * duration);
  };
  const onTrackMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = ratioAt(e.clientX);
    setHover({ x: r, t: r * duration });
    if (scrub !== null) setScrub(r * duration);
  };
  const onTrackUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrub === null) return;
    const t = ratioAt(e.clientX) * duration;
    const v = videoRef.current;
    if (v) v.currentTime = t;
    setTime(t);
    setScrub(null);
  };

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), flash.ms ?? 650);
    return () => clearTimeout(t);
  }, [flash]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest("[data-menu]")) setMenu(null);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);

  const shown = scrub ?? time;
  const pct = duration ? (shown / duration) * 100 : 0;
  const bufPct = duration ? (buffered / duration) * 100 : 0;
  const effVol = muted ? 0 : volume;
  const ratio = stream.width && stream.height ? `${stream.width} / ${stream.height}` : "16 / 9";
  const hideCursor = fullscreen && !visible;

  // Fit the (possibly rotated) video inside the stage without cropping.
  // The element box is sized to the unrotated video, then rotated around the
  // stage center; flip is applied outermost so mirror mode stays viewer-relative.
  const videoAspect = stream.width && stream.height ? stream.width / stream.height : 16 / 9;
  const shownAspect = rotation % 180 ? 1 / videoAspect : videoAspect;
  const fitW = stage.w && stage.h ? Math.min(stage.w, stage.h * shownAspect) : 0;
  const fitH = fitW ? fitW / shownAspect : 0;
  const videoBox = rotation % 180 ? { width: fitH, height: fitW } : { width: fitW, height: fitH };

  return (
    <div
      ref={wrapRef}
      className={[
        "group/player isolate overflow-hidden bg-black select-none",
        fullscreen ? "fixed inset-0 z-[100] h-dvh w-screen" : "relative w-full max-h-[68dvh] rounded-2xl shadow-2xl ring-1 shadow-black/50 ring-white/10 sm:max-h-[min(78dvh,900px)]",
        hideCursor ? "cursor-none" : "",
      ].join(" ")}
      style={fullscreen ? undefined : { aspectRatio: ratio }}
      onPointerMove={(e) => {
        pointerType.current = e.pointerType;
        if (e.pointerType === "mouse") poke();
      }}
      onPointerDown={(e) => (pointerType.current = e.pointerType)}
      onMouseLeave={() => playing && !menu && setVisible(false)}
    >
      {/* blurred poster backdrop fills letterbox area */}
      {poster && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={poster}
          alt=""
          className="pointer-events-none absolute inset-0 -z-10 h-full w-full scale-125 object-cover opacity-40 blur-3xl"
        />
      )}

      <video
        ref={videoRef}
        src={stream.url}
        poster={poster ?? undefined}
        preload="auto"
        playsInline
        autoPlay
        disablePictureInPicture
        className="absolute object-contain transition-transform duration-300 ease-out"
        style={{
          left: "50%",
          top: "50%",
          width: fitW ? videoBox.width : "100%",
          height: fitH ? videoBox.height : "100%",
          transform: `translate(-50%, -50%) ${flipped ? "scaleX(-1) " : ""}rotate(${rotation}deg)`,
        }}
        onLoadedMetadata={onLoadedMetadata}
        onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={onTimeUpdate}
        onProgress={onTimeUpdate}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          setPlaying(false);
          savePosition();
        }}
        onEnded={() => {
          setPlaying(false);
          savePosition();
        }}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onCanPlay={() => setWaiting(false)}
        onSeeked={() => setWaiting(false)}
        onVolumeChange={(e) => {
          setVolume(e.currentTarget.volume);
          setMuted(e.currentTarget.muted);
        }}
        onRateChange={(e) => setRate(e.currentTarget.playbackRate)}
        onError={() => {
          setError(true);
          setWaiting(false);
        }}
      />

      {/* click / tap surface */}
      <div className="absolute inset-0" onClick={onStageClick} />

      {/* spinner */}
      {waiting && !error && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="h-12 w-12 animate-spin rounded-full border-[3px] border-white/20 border-t-white" />
        </div>
      )}

      {/* seek flash */}
      {flash && (
        <div
          key={flash.id}
          className={[
            "pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full bg-black/55 px-4 py-2 text-sm font-semibold text-white backdrop-blur",
            flash.side === "l" ? "left-[12%]" : flash.side === "r" ? "right-[12%]" : "left-1/2 -translate-x-1/2",
          ].join(" ")}
        >
          {flash.text}
        </div>
      )}

      {/* center play button */}
      {!error && !waiting && (!playing || (visible && pointerType.current !== "mouse")) && (
        <button
          type="button"
          aria-label={playing ? "일시정지" : "재생"}
          onClick={togglePlay}
          className="absolute left-1/2 top-1/2 grid h-16 w-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white/15 text-white ring-1 ring-white/25 backdrop-blur-md transition hover:scale-105 hover:bg-white/25 sm:h-20 sm:w-20"
        >
          {playing ? <I.Pause width={30} height={30} /> : <I.Play width={30} height={30} className="translate-x-0.5" />}
        </button>
      )}

      {/* error overlay */}
      {error && (
        <div className="absolute inset-0 grid place-items-center bg-black/70 p-6 text-center backdrop-blur-sm">
          <div className="max-w-xs">
            <I.Alert width={36} height={36} className="mx-auto text-accent" />
            <p className="mt-3 font-semibold">재생에 실패했어요</p>
            <p className="mt-1 text-sm text-white/60">재생 링크가 만료되었을 수 있어요. 다시 불러오면 보던 위치부터 이어서 재생합니다.</p>
            <button
              type="button"
              onClick={reload}
              disabled={reloading}
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-white/90 disabled:opacity-60"
            >
              <I.Refresh width={16} height={16} className={reloading ? "animate-spin" : ""} />
              다시 불러오기
            </button>
          </div>
        </div>
      )}

      {/* top bar (fullscreen) */}
      {fullscreen && (
        <div
          className={[
            "pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/75 to-transparent px-5 pb-10 pt-[max(1rem,env(safe-area-inset-top))] transition-opacity duration-300",
            visible ? "opacity-100" : "opacity-0",
          ].join(" ")}
        >
          <p className="truncate text-base font-semibold text-white drop-shadow">{title}</p>
        </div>
      )}

      {/* bottom controls */}
      <div
        className={[
          "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-3 pt-14 transition-opacity duration-300 sm:px-4",
          fullscreen ? "pb-[max(0.75rem,env(safe-area-inset-bottom))]" : "pb-2.5",
          visible || error ? "opacity-100" : "pointer-events-none opacity-0",
        ].join(" ")}
      >
        {/* seek bar */}
        <div
          ref={trackRef}
          className="group/track relative flex h-5 cursor-pointer touch-none items-center"
          onPointerDown={onTrackDown}
          onPointerMove={onTrackMove}
          onPointerUp={onTrackUp}
          onPointerLeave={() => setHover(null)}
          role="slider"
          aria-label="재생 위치"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(shown)}
        >
          <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/20 transition-[height] group-hover/track:h-1.5">
            <div className="absolute inset-y-0 left-0 bg-white/35" style={{ width: `${bufPct}%` }} />
            <div
              className="absolute inset-y-0 left-0 bg-gradient-to-r from-accent to-accent-2"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div
            className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-white shadow ring-4 ring-accent/30 transition-transform group-hover/track:scale-110"
            style={{ left: `${pct}%` }}
          />
          {hover && duration > 0 && (
            <div
              className="pointer-events-none absolute bottom-6 -translate-x-1/2 rounded-md bg-black/80 px-2 py-1 text-xs font-medium tabular-nums text-white"
              style={{ left: `clamp(24px, ${hover.x * 100}%, calc(100% - 24px))` }}
            >
              {fmtTime(scrub ?? hover.t)}
            </div>
          )}
        </div>

        {/* buttons */}
        <div className="mt-1 flex items-center gap-0.5 text-white sm:gap-1">
          <CtrlBtn label={playing ? "일시정지 (K)" : "재생 (K)"} onClick={togglePlay}>
            {playing ? <I.Pause /> : <I.Play />}
          </CtrlBtn>
          <CtrlBtn label="10초 뒤로 (J)" onClick={() => seekBy(-10)} className="max-sm:hidden">
            <I.Back10 />
          </CtrlBtn>
          <CtrlBtn label="10초 앞으로 (L)" onClick={() => seekBy(10)} className="max-sm:hidden">
            <I.Fwd10 />
          </CtrlBtn>

          <div className="group/vol hidden items-center sm:flex">
            <CtrlBtn label={muted ? "음소거 해제 (M)" : "음소거 (M)"} onClick={toggleMute}>
              {effVol === 0 ? <I.Muted /> : <I.Volume />}
            </CtrlBtn>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={effVol}
              onChange={(e) => setVol(Number(e.target.value))}
              aria-label="볼륨"
              className="vol hidden w-0 opacity-0 transition-all duration-200 group-hover/vol:w-20 group-hover/vol:opacity-100 focus:w-20 focus:opacity-100 sm:block"
              style={{ "--p": `${effVol * 100}%` } as React.CSSProperties}
            />
          </div>

          <span className="ml-1.5 whitespace-nowrap text-xs font-medium tabular-nums text-white/90 sm:text-[13px]">
            {fmtTime(shown)} <span className="text-white/45">/ {fmtTime(duration)}</span>
          </span>

          <div className="flex-1" />

          <CtrlBtn
            label={flipped ? "좌우반전 끄기 (R)" : "좌우반전 켜기 (R)"}
            onClick={() => onFlipChange(!flipped)}
            active={flipped}
          >
            <I.Flip />
          </CtrlBtn>

          <CtrlBtn
            label={`90° 회전 (Shift+R)${rotation ? ` · 현재 ${rotation}°` : ""}`}
            onClick={rotate}
            active={rotation !== 0}
          >
            <I.Rotate />
          </CtrlBtn>

          <div className="relative" data-menu>
            <button
              type="button"
              onClick={() => setMenu(menu === "speed" ? null : "speed")}
              className="h-9 rounded-lg px-2 text-xs font-semibold tabular-nums text-white/90 transition hover:bg-white/10 sm:text-[13px]"
              aria-label="재생 속도"
            >
              {rate}x
            </button>
            {menu === "speed" && (
              <Menu title="재생 속도">
                {SPEEDS.map((s) => (
                  <MenuItem key={s} active={s === rate} onClick={() => changeRate(s)}>
                    {s === 1 ? "보통" : `${s}x`}
                  </MenuItem>
                ))}
              </Menu>
            )}
          </div>

          <div className="relative" data-menu>
            <button
              type="button"
              onClick={() => setMenu(menu === "quality" ? null : "quality")}
              className="flex h-9 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-white/90 transition hover:bg-white/10 sm:text-[13px]"
              aria-label="화질"
            >
              <I.Gear width={16} height={16} />
              <span className="hidden sm:inline">{stream.label}</span>
            </button>
            {menu === "quality" && (
              <Menu title="화질">
                {streams.map((s, i) => (
                  <MenuItem
                    key={s.url}
                    active={i === quality}
                    onClick={() => {
                      onQualityChange(i);
                      setMenu(null);
                    }}
                  >
                    {s.label}
                    {i === 0 && <span className="ml-1.5 rounded bg-accent px-1 text-[10px] font-bold">HD</span>}
                  </MenuItem>
                ))}
              </Menu>
            )}
          </div>

          <CtrlBtn
            label={pseudoFs ? "창 채우기 종료 (T)" : "창 채우기 (T)"}
            onClick={toggleWindowFill}
            active={pseudoFs}
            className="max-sm:hidden"
          >
            <I.WindowFill />
          </CtrlBtn>

          <CtrlBtn label={nativeFs ? "전체화면 종료 (F)" : "전체화면 (F)"} onClick={toggleFullscreen}>
            {nativeFs ? <I.Shrink /> : <I.Expand />}
          </CtrlBtn>
        </div>
      </div>
    </div>
  );
}

function CtrlBtn({
  label,
  onClick,
  active,
  className = "",
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={[
        "grid h-9 w-9 shrink-0 place-items-center rounded-lg transition hover:bg-white/10 active:scale-95",
        active ? "text-accent" : "text-white",
        className,
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function Menu({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="absolute bottom-11 right-0 z-10 min-w-36 overflow-hidden rounded-xl bg-neutral-900/95 p-1 shadow-xl ring-1 ring-white/10 backdrop-blur-xl">
      <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-white/40">{title}</p>
      {children}
    </div>
  );
}

function MenuItem({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition hover:bg-white/10",
        active ? "font-semibold text-white" : "text-white/75",
      ].join(" ")}
    >
      <span className="w-4">{active && <I.Check width={14} height={14} className="text-accent" />}</span>
      {children}
    </button>
  );
}
