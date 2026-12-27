# PCue (피큐)

**English summary.** PCue is a free Windows cue player for live events and performances. Keep the control window on the main monitor and send video to a chosen display. It supports fades, in/out points, scheduled playback, and keyboard control. Source code is MIT. The installer also ships [mpv](https://mpv.io/) under the GPL; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Download: [GitHub Releases](https://github.com/yesung-dev/PCue/releases) or the [landing page](https://yesung-dev.github.io/PCue/). Windows 10/11 64-bit only.

현장용 음원·영상 큐 재생기입니다. 관제 창은 주 모니터에 두고, 영상만 선택한 디스플레이로 보냅니다. Windows 10/11 64비트 전용이며, 무료이고, 소스 코드는 [MIT 라이선스](LICENSE)로 공개되어 있습니다.

## 받기

- 설치 파일: [GitHub Releases](https://github.com/yesung-dev/PCue/releases)
- 안내 페이지: [https://yesung-dev.github.io/PCue/](https://yesung-dev.github.io/PCue/)

설치본에 재생 엔진 mpv가 들어 있어 따로 설치할 것은 없습니다. 개인이 만든 프로그램이라 코드 서명 인증서가 없고, 처음 실행할 때 “Windows의 PC 보호” 창이 뜰 수 있습니다. **추가 정보**를 누른 뒤 **실행**을 누르면 설치됩니다.

## 할 수 있는 일

- 재생 목록: 파일 추가, 드래그 앤 드롭, 탐색기에서 「PCue에 추가」·연결 프로그램, 번호·길이, 끌어서 순서 변경, Delete로 제거, 앱에 이름 붙여 저장·목록에서 불러오기, `.pcue` 파일로 내보내기·가져오기
- 자동 다음 재생 ON/OFF
- 관제 UI / 영상 출력(선택 디스플레이) 분리
- 재생·일시정지·정지·이전·다음·시크·볼륨·음소거
- 페이드 정지 · 인/아웃 · 페이드 인/아웃 · 끝난 뒤 동작 · 예약 재생
- 재생 엔진이 죽으면 자동 재시작
- 켤 때 새 버전 안내 → 한 번에 내려받아 설치·재시작

탐색기 연동은 기본 플레이어를 바꾸지 않습니다. Windows 11에서는 「추가 옵션 표시」 안의 「PCue에 추가」를 쓰면 됩니다.

## 단축키

| 키 | 동작 |
| --- | --- |
| `Enter` | 선택 항목 재생 |
| `Space` | 일시정지 / 계속 |
| `F` | 페이드 정지 (한 번 더 누르면 즉시 정지) |
| `I` / `O` | 재생 중인 큐의 시작 / 종료 지점을 현재 위치로 |
| `↑` / `↓` | 목록 선택 이동 |
| `←` / `→` | 5초 뒤로 / 앞으로 |
| `Shift` + `←` / `→` | 이전 / 다음 |
| `Delete` | 선택 항목 제거 |
| `Ctrl` + `Z` | 제거·순서 변경 되돌리기 |
| `Esc` | 영상 출력 끄기 |
| `F1` | 앱에서 단축키 보기 |

입력 칸에 글자를 쓰는 중에는 단축키가 동작하지 않습니다.

## 요구 사항

- Windows 10/11 x64. macOS는 보류입니다 ([`docs/MACOS.md`](docs/MACOS.md))
- 재생은 로컬 파일만 됩니다. 영상은 mp4, mov, mkv, avi, wmv, webm, m4v, 음원은 mp3, wav, flac, m4a, aac, ogg, wma
- 재생에는 인터넷이 필요 없습니다. 앱을 켤 때 새 버전을 확인할 때만 인터넷을 씁니다

## 개발 실행

요구: Node 22+, Rust stable

```bash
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

개발 시 mpv는 `fetch-mpv.ps1`, 또는 `PCUE_MPV` / PATH로 찾습니다.

이전 WPF 앱은 `legacy/wpf`에 보관되어 있습니다.

```bash
dotnet run --project legacy/wpf/PCue/PCue.csproj
```

스택, 태그, 전환 기록은 [`docs/NEXT_STACK.md`](docs/NEXT_STACK.md)를 보세요. IPC는 [`docs/IPC.md`](docs/IPC.md), 기능 패리티는 [`docs/PARITY.md`](docs/PARITY.md), 컷오버는 [`docs/CUTOVER.md`](docs/CUTOVER.md)입니다.

## 기여와 보안

- 기여 방법: [CONTRIBUTING.md](CONTRIBUTING.md)
- 행동 규칙: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- 보안 취약점: [SECURITY.md](SECURITY.md) — 공개 이슈가 아니라 GitHub Security Advisory로 알려 주세요
- 버그·기능 요청: [Issues](https://github.com/yesung-dev/PCue/issues)

## 라이선스

PCue 소스 코드는 [MIT](LICENSE)입니다.

설치본에 함께 넣는 mpv는 GPL입니다. PCue는 mpv를 별도 프로세스로 실행하고 JSON IPC로만 대화합니다. 버전, 소스 위치, GPL 전문은 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)와 [licenses/GPL-2.0.txt](licenses/GPL-2.0.txt)에 있습니다.
