# PCue (피큐)

현장용 음원·영상 재생기입니다. 관제 창은 주 모니터에 두고, 영상만 선택한 디스플레이로 보냅니다.

## 스택

| 트랙 | 위치 | 기술 | 용도 |
|------|------|------|------|
| **본선** | `apps/desktop` | Tauri 2 + React + mpv IPC | `v*` 정식 릴리스 (v1.0.0부터) |
| **이전 앱 (보관)** | `legacy/wpf` | WPF + LibVLCSharp + Velopack | `legacy-v*` 핫픽스용 (마지막 v0.2.1) |

상세: [`docs/NEXT_STACK.md`](docs/NEXT_STACK.md) · IPC [`docs/IPC.md`](docs/IPC.md) · 패리티 [`docs/PARITY.md`](docs/PARITY.md) · 전환 [`docs/CUTOVER.md`](docs/CUTOVER.md)

### 태그

- `v*` → 신규 앱 정식 릴리스 (`.github/workflows/desktop-release.yml`, 자동 업데이트 대상)
- `desktop-v*` → 신규 앱 프리릴리스 (시험용)
- `legacy-v*` → legacy WPF (`.github/workflows/release.yml`)
- 되돌리기: `docs/cutover.flag`를 `legacy`로, `PCue-web/cutover.json`의 `track`을 `legacy`로

## 기능

- 재생 목록: 파일 추가, 드래그 앤 드롭, 탐색기에서 「PCue에 추가」·연결 프로그램, 번호·길이, 끌어서 순서 변경, Delete로 제거, 앱에 이름 붙여 저장·목록에서 불러오기, `.pcue` 파일로 내보내기·가져오기
- 자동 다음 재생 ON/OFF
- 관제 UI / 영상 출력(선택 디스플레이) 분리
- 재생·일시정지·정지·이전·다음·시크·볼륨·음소거
- 페이드 정지 · 인/아웃 · 페이드 인/아웃 · 끝난 뒤 동작 · 예약 재생
- 재생 엔진이 죽으면 자동 재시작
- 켤 때 새 버전 안내 → 한 번에 내려받아 설치·재시작 (Tauri updater + GitHub Releases)

## 단축키

| 키 | 동작 |
| --- | --- |
| `Space` | 일시정지 / 계속 |
| `Enter` | 선택 항목 재생 |
| `F` | 페이드 정지 (한 번 더 누르면 즉시 정지) |
| `I` / `O` | 재생 중인 큐의 시작 / 종료 지점을 현재 위치로 |
| `↑` / `↓` | 목록 선택 이동 |
| `←` / `→` | 시크 |
| `Shift` + `←` / `→` | 이전 / 다음 |
| `Delete` | 선택 항목 제거 |
| `Esc` | 영상 출력 끄기 |

## 개발 실행

### 신규 (권장)

```bash
# 요구: Node 22+, Rust stable
cd apps/desktop
npm install
./scripts/fetch-mpv.ps1   # 최초 1회: mpv를 src-tauri/sidecars에 받음
npm run tauri dev
```

모노레포 루트에서:

```bash
npm install
npm run desktop:dev
```

### Legacy WPF

```bash
dotnet run --project legacy/wpf/PCue/PCue.csproj
```

## 폴더 배포 (legacy)

```bash
dotnet publish legacy/wpf/PCue/PCue.csproj -c Release --self-contained -r win-x64
```

## 설치본 · 릴리스

- 랜딩: [`PCue-web/`](PCue-web/) (GitHub Pages) — `cutover.json`으로 다운로드 자산 분기
- 설치 프로그램 (legacy): `legacy/wpf/PCue.Installer/` → `PCue-Setup.exe`
- 다운로드: https://github.com/yesung-dev/PCue/releases

## 요구 사항

- Windows 10/11 x64 (본선 GA). macOS는 보류 ([`docs/MACOS.md`](docs/MACOS.md))
- Legacy 배포본은 self-contained (.NET 런타임 불필요)
- 신규 앱: 설치본에 `mpv` 동봉 (개발 시 `fetch-mpv.ps1`, 또는 `PCUE_MPV` / PATH)
