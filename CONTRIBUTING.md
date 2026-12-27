# 기여 안내

**English.** Bug reports and pull requests are welcome. The shipping app is `apps/desktop`. `legacy/wpf` is archival. Please read [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Security issues go through [SECURITY.md](SECURITY.md), not public issues.

PCue에 관심 가져 주셔서 감사합니다. 버그 신고, 기능 제안, 문서 수정, 코드 기여를 받습니다.

## 어디에 무엇을 올리나

- 버그: [버그 신고 양식](https://github.com/yesung-dev/PCue/issues/new?template=bug.yml)
- 기능 제안: [기능 제안 양식](https://github.com/yesung-dev/PCue/issues/new?template=feature.yml)
- 보안 취약점: 공개 이슈가 아니라 [SECURITY.md](SECURITY.md)
- 행동 규칙: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)

이슈에는 Windows 버전, PCue 버전, 재현 순서, 기대한 동작, 실제 동작을 적어 주세요. 로그는 `%APPDATA%\PCue\logs\mpv.log`에 있습니다.

## 개발 환경

- Windows 10/11 x64
- Node 22+
- Rust stable

```bash
cd apps/desktop
npm install
./scripts/fetch-mpv.ps1
npm run tauri dev
```

루트에서 `npm install` 후 `npm run desktop:dev`도 됩니다.

## 저장소 구조

| 위치 | 역할 |
| --- | --- |
| `apps/desktop` | 본선 앱 (Tauri 2 + React) |
| `apps/engine` | mpv 실행, JSON IPC, 출력 창 |
| `packages/cue-core` | 재생 목록·큐·예약 로직 |
| `packages/ipc-protocol` | 호스트와 엔진 메시지 |
| `legacy/wpf` | 이전 WPF 앱. 보관용이며 새 기능은 넣지 않습니다 |
| `PCue-web` | 랜딩 페이지 |

본선은 `apps/desktop`입니다. 스택 설명은 [`docs/NEXT_STACK.md`](docs/NEXT_STACK.md)에 있습니다.

## Pull request

1. 이슈가 있으면 먼저 연결합니다.
2. 본선 앱을 고쳤다면 `apps/desktop`에서 개발 실행으로 확인합니다.
3. PR 설명을 채웁니다.
4. `main`과 PR에서 Desktop CI가 빌드되는지 확인합니다.

mpv를 업데이트하면 [`apps/desktop/scripts/fetch-mpv.ps1`](apps/desktop/scripts/fetch-mpv.ps1)의 버전과 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)를 같이 맞춥니다. PCue 코드에 libmpv를 링크하지 마세요. 지금처럼 별도 프로세스와 IPC를 유지합니다.

## 라이선스

기여한 PCue 코드는 [MIT](LICENSE)로 배포됩니다. 설치본에 넣는 mpv는 GPL이며, 고지는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 있습니다.
