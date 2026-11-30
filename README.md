# 교사 AI 연수

선생님을 위한 AI 연수 수업 페이지입니다. 수업 내용은 `lessons/` 의 마크다운 파일로 만들고, GitHub Pages 에서 빌드 없이 바로 열립니다.

- 첫 화면: `index.html` — 강의 이름 입력, 공개 강의, 최근 본 강의, 즐겨찾기, 검색
- 수업: `lesson.html?l=demo` — 견본 수업(모든 블록 미리 보기)
- 수업 파일 형식: [docs/lesson-format.md](docs/lesson-format.md)
- 디자인: [docs/DESIGN.md](docs/DESIGN.md)
- 예전 버전: `legacy/`

## 처음 한 번: 참여 기능 켜기

Supabase 대시보드 → SQL Editor 에 [`supabase/live.sql`](supabase/live.sql) 전체를 붙여 넣고 Run 을 누릅니다.
이미 예전 live.sql 을 실행했다면 [`live-2.sql`](supabase/live-2.sql), [`live-3.sql`](supabase/live-3.sql) 을 차례로 한 번씩 실행합니다.
이걸 하기 전에는 답변판·그림 올리기·따라가기 같은 참여 기능이 "아직 켜지지 않았습니다"로 보이고, 나머지는 모두 정상 동작합니다.

## 진행자

수업 페이지의 ⚙ → **진행자 로그인**(예전 관리자 비밀번호). 아래쪽 진행자 막대에서
따라가기, 단계 보내기, 단계 잠금 열기, 공지, 크게 띄우기, 활동 타이머, 연수생 위치, 도움 요청 확인, 새 회차, 복습 모드, 참여 결과 CSV, 정리 도구를 씁니다.

## 수업 파일 점검

```bash
python3 tools/check.py
```
