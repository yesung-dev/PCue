# Phase 3 — 컷오버 런북

패리티([`PARITY.md`](./PARITY.md)) 통과 후에만 실행한다.

## 현재: 전환 완료 (`docs/cutover.flag` = `next`, 신규 앱 v1.0.0부터)

- `v*` → `.github/workflows/desktop-release.yml` (Tauri 앱, 정식 릴리스 + 자동 업데이트 `updater` 피드)
- `desktop-v*` → 같은 워크플로, 프리릴리스 (시험용)
- `legacy-v*` → `.github/workflows/release.yml` (WPF + Velopack + PCue-Setup.exe, 핫픽스용)
- PCue-web 다운로드 버튼은 가장 최신 정식 릴리스의 `*_x64-setup.exe`
- 레거시(Velopack) 설치본은 신규 앱으로 자동 업데이트되지 않는다. 새 설치 파일을 실행하면 같은 "PCue" 설치 항목을 감지해 레거시 제거 후 설치를 제안하고, 그대로 진행하면 된다 (v0.2.1 → v1.0.0으로 확인).

## 전환 전 (참고)

- `v*` → `.github/workflows/release.yml` (WPF + Velopack + PCue-Setup.exe)
- `desktop-v*` → `.github/workflows/desktop-release.yml` (Tauri 프리릴리스)
- PCue-web 다운로드는 legacy Setup URL

## 전환 절차

1. `PARITY.md` 전 항목 서명/확인.
2. `legacy` 브랜치를 현재 `main` WPF 상태에서 분기(또는 `legacy-v*` 태그 유지).
3. `.github/workflows/release.yml` (또는 `v*` 트리거)가 `apps/desktop` Tauri 빌드·업로드를 가리키게 변경.
4. `legacy-release.yml`은 `legacy-v*` 태그만 빌드하도록 축소.
5. `PCue-web` 다운로드 링크·파일명을 신규 Setup/installer로 교체 (`CUTOVER_USE_NEXT=1` 또는 정적 URL 갱신).
6. README: 스택 표기를 Tauri + mpv로, 개발 실행을 `apps/desktop`으로 갱신.
7. GitHub Release 노트에 “본선 전환 / WPF는 legacy-v*” 명시.

## 롤백

- 즉시: PCue-web URL을 legacy Setup으로 되돌리고, 다음 핫픽스는 `legacy-v*`로 배포.
- 현장: 이전 `PCue-Setup.exe` / 폴더 배포본 유지.

## 전환 플래그 (리포)

| 파일 | 역할 |
|------|------|
| `docs/cutover.flag` | `legacy` \| `next` — 웹/문서가 어느 본선을 가리키는지 |
| `PCue-web` 빌드 스크립트 | `cutover.flag` 읽어 다운로드 CTA 분기 |
