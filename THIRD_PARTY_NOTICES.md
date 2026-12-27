# Third-party notices

PCue 본체 소스 코드는 [MIT](LICENSE)입니다. 설치본에는 아래 제3자 프로그램이 함께 들어갑니다.

## mpv 0.42.0

PCue 설치본은 공식 mpv Windows 빌드를 그대로 받아 `mpv.exe`로 넣습니다.

| 항목 | 내용 |
| --- | --- |
| 이름 | mpv |
| 버전 | 0.42.0 |
| 받는 파일 | `mpv-v0.42.0-x86_64-pc-windows-msvc.zip` |
| 빌드 | [mpv v0.42.0 Windows release](https://github.com/mpv-player/mpv/releases/tag/v0.42.0) |
| 소스 | [https://github.com/mpv-player/mpv/tree/v0.42.0](https://github.com/mpv-player/mpv/tree/v0.42.0) |
| 라이선스 | GNU General Public License version 2 or later (GPLv2+) |
| 전문 | [licenses/GPL-2.0.txt](licenses/GPL-2.0.txt) |
| 저작권 안내 | [mpv Copyright](https://github.com/mpv-player/mpv/blob/v0.42.0/Copyright) |

mpv는 기본 빌드가 GPLv2+입니다. 공식 Windows 빌드에 들어가는 FFmpeg 구성에 따라 GPL 의무가 붙습니다. PCue는 이 빌드를 수정하지 않고 재배포합니다.

PCue는 `mpv.exe`를 **별도 프로세스**로 실행하고, 이름 있는 파이프로 JSON IPC만 주고받습니다. PCue 코드에 libmpv를 링크하지 않습니다.

같은 zip에서 `vulkan-1.dll`도 함께 복사합니다. 이 파일은 해당 공식 빌드에 포함된 Vulkan 로더입니다.

### Corresponding source

mpv 0.42.0의 대응 소스는 위 GitHub 태그와 공식 릴리스에서 받을 수 있습니다. PCue가 배포하는 `mpv.exe`는 그 공식 빌드와 같습니다.

개발 시 받는 스크립트: [`apps/desktop/scripts/fetch-mpv.ps1`](apps/desktop/scripts/fetch-mpv.ps1)
