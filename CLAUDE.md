# 교사 AI 연수 (ptw)

선생님 한 분이 혼자 운영하는 연수 수업 페이지입니다. **수업 내용은 Claude 가 파일로 작성**하고, 사이트는 GitHub Pages 에서 빌드 없이 바로 열립니다. Supabase 는 실시간 참여(답변·그림·체크·따라가기)에만 씁니다.

## 구조

```
index.html            첫 화면(강의 이름 입력, 공개 강의 목록, 최근 본 강의, 즐겨찾기, 검색)
lesson.html           수업 페이지 (?l=<slug> 또는 ?c=<강의코드>, &present 발표 모드, &remote 휴대폰 리모컨, &local 로컬 시험 모드)
assets/js/
  parse.js            lesson.md 파서
  blocks.js           블록 렌더러(카드·체험·참여)
  lesson.js           수업 페이지: 보기 방식, 목차·진행률, 따라가기·잠금·공지·스포트라이트, 진행자 도구
  live.js             Supabase REST 폴링 + 로컬 시험용 백엔드
  rt.js, follow.js    실시간 따라가기(Supabase Realtime 웹소켓): 진행자 스크롤·클릭 전달, 연수생 위치 보고
  gate.js             비공개 강의 입장 확인(강의 이름 해시 비교, 탭 단위 통과)
  home.js, md.js, prefs.js, config.js
assets/css/app.css    디자인 토큰(docs/DESIGN.md) + 모든 화면 스타일
lessons/<slug>/lesson.md   수업 파일 (형식: docs/lesson-format.md)
lessons/_shared/      여러 수업이 함께 쓰는 그림
lessons/index.json    tools/check.py 가 만드는 목록 (손으로 고치지 않음)
supabase/live.sql     참여 기능 테이블·권한(대시보드 SQL Editor 에서 1회 실행)
supabase/live-2.sql   업그레이드 2: 문서·HTML 파일 올리기, 활동 타이머
supabase/live-3.sql   업그레이드 3: 타이머 서버 시계(ptw_now), 정리 도구용 진행자 파일 목록 권한
                      (live.sql 은 1~3을 모두 포함. 이미 live.sql 을 실행했다면 2·3만 차례로 1회씩)
tools/check.py        수업 파일 점검 + index.json 생성
tools/migrate.py      예전 Supabase 강의 → 파일 변환(이미 실행함)
legacy/index.html     예전 Vue 앱(보관용, 고치지 않음)
sw.js                 오프라인 캐시
.github/workflows/check.yml  PR·배포 때 수업 파일 점검, index.json 최신 여부, JS 문법, 체험 HTML 외부 스크립트 금지
```

## 수업을 만들거나 고칠 때

1. 형식은 `docs/lesson-format.md` 를 따릅니다. 새 블록 문법을 지어내지 않습니다.
2. 참여 블록(`answer`, `upload`, `board`, `check`, `file`, `poll`, `words`, `questions`)에는 반드시 `id=` 를 붙입니다.
3. 단계마다 `min=` 으로 시간을 적고, 진행 안내는 `::: note` 에 넣습니다(진행자만 보임).
4. 체험(HTML)은 `lessons/<slug>/exp/*.html` 한 파일로 만들고 `::: embed {src=exp/파일.html}` 로 넣습니다. 외부 라이브러리 없이 동작하게 만듭니다.
5. 다른 사람의 글·그림·로고를 그대로 옮기지 않습니다. 학생 개인정보가 들어간 예시는 쓰지 않습니다.
6. 끝나면 `python3 tools/check.py` 를 실행하고 오류가 없어야 커밋합니다.
7. 화면 확인: `python3 -m http.server 8765` 후 `http://127.0.0.1:8765/lesson.html?l=<slug>&local` (local 이면 참여 기능이 브라우저 안에서만 돎).

## 공개·비공개 강의

- `listed: true` 만 첫 화면 목록·검색에 나옵니다. 나머지(`listed: false`)는 **비공개**: 첫 화면이나 강의 페이지에서 강의 이름(`code`)을 입력한 탭에서만 열립니다. 진행자로 로그인한 탭과 리모컨(`&remote`, 로그인 화면부터 보임)은 예외입니다.
- `lessons/index.json` 에는 강의 이름 대신 `codeHash`(SHA-256 of `'ptw:' + 띄어쓰기 없앤 소문자 이름`)만 들어가고, 비공개 강의는 제목·소개도 넣지 않습니다. `tools/check.py` 와 `assets/js/gate.js` 의 계산이 같아야 합니다.
- 저장소가 공개라 파일 자체를 숨기지는 못합니다. 민감한 내용은 수업 파일에 넣지 않습니다.

