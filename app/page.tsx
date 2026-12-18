"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Player from "@/components/Player";
import * as I from "@/components/icons";
import type { Resolved } from "@/lib/types";
import { fmtKbps, fmtSize, fmtTime } from "@/lib/format";

type HistoryItem = {
  url: string;
  title: string;
  artist: string;
  thumbnail: string | null;
  duration: number | null;
  at: number;
};

const EXAMPLE = "https://weverse.io/hearts2hearts/live/3-239216023";
const URL_RE = /^https?:\/\/(?:www\.|m\.)?weverse\.io\/[^/?#]+\/live\/[\d-]+/;

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

async function fetchResolve(url: string): Promise<Resolved> {
  const res = await fetch(`/api/resolve?url=${encodeURIComponent(url)}`, { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `요청 실패 (${res.status})`);
  return data as Resolved;
}

export default function Home() {
  const [input, setInput] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [data, setData] = useState<Resolved | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quality, setQuality] = useState(0);
  const [flipped, setFlipped] = useState(true);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const reqId = useRef(0);

  const open = useCallback(async (raw: string) => {
    const url = raw.trim();
    if (!url) return;
    if (!URL_RE.test(url)) {
      setError("weverse.io/{아티스트}/live/{ID} 형식의 주소를 입력해 주세요.");
      return;
    }
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const r = await fetchResolve(url);
      if (id !== reqId.current) return;
      setData(r);
      setSourceUrl(url);
      setInput(url);
      setQuality(0);
      const sp = new URLSearchParams({ v: url });
      window.history.replaceState(null, "", `?${sp}`);
      setHistory((h) => {
        const next = [
          { url, title: r.title, artist: r.artist, thumbnail: r.thumbnail, duration: r.duration, at: Date.now() },
          ...h.filter((x) => x.url !== url),
        ].slice(0, 12);
        save("wv.history", next);
        return next;
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      if (id === reqId.current) setError((e as Error).message);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, []);

  // initial: restore prefs + deep link (?v=)
  useEffect(() => {
    setHistory(load<HistoryItem[]>("wv.history", []));
    setFlipped(load("wv.flip", true));
    const v = new URLSearchParams(window.location.search).get("v");
    if (v) {
      setInput(v);
      open(v);
    }
  }, [open]);

  const changeFlip = useCallback((v: boolean) => {
    setFlipped(v);
    save("wv.flip", v);
  }, []);

  const reload = useCallback(async () => {
    if (!sourceUrl) return;
    const r = await fetchResolve(sourceUrl);
    setData((prev) => {
      // keep the same quality label if still present
      const label = prev?.resolutions[quality]?.label;
      const idx = r.resolutions.findIndex((s) => s.label === label);
      setQuality(idx >= 0 ? idx : 0);
      return r;
    });
  }, [sourceUrl, quality]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 1800);
  };

  const copy = async (text: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const t = document.createElement("textarea");
      t.value = text;
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.appendChild(t);
      t.select();
      t.setSelectionRange(0, 99999);
      document.execCommand("copy");
      document.body.removeChild(t);
    }
    showToast(msg);
  };

  const goHome = () => {
    reqId.current++;
    setData(null);
    setSourceUrl("");
    setInput("");
    setError(null);
    setLoading(false);
    window.history.replaceState(null, "", window.location.pathname);
  };

  const removeHistory = (url: string) => {
    setHistory((h) => {
      const next = h.filter((x) => x.url !== url);
      save("wv.history", next);
      return next;
    });
  };

  const stream = data?.resolutions[quality];

  return (
    <div className="ambient min-h-dvh">
      {/* header */}
      <header className="sticky top-0 z-40 border-b border-white/5 bg-bg/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
          <button type="button" onClick={goHome} className="flex shrink-0 items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.svg" alt="" className="h-8 w-8" />
            <span className="hidden text-[15px] font-bold tracking-tight sm:block">
              Live <span className="text-gradient">다시보기</span>
            </span>
          </button>
          {(data || loading) && (
            <UrlForm
              compact
              value={input}
              onChange={setInput}
              onSubmit={() => open(input)}
              loading={loading}
            />
          )}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        {!data && !loading && (
          <section className="mx-auto max-w-2xl pt-16 text-center sm:pt-24">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-medium text-muted">
              <I.Flip width={14} height={14} className="text-accent" />
              거울 모드로 보는 라이브 다시보기
            </span>
            <h1 className="mt-5 text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
              Weverse Live
              <br />
              <span className="text-gradient">다시보기</span>
            </h1>
            <p className="mx-auto mt-4 max-w-md text-[15px] leading-relaxed text-muted">
              라이브 주소를 붙여넣으면 최고 화질로, 좌우반전된 상태로 바로 재생돼요. 안무 연습할 때 거울처럼 따라 해 보세요.
            </p>
            <div className="mt-8">
              <UrlForm value={input} onChange={setInput} onSubmit={() => open(input)} loading={loading} />
            </div>
            {error && <ErrorBox message={error} />}
            <p className="mt-4 text-sm text-muted">
              예시:{" "}
              <button
                type="button"
                className="font-medium text-fg/80 underline decoration-white/20 underline-offset-4 hover:decoration-accent"
                onClick={() => open(EXAMPLE)}
              >
                weverse.io/hearts2hearts/live/3-239216023
              </button>
            </p>

            <div className="mt-14 grid grid-cols-3 gap-3 text-left">
              {[
                ["좌우반전", "재생 위치 그대로 즉시 전환"],
                ["최고 화질", "해상도 자동 선택 · 변경 가능"],
                ["모바일 대응", "iPhone에서도 반전 전체화면"],
              ].map(([t, d]) => (
                <div key={t} className="rounded-2xl border border-white/5 bg-surface/60 p-4">
                  <p className="text-sm font-semibold">{t}</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">{d}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {loading && !data && <LoadingSkeleton />}

        {data && stream && (
          <div className="grid gap-6 pt-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
            <div className="flex justify-center">
              <Player
                key={data.postId}
                postId={data.postId}
                title={data.title}
                poster={data.thumbnail}
                streams={data.resolutions}
                quality={quality}
                onQualityChange={setQuality}
                flipped={flipped}
                onFlipChange={changeFlip}
                onReload={reload}
              />
            </div>

            <aside className="space-y-4">
              {error && <ErrorBox message={error} />}

              {/* title */}
              <div className="rounded-2xl border border-white/5 bg-surface p-5">
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">{data.artist}</p>
                <h2 className="mt-1.5 text-lg font-bold leading-snug">{data.title || "(제목 없음)"}</h2>
                <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted">
                  {data.duration && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2.5 py-1">
                      <I.Clock width={13} height={13} /> {fmtTime(data.duration)}
                    </span>
                  )}
                  {stream.width && stream.height && (
                    <span className="rounded-full bg-white/5 px-2.5 py-1">
                      {stream.width}×{stream.height}
                    </span>
                  )}
                  {stream.vbr && (
                    <span className="rounded-full bg-white/5 px-2.5 py-1">
                      {fmtKbps(stream.vbr)}
                      {stream.abr ? ` · ${fmtKbps(stream.abr)}` : ""}
                    </span>
                  )}
                </div>
              </div>

              {/* flip */}
              <button
                type="button"
                onClick={() => changeFlip(!flipped)}
                aria-pressed={flipped}
                className={[
                  "flex w-full items-center gap-4 rounded-2xl border p-5 text-left transition",
                  flipped
                    ? "border-accent/40 bg-gradient-to-br from-accent/15 to-accent-2/10"
                    : "border-white/5 bg-surface hover:bg-surface-2",
                ].join(" ")}
              >
                <span
                  className={[
                    "grid h-11 w-11 shrink-0 place-items-center rounded-xl transition",
                    flipped ? "bg-accent text-white" : "bg-white/5 text-muted",
                  ].join(" ")}
                >
                  <I.Flip />
                </span>
                <span className="flex-1">
                  <span className="block font-semibold">좌우반전</span>
                  <span className="block text-xs text-muted">
                    {flipped ? "거울 모드로 재생 중" : "원본 방향으로 재생 중"} · 단축키 R
                  </span>
                </span>
                <span
                  className={[
                    "relative h-7 w-12 shrink-0 rounded-full transition",
                    flipped ? "bg-accent" : "bg-white/15",
                  ].join(" ")}
                >
                  <span
                    className={[
                      "absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all",
                      flipped ? "left-6" : "left-1",
                    ].join(" ")}
                  />
                </span>
              </button>

              {/* quality */}
              <div className="rounded-2xl border border-white/5 bg-surface p-5">
                <p className="mb-3 text-sm font-semibold">화질</p>
                <div className="grid grid-cols-2 gap-2">
                  {data.resolutions.map((s, i) => (
                    <button
                      key={s.url}
                      type="button"
                      onClick={() => setQuality(i)}
                      className={[
                        "rounded-xl border px-3 py-2.5 text-left transition",
                        i === quality
                          ? "border-accent bg-accent/10"
                          : "border-white/5 bg-white/[0.03] hover:border-white/15",
                      ].join(" ")}
                    >
                      <span className="block text-sm font-semibold">{s.label}</span>
                      <span className="block text-[11px] text-muted">{fmtSize(s.size) || " "}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* actions */}
              <div className="rounded-2xl border border-white/5 bg-surface p-2">
                <ActionRow
                  icon={<I.Refresh width={18} height={18} />}
                  title="다시 불러오기"
                  desc="재생이 멈추거나 실패할 때 (링크는 약 하루 후 만료)"
                  onClick={async () => {
                    try {
                      await reload();
                      showToast("새 재생 링크를 불러왔어요");
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                />
                <ActionRow
                  icon={<I.Copy width={18} height={18} />}
                  title="동영상 URL 복사"
                  desc="외부 플레이어 앱의 'URL 열기'에 붙여넣기"
                  onClick={() => copy(stream.url, "동영상 URL을 복사했어요")}
                />
                <ActionRow
                  icon={<I.Link width={18} height={18} />}
                  title="이 페이지 링크 복사"
                  desc="같은 영상을 바로 열 수 있는 주소"
                  onClick={() => copy(window.location.href, "페이지 링크를 복사했어요")}
                />
              </div>

              <div className="hidden rounded-2xl border border-white/5 bg-surface/50 p-5 lg:block">
                <p className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <I.Keyboard width={16} height={16} /> 단축키
                </p>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs text-muted">
                  {[
                    ["Space / K", "재생 · 일시정지"],
                    ["← / →", "5초 이동"],
                    ["J / L", "10초 이동"],
                    ["↑ / ↓", "볼륨"],
                    ["R", "좌우반전"],
                    ["F", "전체화면"],
                    ["M", "음소거"],
                  ].map(([k, d]) => (
                    <div key={k} className="flex items-center justify-between gap-2">
                      <dt>{d}</dt>
                      <dd>
                        <kbd className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-sans text-[11px] text-fg/80">
                          {k}
                        </kbd>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </aside>
          </div>
        )}

        {/* history */}
        {history.length > 0 && !loading && (
          <section className={data ? "mt-14" : "mx-auto mt-16 max-w-5xl"}>
            <h3 className="mb-4 text-sm font-semibold text-muted">최근 본 영상</h3>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {history.map((h) => (
                <div key={h.url} className="group relative">
                  <button type="button" onClick={() => open(h.url)} className="block w-full text-left">
                    <div className="relative aspect-video overflow-hidden rounded-xl bg-surface ring-1 ring-white/5">
                      {h.thumbnail && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={h.thumbnail}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        />
                      )}
                      <div className="absolute inset-0 grid place-items-center bg-black/0 transition group-hover:bg-black/40">
                        <I.Play
                          width={28}
                          height={28}
                          className="text-white opacity-0 transition group-hover:opacity-100"
                        />
                      </div>
                      {h.duration && (
                        <span className="absolute bottom-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[11px] font-medium tabular-nums">
                          {fmtTime(h.duration)}
                        </span>
                      )}
                      {h.url === sourceUrl && (
                        <span className="absolute left-1.5 top-1.5 rounded bg-accent px-1.5 py-0.5 text-[10px] font-bold">
                          재생 중
                        </span>
                      )}
                    </div>
                    <p className="mt-2 line-clamp-2 text-sm font-medium leading-snug">{h.title || "(제목 없음)"}</p>
                    <p className="mt-0.5 text-xs text-muted">{h.artist}</p>
                  </button>
                  <button
                    type="button"
                    aria-label="기록에서 삭제"
                    onClick={() => removeHistory(h.url)}
                    className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-full bg-black/60 text-white/80 opacity-0 backdrop-blur transition hover:text-white group-hover:opacity-100 max-sm:opacity-100"
                  >
                    <I.X width={14} height={14} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-white/5 py-6 text-center text-xs text-muted/70">
        공개 다시보기만 지원합니다 · 진행 중인 라이브, 멤버십 한정 영상은 재생할 수 없어요
      </footer>

      {/* toast */}
      <div
        className={[
          "pointer-events-none fixed inset-x-0 bottom-6 z-[110] flex justify-center transition-all duration-300",
          toast ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0",
        ].join(" ")}
        role="status"
      >
        <span className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-black shadow-xl">
          <I.Check width={16} height={16} className="text-accent" />
          {toast}
        </span>
      </div>
    </div>
  );
}

function UrlForm({
  value,
  onChange,
  onSubmit,
  loading,
  compact,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  loading: boolean;
  compact?: boolean;
}) {
  const paste = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) {
        onChange(t.trim());
        if (URL_RE.test(t.trim())) setTimeout(onSubmit, 0);
      }
    } catch {}
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className={[
        "flex w-full items-center gap-2 rounded-2xl border border-white/10 bg-surface/80 shadow-lg shadow-black/20 transition focus-within:border-accent/60 focus-within:ring-4 focus-within:ring-accent/10",
        compact ? "max-w-xl p-1 pl-3" : "p-1.5 pl-4",
      ].join(" ")}
    >
      <I.Link width={18} height={18} className="shrink-0 text-muted" />
      <input
        type="url"
        inputMode="url"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="https://weverse.io/아티스트/live/..."
        className={[
          "min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted/60",
          compact ? "py-1.5 text-sm" : "py-2.5 text-[15px]",
        ].join(" ")}
        autoComplete="off"
        spellCheck={false}
      />
      {!value && (
        <button
          type="button"
          onClick={paste}
          className="hidden shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-muted transition hover:bg-white/5 hover:text-fg sm:flex"
        >
          <I.Clipboard width={14} height={14} /> 붙여넣기
        </button>
      )}
      <button
        type="submit"
        disabled={loading}
        className={[
          "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-accent to-accent-2 font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-70",
          compact ? "h-9 px-3 text-sm" : "h-11 px-5",
        ].join(" ")}
      >
        {loading ? (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
        ) : (
          <>
            <span className={compact ? "hidden sm:inline" : ""}>불러오기</span>
            <I.ArrowRight width={16} height={16} />
          </>
        )}
      </button>
    </form>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-left text-sm text-red-200">
      <I.Alert width={18} height={18} className="mt-px shrink-0 text-red-400" />
      <span>{message}</span>
    </div>
  );
}

function ActionRow({
  icon,
  title,
  desc,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl p-3 text-left transition hover:bg-white/5"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/5 text-fg/80">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block truncate text-xs text-muted">{desc}</span>
      </span>
    </button>
  );
}

function LoadingSkeleton() {
  return (
    <div className="grid animate-pulse gap-6 pt-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="mx-auto aspect-[9/16] max-h-[78dvh] w-full max-w-md rounded-2xl bg-surface lg:aspect-video lg:max-w-none" />
      <div className="space-y-4">
        <div className="h-32 rounded-2xl bg-surface" />
        <div className="h-20 rounded-2xl bg-surface" />
        <div className="h-36 rounded-2xl bg-surface" />
      </div>
    </div>
  );
}
