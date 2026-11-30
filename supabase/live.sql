-- 교사 AI 연수 · 실시간 참여 기능 테이블
-- Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여 넣고 [Run] 을 한 번 누르면 됩니다.
-- 여러 번 실행해도 안전합니다(이미 있으면 건너뜀).
-- 진행자 계정: Authentication 에 있는 admin@ptw.local (기존 ptw 관리자 계정)

-- 1) 진행 상태: 강의마다 한 줄
create table if not exists public.live_state (
  lesson     text primary key check (char_length(lesson) <= 80),
  run        text not null default 'open' check (char_length(run) <= 40),
  step       text check (char_length(step) <= 80),
  unlocked   jsonb not null default '[]'::jsonb,
  follow     boolean not null default false,
  notice     text not null default '' check (char_length(notice) <= 300),
  spotlight  jsonb,
  ended      boolean not null default false,
  updated_at timestamptz not null default now()
);

-- 2) 참여 글: 답변·링크·그림·체크·도움 요청
create table if not exists public.live_posts (
  id         bigint generated always as identity primary key,
  lesson     text not null check (char_length(lesson) <= 80),
  run        text not null check (char_length(run) <= 40),
  block      text not null check (char_length(block) <= 80),
  kind       text not null check (kind in ('answer', 'board', 'upload', 'check', 'help')),
  name       text not null default '' check (char_length(name) between 1 and 40),
  title      text not null default '' check (char_length(title) <= 120),
  body       text not null default '' check (char_length(body) <= 2000),
  link       text not null default '' check (char_length(link) <= 500 and (link = '' or link ~* '^https?://')),
  img        text not null default '' check (char_length(img) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists live_posts_lesson_run_id on public.live_posts (lesson, run, id);

alter table public.live_state enable row level security;
alter table public.live_posts enable row level security;

-- 누구나 읽기 / 진행자만 상태 바꾸기
drop policy if exists live_state_read on public.live_state;
create policy live_state_read on public.live_state for select to anon, authenticated using (true);
drop policy if exists live_state_host on public.live_state;
create policy live_state_host on public.live_state for all to authenticated
  using ((auth.jwt() ->> 'email') = 'admin@ptw.local')
  with check ((auth.jwt() ->> 'email') = 'admin@ptw.local');

-- 누구나 읽기·올리기(진행 중인 회차에만) / 진행자만 지우기
drop policy if exists live_posts_read on public.live_posts;
create policy live_posts_read on public.live_posts for select to anon, authenticated using (true);
drop policy if exists live_posts_insert on public.live_posts;
create policy live_posts_insert on public.live_posts for insert to anon, authenticated
  with check (
    not exists (select 1 from public.live_state s where s.lesson = live_posts.lesson and s.ended)
    and (
      run = coalesce((select s.run from public.live_state s where s.lesson = live_posts.lesson), 'open')
    )
  );
drop policy if exists live_posts_delete on public.live_posts;
create policy live_posts_delete on public.live_posts for delete to authenticated
  using ((auth.jwt() ->> 'email') = 'admin@ptw.local');

grant select on public.live_state to anon, authenticated;
grant insert, update, delete on public.live_state to authenticated;
grant select, insert on public.live_posts to anon, authenticated;
grant delete on public.live_posts to authenticated;

-- 3) 그림 저장소: 공개 읽기, 500KB 이하 그림만 올리기
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('live-uploads', 'live-uploads', true, 524288, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 524288, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists live_uploads_insert on storage.objects;
create policy live_uploads_insert on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'live-uploads');
drop policy if exists live_uploads_delete on storage.objects;
create policy live_uploads_delete on storage.objects for delete to authenticated
  using (bucket_id = 'live-uploads' and (auth.jwt() ->> 'email') = 'admin@ptw.local');

-- (선택) 오래된 회차 정리: 90일 지난 참여 글 지우기
-- delete from public.live_posts where created_at < now() - interval '90 days';

-- ── 업그레이드 2(문서·HTML 파일 올리기) 내용도 함께 실행합니다 ──
-- 1) 참여 글 종류에 'file' 추가 + 파일 크기 칸
alter table public.live_posts drop constraint if exists live_posts_kind_check;
alter table public.live_posts add constraint live_posts_kind_check
  check (kind in ('answer', 'board', 'upload', 'check', 'help', 'file'));
alter table public.live_posts add column if not exists size integer not null default 0 check (size >= 0);

-- 1-2) 활동 타이머: 진행자가 맞춘 타이머를 모든 화면에 같이 보여 줌
alter table public.live_state add column if not exists timer jsonb;

-- 2) 문서 저장소: 공개 읽기, 10MB 이하, 정해진 확장자만 올리기
insert into storage.buckets (id, name, public, file_size_limit)
values ('live-files', 'live-files', true, 10485760)
on conflict (id) do update set public = true, file_size_limit = 10485760;

drop policy if exists live_files_insert on storage.objects;
create policy live_files_insert on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'live-files'
    and lower(storage.extension(name)) = any (array['pdf','hwp','hwpx','doc','docx','ppt','pptx','xls','xlsx','csv','txt','md','html','htm','zip'])
  );
drop policy if exists live_files_delete on storage.objects;
create policy live_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'live-files' and (auth.jwt() ->> 'email') = 'admin@ptw.local');

-- ── 업그레이드 3(타이머 서버 시계, 정리 도구) 내용도 함께 실행합니다 ──
-- 1) 서버 시각(밀리초): 기기 시계가 틀려도 모든 화면의 타이머가 같게 보이도록 보정에 씁니다.
create or replace function public.ptw_now() returns double precision
  language sql stable
  as $$ select extract(epoch from now()) * 1000 $$;
grant execute on function public.ptw_now() to anon, authenticated;

-- 2) 정리 도구: 진행자가 올라온 그림·파일 목록을 보고 지울 수 있게(목록 보기 권한은 진행자만)
drop policy if exists live_files_admin_select on storage.objects;
create policy live_files_admin_select on storage.objects for select to authenticated
  using (bucket_id in ('live-uploads', 'live-files') and (auth.jwt() ->> 'email') = 'admin@ptw.local');
