# Phase 4 — macOS

Windows 패리티·컷오버 이후. **동일 소스 / 동일 IPC / 동일 UI**.

## 번들

- `apps/desktop` Tauri macOS target (`aarch64-apple-darwin`, `x86_64-apple-darwin` 또는 universal)
- Bundled `mpv` (Homebrew 빌드 또는 공식 바이너리를 `sidecars/`에 포함)
- 로그: `~/Library/Logs/PCue`

## 디스플레이

`listDisplays` / `placeOutput` 호스트 API만 사용. mpv `screen` / geometry 매핑은 `apps/desktop/src-tauri`의 macOS 모듈에서 구현하고, 프론트엔드는 OS 분기하지 않는다.

## 서명 · 공증

- Apple Developer ID Application
- `notarize` + stapling (Tauri bundler / `rcodesign` / `xcrun notarytool`)
- 업데이트 채널: GitHub Releases (Tauri updater), Windows와 동일 프로토콜

## CI

`.github/workflows/desktop-release.yml` 매트릭스:

```yaml
strategy:
  matrix:
    include:
      - os: windows-latest
        target: x86_64-pc-windows-msvc
      - os: macos-latest
        target: aarch64-apple-darwin
```

macOS job은 `MACOS_CERTIFICATE` 등 시크릿이 있을 때만 서명한다. 시크릿 없으면 unsigned artifact만 업로드(내부 검증용).

## 비목표 (Phase 4 초기)

- Mac App Store
- iOS/iPadOS
- Intel-only 장기 지원 (universal 권장)
