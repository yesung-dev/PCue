# PCue 스택

PCue는 v1.0.0부터 **Tauri 2 + React + mpv(JSON IPC)** 앱이다. 이전 WPF(LibVLC) 앱은 `legacy/wpf`에 소스만 남겨 두었다(마지막 버전 v0.2.1). 지원 플랫폼은 Windows 10/11 x64이고, macOS는 보류([`MACOS.md`](./MACOS.md)).

## 결정

| 항목 | 선택 | 이유 |
|------|------|------|
| UI | Tauri 2 + React + TypeScript | 가벼운 설치본, Pretendard·모션·테마 토큰 이식에 유리, Mac으로 넓힐 여지 |
| 미디어 | mpv 서브프로세스 + JSON IPC | UI 크래시와 재생 격리, 멀티디스플레이·코덱 지원 성숙 |
| 볼륨 | mpv `volume` + 코얼레싱 (`setGain`만) | UI 프로세스에서 네이티브 볼륨 직접 호출 금지 |
| 상태/큐 | `packages/cue-core` (순수 TS) | 엔진은 재생만, 큐/페이드/스케줄은 모델·호스트 |
| 업데이트 | Tauri updater + GitHub Releases | 서명된 `latest.json`을 고정 `updater` 릴리스에서 읽음 |

의도적으로 **채택하지 않음**: GPUI 올인, Electron, Avalonia.

## 리포 배치

```
PCue/
  apps/
    desktop/          # Tauri 2 + React 앱
    engine/           # mpv 런처·IPC 어댑터·워치독·출력 창 배치
  packages/
    cue-core/         # 플레이리스트/큐/스케줄 순수 로직·타입
    ipc-protocol/     # 호스트↔엔진 메시지 스키마
  legacy/
    wpf/              # 이전 WPF 앱 + Velopack 인스톨러 (보관)
  docs/
    NEXT_STACK.md     # 본 문서
    PARITY.md         # 기능 패리티 체크리스트 (전 항목 통과)
    IPC.md            # IPC 스키마 상세
    CUTOVER.md        # WPF → Tauri 전환 기록
    cutover.flag      # 릴리스 워크플로가 읽는 전환 플래그 (현재 next)
  PCue-web/           # 랜딩 페이지 (GitHub Pages)
  .github/workflows/  # desktop-release.yml = 앱, desktop-ci.yml = main·PR 빌드·캐시, release.yml = legacy, pages.yml = 웹
```

### 태그

| 태그 | 의미 |
|------|------|
| `v*` | 정식 릴리스. Windows 설치 파일 + 업데이트 피드 갱신 |
| `desktop-v*` | 프리릴리스 (업데이트 피드에는 반영되지 않음) |
| `legacy-v*` | WPF 핫픽스가 꼭 필요할 때만 |

## 아키텍처

```mermaid
flowchart LR
  subgraph uiProc [ControlApp_Tauri]
    ReactUI[React_UI]
    Host[Tauri_Rust_Host]
  end
  subgraph engProc [MediaEngine]
    Mpv[mpv]
  end
  ReactUI --> Host
  Host -->|"JSON_IPC"| Mpv
  Mpv -->|"selected_display"| Screen[Program_Display]
```

### 원칙

1. **UI ≠ 엔진**: 관제 재시작과 재생 격리.
2. **디스플레이 추상화**: `listDisplays()` / `setOutput(displayId)`. 출력 창 배치는 `apps/engine`이 플랫폼별로 처리하고, 프론트엔드는 OS 분기하지 않는다.
3. **볼륨**: 슬라이더 → IPC `setGain`만. OS 믹서 직접 조작 금지.
4. **블랙아웃**: 영상 트랙 비활성/클리어 + 출력 창 배경.
5. **크래시**: 엔진 사망 시 UI 유지 + 재시작 + 마지막 큐 선택 복구. 로그 `%APPDATA%\PCue\logs`.

## 기능 맵

| 기능 | 위치 |
|------|------|
| 재생/시크/페이드 정지/자동 다음 | cue-core + 엔진 IPC |
| 인/아웃·페이드·끝나면 동작·예약·절전 방지 | cue-core + 호스트 타이머 |
| 출력 모니터·Esc·커서 숨김·음원 블랙 | engine (mpv 창 배치) + 호스트 |
| 단축키 | React (포커스 규칙은 legacy와 동일) |
| 업데이트 | Tauri updater |
| 재생 목록 저장/불러오기 | 앱 라이브러리 + `.pcue` 파일 내보내기/가져오기 |
| 스플래시·다크/시안·Pretendard | React 디자인 토큰 |

**보류**: macOS.

## 단계

| Phase | 내용 | 상태 |
|-------|------|------|
| 0 | 스택 문서 + IPC + 패리티 체크리스트 | 완료 |
| 1 | `apps/desktop` 스캐폴드, mpv sidecar, `legacy/wpf` 분리 | 완료 |
| 2 | Windows 기능 패리티 | 완료 (`PARITY.md` 전 항목 통과) |
| 3 | `v*`·PCue-web을 신규 앱으로 전환 | 완료 (v1.0.0, 2026-12) |
| 4 | macOS | 보류 |

## 관련 문서

- [IPC 스키마](./IPC.md)
- [패리티 체크리스트](./PARITY.md)
- [macOS (보류)](./MACOS.md)
- [전환 기록](./CUTOVER.md)
