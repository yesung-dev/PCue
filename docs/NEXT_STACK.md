# PCue 차세대 스택

동일 GitHub 리포(`yesung-dev/PCue`)에서 WPF(LibVLC)는 행사 백업으로 유지하고, **Tauri 2 + React + mpv(JSON IPC)** 본선을 Windows 우선으로 병행한다. macOS는 동일 아키텍처로 Phase 4에서 출시한다.

## 결정

| 항목 | 선택 | 이유 |
|------|------|------|
| UI | Tauri 2 + React + TypeScript | Win/Mac 공통, Pretendard·모션·테마 토큰 이식에 유리 |
| 미디어 | mpv 서브프로세스 + JSON IPC | UI 크래시와 재생 격리, 멀티디스플레이/`screen`/`fs` 성숙 |
| 볼륨 | mpv `volume` + 코얼레싱 (`setGain`만) | UI 프로세스에서 네이티브 Volume 직접 호출 금지 |
| 상태/큐 | `packages/cue-core` (순수 TS) | 엔진은 재생만, 큐/페이드/스케줄은 모델·호스트 |
| WPF | `legacy/wpf` 백업 트랙 | 패리티 전 행사 바이너리 |

의도적으로 **채택하지 않음**: GPUI 올인, Electron 본선, Avalonia 본선.

## 리포 배치

```
PCue/
  apps/
    desktop/          # Tauri 2 + React (신규 본선)
    engine/           # mpv 런처·IPC 어댑터·워치독
  packages/
    cue-core/         # 플레이리스트/큐/스케줄 순수 로직·타입
    ipc-protocol/     # 호스트↔엔진 메시지 스키마
  legacy/
    wpf/              # 기존 PCue/ + PCue.Installer (행사 백업)
  docs/
    NEXT_STACK.md     # 본 문서
    PARITY.md         # 기능 패리티 체크리스트
    IPC.md            # IPC 스키마 상세
  PCue-web/           # 랜딩 (다운로드는 전환 시점에 신규 Setup으로)
  .github/workflows/  # legacy-release.yml = WPF; desktop-release.yml = 신규
```

### 태그 전략

| 태그 | 의미 |
|------|------|
| `v*` | **안정 본선 릴리스**. 전환 전 = legacy WPF, 전환 후 = Tauri 데스크톱 |
| `legacy-v*` | 전환 후에도 WPF 핫픽스가 필요할 때 |
| `desktop-v*` | 전환 전 신규 앱 프리릴리스/검증용 |

전환 완료 조건: [`PARITY.md`](./PARITY.md) 전 항목 통과 후 `v*` 워크플로를 `apps/desktop`으로 바꾼다. 상세는 Phase 3.

## 아키텍처

```mermaid
flowchart LR
  subgraph uiProc [ControlApp_Tauri]
    ReactUI[React_UI]
    Host[Tauri_Rust_Host]
  end
  subgraph engProc [MediaEngine]
    MpvA[mpv_audio_main]
    MpvV[mpv_video_output]
  end
  ReactUI --> Host
  Host -->|"JSON_IPC"| MpvA
  Host -->|"JSON_IPC"| MpvV
  MpvV -->|"selected_display"| Screen[Program_Display]
```

### 원칙 (Win 먼저, Mac 설계 day-one)

1. **UI ≠ 엔진**: 관제 재시작과 재생 격리.
2. **디스플레이 추상화**: `listDisplays()` / `placeOutput(displayId)` — Win은 Win32/mpv `screen`, Mac은 동일 API.
3. **볼륨**: 슬라이더 → IPC `setGain`만. OS 믹서 직접 조작 금지.
4. **블랙아웃**: 영상 트랙 비활성/클리어 + 출력 창 배경.
5. **크래시**: 엔진 사망 시 UI 유지 + 재시작 + 마지막 큐 인덱스 복구. 로그 `%APPDATA%/PCue/logs` (Mac: `~/Library/Logs/PCue`).

## 기능 맵 (축소하지 않음)

| 현 기능 | 신규 위치 |
|---------|-----------|
| 재생/시크/페이드스톱/오토넥스트 | cue-core + 엔진 IPC |
| 인/아웃·페이드·EndAction·스케줄·KeepAwake | cue-core + 호스트 타이머 |
| 출력 모니터·Esc·커서 숨김·음원 블랙 | mpv 출력 + 호스트 |
| 핫키 | Tauri shortcuts (포커스 규칙 동일) |
| 업데이트 | Tauri updater + GitHub Releases (Win 먼저) |
| 스플래시·다크/시안·Pretendard | React 디자인 토큰 (`AppTheme.xaml` 이식) |

**보류**: 플레이리스트 파일 저장/로드 (현 제품에도 없음).

## 단계

| Phase | 내용 | 상태 |
|-------|------|------|
| 0 | 본 문서 + IPC + 패리티 체크리스트 | 완료 (`docs/`) |
| 1 | `apps/desktop` 스캐폴드, mpv sidecar, `legacy/wpf` 분리, CI는 legacy 유지 | 완료 |
| 2 | Windows 큐/스케줄/출력/핫키/쇼모드/워치독 패리티 | 코드 이식 완료 — 현장 체크는 `PARITY.md` |
| 3 | `v*`·PCue-web을 신규 앱으로 전환 | 게이트·런북·플래그 준비 (`cutover.flag=legacy` 유지). 전환 시 `scripts/cutover-to-next.ps1` |
| 4 | macOS 번들·서명·CI 매트릭스 | 문서 + `desktop-release.yml` 매트릭스 준비 |

## 성공 기준

- 재생 중 볼륨을 거칠게 내려도 **UI 프로세스가 죽지 않음** (엔진 사망 시 복구 UX)
- README 기능·단축키가 Windows 신규 앱에서 동등
- Mac은 동일 IPC/UI로 올라올 수 있는 구조 (플랫폼 if 남발 금지)
- 전환 기간 중 행사는 legacy WPF로 백업 가능

## 명시적 비목표

- GPUI 올인 클라이언트
- Electron 본선
- 기능 축소로 “안정성만” 사기
- 첫 릴리스부터 Mac 동시 GA

## 관련 문서

- [IPC 스키마](./IPC.md)
- [패리티 체크리스트](./PARITY.md)
- [macOS 출시 노트](./MACOS.md)
- [컷오버 런북](./CUTOVER.md)
