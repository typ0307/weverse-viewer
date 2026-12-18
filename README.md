# Weverse Live 다시보기

Weverse Live 다시보기(VOD) URL을 입력하면 **좌우반전(거울 모드)** 상태로 바로 재생하는 Next.js 웹 앱입니다. Vercel에 그대로 배포할 수 있습니다.

## 기능

- Weverse Live URL 입력 → VOD 스트림 자동 해석 (로그인 불필요, 공개 VOD)
- 최고 화질 자동 선택 + 화질 변경 (재생 위치 유지)
- 좌우반전 토글 — CSS `transform: scaleX(-1)`만 사용 (재인코딩 없음), 설정 기억
- 90° 회전 — 버튼/`Shift+R`로 0°→90°→180°→270° 순환, 잘리지 않게 창 안에 맞춤 (영상별로 초기화)
- 창 채우기 — 버튼/`T`로 모니터 전체가 아닌 현재 브라우저 창(반쪽 분할 포함)만 꽉 채움
- 커스텀 플레이어: 탐색바/버퍼 표시, ±10초, 볼륨, 재생 속도, 화질 메뉴
- 전체화면에서도 반전 유지 — iPhone Safari처럼 요소 전체화면이 없는 환경에서는 화면 채우기 모드로 대체
- 모바일 제스처: 탭으로 컨트롤 표시, 좌/우 더블탭으로 10초 이동
- 단축키: `Space/K` 재생, `←/→` 5초, `J/L` 10초, `↑/↓` 볼륨, `R` 반전, `Shift+R` 회전, `T` 창 채우기, `F` 전체화면, `M` 음소거
- 링크 만료 시 [다시 불러오기] → 보던 위치·화질 그대로 이어서 재생
- 이어보기 — 영상별 재생 위치를 브라우저에 저장해 다시 열면 그 지점부터 재생 (처음 5초 안쪽·끝까지 본 영상은 처음부터)
- 최근 본 영상 기록, `?v=<weverse URL>` 공유 링크, 동영상 URL 복사

## 로컬 실행

```bash
npm install
npm run dev
```

브라우저에서 `http://localhost:3000` 접속.

## Vercel 배포

저장소를 Vercel에 Import 하면 끝입니다 (Framework: Next.js 자동 감지, 환경변수 불필요).

- API 라우트(`/api/resolve`)는 Naver API와 가까운 서울 리전(`icn1`)을 실행되도록 `vercel.json`에 설정되어 있습니다.
- 영상은 브라우저가 CDN에서 직접 재생하므로 Vercel 대역폭을 거의 쓰지 않습니다.

## 동작 원리

```
weverse.io/{artist}/live/{postId}
  → wevweb post API (HMAC-SHA1 서명, 공개 키)   → videoId / infraVideoId
  → video/v1.1/vod/{videoId}/inKey               → inKey
  → rmcnmv/vod/play/v2.0/{infraVideoId}          → 해상도별 서명된 mp4 URL
```

- 서명은 요청 시점마다 서버에서 새로 계산 (`wmsgpad`/`wmd`)
- mp4 URL의 토큰은 약 1일 후 만료 → 재생 실패 시 다시 불러오기

## 파일 구조

| 파일 | 설명 |
|---|---|
| `app/page.tsx` | 메인 화면 (URL 입력, 정보 패널, 최근 기록) |
| `components/Player.tsx` | 좌우반전 커스텀 비디오 플레이어 |
| `app/api/resolve/route.ts` | `GET /api/resolve?url=...` 리졸브 API |
| `lib/weverse.ts` | 리졸버: 서명 + post/inKey/play 3단계 API (서버 전용) |

## 참고

- 진행 중인 Live, 멤버십 한정(로그인 필요) 영상, DRM VOD는 지원하지 않습니다.
