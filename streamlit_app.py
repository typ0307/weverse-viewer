"""Weverse 라이브 다시보기 좌우반전 재생 Streamlit 앱."""

import html

import streamlit as st
import streamlit.components.v1 as components

import weverse_api as api

st.set_page_config(page_title="Weverse Live 다시보기", layout="wide")

_CSS = """
<style>
/* 중앙 정렬 + 최대폭 (와이드 모니터에서 좌우 균형) */
[data-testid="stMainBlockContainer"] {
    max-width: 1280px !important;
    margin: 0 auto !important;
    padding: 1.5rem 2rem 3rem 2rem !important;
}
/* 플레이어 iframe: 컬럼 폭 100%, 높이 반응형 */
iframe.stCustomComponentV1 {
    width: 100% !important;
    height: min(74vh, 820px) !important;
    border: none !important;
    border-radius: 12px;
    background: #0e1117;
}
/* 모바일/태블릿: 패널 세로 정렬 + 플레이어 높이 축소 */
@media (max-width: 768px) {
    [data-testid="stMainBlockContainer"] {
        padding: 0.8rem 0.8rem 2rem 0.8rem !important;
    }
    .stHorizontalBlock {
        flex-direction: column !important;
        flex-wrap: nowrap !important;
        gap: 0.8rem !important;
    }
    .stHorizontalBlock > .stColumn {
        width: 100% !important;
        min-width: 100% !important;
        flex: 1 1 auto !important;
    }
    iframe.stCustomComponentV1 {
        height: 56vh !important;
        border-radius: 10px;
    }
}
</style>
"""


def _fmt_size(n):
    if not n:
        return ""
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024:
            return f"{n:.1f}{unit}"
        n /= 1024
    return f"{n:.1f}PB"


def _fmt_bitrate(n):
    if not n:
        return ""
    return f"{n / 1000:.1f}Mbps"


def _render_player(stream):
    """One components.html block hosting <video> + flip/fullscreen buttons.

    The video auto-plays at the selected (default highest) resolution.
    Fullscreen is applied to the wrapper `#fsbox` (not the <video> itself) so
    the CSS `transform: scaleX(-1)` flip is preserved in fullscreen.
    """
    src = html.escape(stream["url"], quote=True)
    html_str = f"""
<!DOCTYPE html>
<html>
<head>
<style>
  html, body {{ margin: 0; height: 100%; background: #0e1117; }}
  #fsbox {{ display: flex; flex-direction: column; width: 100%;
            height: 100vh; box-sizing: border-box; background: #0e1117; }}
  #stage {{ position: relative; width: 100%; flex: 1 1 auto; min-height: 0;
            display: flex; align-items: center; justify-content: center;
            overflow: hidden; background: #000; }}
  video {{ width: 100%; height: 100%; object-fit: contain;
           outline: none; background: #000; }}
  video.flipped {{ transform: scaleX(-1); }}
  #fsbox:fullscreen {{ background: #000; }}
  #fsbox:fullscreen video {{ width: 100%; height: 100%; object-fit: contain; }}
  #overlay {{ position: absolute; inset: 0; display: flex;
              align-items: center; justify-content: center; }}
  #playbtn {{ font-size: 18px; padding: 12px 26px; border-radius: 999px;
              border: none; cursor: pointer; background: #ff2e63; color: #fff; }}
  #controls {{ padding: 10px 12px; display: flex; gap: 10px; align-items: center;
               justify-content: center; }}
  #fsbox:fullscreen #controls {{
    position: absolute; top: 0; left: 0; right: 0;
    padding: 12px 12px 28px 12px;
    background: linear-gradient(to bottom, rgba(0,0,0,0.75), rgba(0,0,0,0));
    opacity: 0; pointer-events: none;
    transition: opacity 0.25s ease;
  }}
  #fsbox:fullscreen.show-controls #controls {{
    opacity: 1; pointer-events: auto;
  }}
  #controls button {{ font-size: 14px; padding: 8px 16px; border-radius: 8px;
              border: 1px solid #555; cursor: pointer; background: #1f2937;
              color: #eee; }}
  #controls button:hover {{ background: #2b3648; }}
</style>
</head>
<body>
<div id="fsbox">
  <div id="stage">
    <video id="v" controls preload="auto" playsinline autoplay
           controlsList="nofullscreen" class="flipped" src="{src}"></video>
    <div id="overlay" style="display:none;">
      <button id="playbtn">&#9654; 재생</button>
    </div>
  </div>
  <div id="controls">
    <button id="fsbtn">전체화면</button>
    <button id="flipbtn">좌우반전: 켜짐</button>
  </div>
</div>
<script>
  const v = document.getElementById('v');
  const overlay = document.getElementById('overlay');
  const flipbtn = document.getElementById('flipbtn');
  const fsbtn = document.getElementById('fsbtn');
  const fsbox = document.getElementById('fsbox');

  function syncFlipLabel() {{
    flipbtn.textContent = v.classList.contains('flipped')
      ? '좌우반전: 켜짐' : '좌우반전: 꺼짐';
  }}
  function syncFsLabel() {{
    fsbtn.textContent = document.fullscreenElement ? '전체화면 종료' : '전체화면';
  }}

  function tryPlay() {{
    const p = v.play();
    if (p && p.catch) {{
      p.catch(() => {{ overlay.style.display = 'flex'; }});
    }}
  }}

  document.getElementById('playbtn').addEventListener('click', () => {{
    overlay.style.display = 'none';
    tryPlay();
  }});
  v.addEventListener('play', () => {{ overlay.style.display = 'none'; }});
  v.addEventListener('pause', () => {{
    if (v.paused && v.currentTime === 0) overlay.style.display = 'flex';
  }});

  flipbtn.addEventListener('click', () => {{
    v.classList.toggle('flipped');
    syncFlipLabel();
  }});

  fsbtn.addEventListener('click', () => {{
    if (document.fullscreenElement) {{
      document.exitFullscreen();
    }} else {{
      fsbox.requestFullscreen();
    }}
  }});

  let hideTimer = null;
  function pokeControls() {{
    fsbox.classList.add('show-controls');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => fsbox.classList.remove('show-controls'), 2500);
  }}
  fsbox.addEventListener('mousemove', pokeControls);
  fsbox.addEventListener('touchstart', pokeControls);
  document.addEventListener('fullscreenchange', () => {{
    syncFsLabel();
    if (document.fullscreenElement) {{
      pokeControls();
    }} else {{
      clearTimeout(hideTimer);
      fsbox.classList.remove('show-controls');
    }}
  }});

  v.addEventListener('error', () => {{
    overlay.style.display = 'flex';
    document.getElementById('playbtn').textContent =
      '재생 실패 (토큰 만료 가능) - 왼쪽 [다시 불러오기] 버튼을 눌러주세요';
  }});

  tryPlay();
</script>
</body>
</html>
"""
    components.html(html_str, height=672, scrolling=False)


