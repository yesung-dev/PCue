# 보안 정책

**English.** Please report security vulnerabilities privately through [GitHub Security Advisories](https://github.com/yesung-dev/PCue/security/advisories/new). Do not open a public issue.

## 지원 버전

보안 수정은 현재 정식 릴리스(`v*`)를 대상으로 합니다. 이전 WPF 앱(`legacy-v*`)은 보관용입니다.

## 취약점 제보

보안 문제는 **공개 이슈로 올리지 마세요.**

기본 창구는 GitHub Security Advisory입니다.

1. [https://github.com/yesung-dev/PCue/security/advisories/new](https://github.com/yesung-dev/PCue/security/advisories/new) 로 이동합니다.
2. 영향 받는 버전, 재현 방법, 예상 영향을 적어 주세요.
3. 가능하면 로그나 개념 증명을 비공개로 첨부해 주세요.

전용 보안 메일함은 아직 없습니다. Advisory를 열 수 없으면 저장소 관리자에게 GitHub에서 비공개로 연락할 수 있는 방법을 찾아 주세요.

제보를 받으면 확인한 뒤, 수정이 필요하면 패치와 함께 공개 여부를 조율합니다.

## 범위

해당하는 예:

- 설치본이나 업데이트 경로를 통한 임의 코드 실행
- 권한 상승, 다른 사용자 파일에 대한 무단 접근
- 업데이트 서명 검증을 우회하는 문제

해당하지 않는 예:

- 사용자가 직접 고른 로컬 미디어 파일을 재생하는 일반적인 동작
- 코드 서명 인증서가 없어 Windows SmartScreen 경고가 뜨는 것
