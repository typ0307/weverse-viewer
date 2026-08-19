# Weverse Live 다시보기

Weverse Live 다시보기(VOD) URL을 입력하면 좌우반전(기본) 상태로 재생하는 Streamlit 웹 앱입니다.

## 기능

- Weverse Live URL 입력 → VOD 스트림 자동 해석 (로그인 불필요, 공개 VOD)
- 최고 화질 자동 선택 + 해상도 선택 (720P/480P/360P/270P/144P 등 응답의 실제 목록 사용)
- 자동 재생
- 좌우반전 토글 (CSS `transform: scaleX(-1)`만 사용 — 재생 위치 유지, 재인코딩 없음)
- 전체화면 지원 (전체화면에서도 반전 유지, 컨트롤 자동 숨김)
- 데스크톱/모바일 반응형 레이아웃 (모바일에서는 패널 세로 정렬)

## 실행 방법

```bash
./run.sh
```

브라우저에서 `http://localhost:8501` 접속.

수동 실행 시:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m streamlit run streamlit_app.py
```

### Streamlit Cloud 배포

`streamlit_app.py`가 진입점이므로 그대로 올리면 됩니다. `requirements.txt` 기반으로 의존성이 설치됩니다.

## 동작 원리

```
weverse.io/{artist}/live/{postId}
  → wevweb post API (HMAC-SHA1 서명, 공개 키)   → videoId / infraVideoId
  → video/v1.1/vod/{videoId}/inKey               → inKey
  → rmcnmv/vod/play/v2.0/{infraVideoId}          → 해상도별 서명된 mp4 URL
```

- 서명은 요청 시점마다 새로 계산 (`wmsgpad`/`wmd`)
- mp4 URL의 `__gda__` 토큰은 약 1일 후 만료 → 재생 실패 시 [다시 불러오기] 버튼으로 재해석

## 파일 구조

| 파일 | 설명 |
|---|---|
| `streamlit_app.py` | Streamlit 메인 (UI, 반응형 레이아웃, 플레이어) — Streamlit Cloud 진입점 |
| `weverse_api.py` | 리졸버: 서명 + post/inKey/play 3단계 API |
| `proxy.py` | (폴백) Range 프록시 — 직접 재생이 차단되는 환경에서만 사용 |
| `run.sh` | venv 생성 + 의존성 설치 + 실행 스크립트 |
| `requirements.txt` | streamlit, requests |

## 참고

- 진행 중인 Live, 멤버십 한정(로그인 필요) 영상, DRM VOD는 지원하지 않습니다.
- 직접 재생이 확인되어 기본 경로는 CDN URL 직접 재생입니다. Referer/CORS 차단 환경에서는 `proxy.py`를 폴백으로 사용할 수 있습니다.