def _copy_url_button(url: str):
    """동영상 재생 URL을 클립보드에 복사하는 버튼 (iPhone Safari 포함)."""
    # JS 문자열 안전 처리 + HTML 이스케이프 (`</script>`/`<` 차단 포함)
    js_safe = url.replace("\\", "\\\\").replace("'", "\\'").replace("<", "\\x3c")
    comp = (
        '<div style="font-family:inherit;">'
        '<button id="cp" onclick="copyUrl()" style="padding:8px 18px;'
        "border-radius:8px;border:1px solid #555;cursor:pointer;"
        'background:#1f2937;color:#eee;font-size:14px;">동영상 URL 복사</button>'
        '<span id="msg" style="margin-left:10px;font-size:13px;color:#8ab;"></span>'
        "</div>"
    )
    js = (
        "<script>"
        "function copyUrl(){"
        "var u='" + js_safe + "';"
        "function ok(m){document.getElementById('msg').textContent=m;}"
        "if(navigator.clipboard&&window.isSecureContext){"
        "navigator.clipboard.writeText(u).then("
        "function(){ok('복사됨 \\u2705');},"
        "function(){copyFallback(u,ok);});"
        "}else{copyFallback(u,ok);}"
        "}"
        "function copyFallback(u,ok){"
        "var t=document.createElement('textarea');"
        "t.value=u;t.style.position='fixed';t.style.opacity='0';"
        "document.body.appendChild(t);t.select();t.setSelectionRange(0,99999);"
        "try{ok(document.execCommand('copy')?'복사됨 \\u2705':'복사 실패');}"
        "catch(e){ok('복사 실패');}"
        "document.body.removeChild(t);"
        "}"
        "</script>"
    )
    components.html(comp + js, height=44, scrolling=False)


st.markdown(_CSS, unsafe_allow_html=True)

st.title("Weverse Live 다시보기")
st.markdown("<div style='margin-bottom: 0.6rem;'></div>", unsafe_allow_html=True)

if "resolved" not in st.session_state:
    st.session_state.resolved = None
if "input_url" not in st.session_state:
    st.session_state.input_url = ""

resolved = st.session_state.resolved
stream = None

left, right = st.columns([1, 1], gap="large")

with left:
    with st.container(border=True):
        st.subheader("입력")
        st.caption("예: `https://weverse.io/hearts2hearts/live/3-239216023`")
        with st.form("url_form"):
            url = st.text_input(
                "Weverse 라이브 URL",
                value=st.session_state.input_url,
            )
            submitted = st.form_submit_button("불러오기", width="stretch")

        if submitted and url.strip():
            st.session_state.input_url = url.strip()
            st.session_state.resolved = None
            with st.spinner("불러오는 중..."):
                try:
                    st.session_state.resolved = api.resolve(url.strip())
                except api.WeverseError as e:
                    st.error(str(e))
            resolved = st.session_state.resolved

    if resolved:
        with st.container(border=True):
            st.subheader(resolved["title"] or "(제목 없음)")

            streams = resolved["resolutions"]
            opts = [
                f"{s['label']} ({s['width']}x{s['height']})"
                + (f" · {_fmt_size(s['size'])}" if s.get("size") else "")
                for s in streams
            ]
            choice = st.selectbox(
                "해상도",
                range(len(opts)),
                format_func=lambda i: opts[i],
                key="resolution_idx",
            )
            stream = streams[choice]
            if stream.get("vbr"):
                st.caption(
                    f"비트레이트: 영상 {_fmt_bitrate(stream['vbr'])}, "
                    f"오디오 {_fmt_bitrate(stream['abr'])}"
                )

            if st.button("다시 불러오기 (토큰 만료/재생 실패 시)", width="stretch"):
                with st.spinner("다시 불러오는 중..."):
                    try:
                        st.session_state.resolved = api.resolve(
                            st.session_state.input_url
                        )
                        st.rerun()
                    except api.WeverseError as e:
                        st.error(str(e))

            st.divider()
            st.markdown("**동영상 URL 복사**")
            st.caption(
                "iPhone에서 외부 플레이어로 보려면 아래 버튼으로 "
                "주소를 복사한 뒤 플레이어 앱의 'URL 열기'에 붙여넣으세요."
            )
            _copy_url_button(stream["url"])
            st.code(stream["url"], language=None)


with right:
    if stream is not None:
        _render_player(stream)
    else:
        st.info("왼쪽에 Weverse Live 다시보기 URL을 입력하고 [불러오기]를 누르세요.")