## 디자인 규칙 (docs/DESIGN.md 요약)

- 구조색은 파랑 `--primary` 하나. 스티커 색(`--a-*`)은 장식에만.
- 바탕은 따뜻한 회백색 `--canvas-soft`, 카드는 흰색 + 1px 선, 모서리 12px.
- 주요 단추는 알약 모양(`.btn.primary`), 작은 도구 단추는 8px(`.btn.util`), 입력칸은 4px.
- 그림자는 아주 옅게(`--shadow-1`). 진한 남색 `--secondary` 는 히어로 띠 한 곳에만.
- 새 색·새 모서리 값을 만들지 말고 `app.css` 의 토큰을 씁니다.

## 실시간 기능

- 진행자 = Supabase Auth 의 `admin@ptw.local` (예전 ptw 관리자 비밀번호).
- `live_state` 한 줄(강의별): 회차(run), 현재 단계, 열린 단계, 따라가기, 공지, 스포트라이트, 종료(복습 모드).
- `live_posts`: 참여 글. 회차별로 나뉨. 연수생은 읽기·올리기, 진행자만 삭제.
- 폴링: 상태 5초(따라가기 켜면 2.5초), 글 6초(보이는 참여 블록이 있을 때만, 증분 조회). 무료 플랜 안에서 운영하는 것이 목표이므로 간격을 줄이거나 전체 조회로 바꾸지 않습니다.
- 활동 타이머는 `live_state.timer`({end, total, label, paused?})에 저장됩니다. end 는 서버 시각(ms)이고, 각 화면은 처음에 `rpc/ptw_now` 로 서버 시계와의 차이를 재서 보정한 시각(`live.now()`)으로 셉니다. 기기 시계(`Date.now()`)로 직접 계산하지 않습니다.
- 정리 도구(진행 도구 → 정리): 처음 상태로, 이번/지난 회차 기록 지우기, 시험 기록(`zz-` 로 시작하는 수업) 지우기. 글을 지울 때 연결된 그림·파일도 저장소에서 지웁니다. 시험용 수업 이름은 `zz-` 로 시작하게 만듭니다.
- 실시간 따라가기(Supabase Realtime): 무료 플랜 한도는 **초당 100건**이고 보낸 1건 + 받은 사람 수만큼 셉니다. 그래서
  - 움직이는 커서는 보내지 않습니다. 클릭한 자리만 잠깐 표시합니다.
  - 스크롤 위치는 스크롤이 멈췄을 때 보내고, 신호 사이 간격을 `(접속 인원+1) × 1000 / 80` ms 이상으로 늘립니다(50명이면 약 0.64초). 10초마다 한 번 다시 보내 늦게 들어온 사람도 맞춥니다.
  - 연수생은 [따라가기]가 켜졌을 때만 웹소켓(채널 `ptw-<slug>`)에 연결합니다.
  - 진행 현황: 연수생은 지금 보는 단계를 연결 없이(REST) 진행자 전용 채널 `ptw-<slug>-h` 로만 보냅니다(단계가 바뀔 때 + 30초마다). 서로의 위치를 모두에게 알리는 presence 는 쓰지 않습니다.
  - 이 구조를 바꿔 커서·presence·짧은 간격을 다시 넣지 않습니다.
- 휴대폰 리모컨(`&remote`): 진행자 로그인 후 단계·타이머·공지·잠금·도움 요청을 다룹니다. 단계 명령은 진행자 전용 채널(REST)로 보내고, 발표 화면(노트북의 진행자 페이지)이 받아 그 단계로 이동합니다. DB 의 `step` 이 다른 기기에서 바뀌어도 따라갑니다.
- 공개 채널이라 스크롤·클릭 신호는 누구나 보낼 수 있습니다(잠금·공지 같은 상태는 DB 권한으로 보호). 연수생이 직접 스크롤하면 따라가기가 잠시 꺼집니다.

## 하지 않는 것

- 빌드 도구/프레임워크 도입(파일을 바로 고쳐 배포하는 구조 유지)
- 여러 사람 편집 기능, 실명 데이터의 저장소 커밋
