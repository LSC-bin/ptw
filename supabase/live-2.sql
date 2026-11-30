-- 교사 AI 연수 · 참여 기능 업그레이드 2 (문서·HTML 파일 올리기, 활동 타이머)
-- live.sql 을 이미 실행한 뒤에, SQL Editor 새 쿼리에 이 파일 전체를 붙여 넣고 [Run] 을 한 번 누르세요.
-- 여러 번 실행해도 안전합니다.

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
