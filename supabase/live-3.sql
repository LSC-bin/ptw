-- 교사 AI 연수 · 참여 기능 업그레이드 3 (타이머 서버 시계, 정리 도구)
-- live.sql · live-2.sql 을 실행한 뒤에, SQL Editor 새 쿼리에 이 파일 전체를 붙여 넣고 [Run] 을 한 번 누르세요.
-- 여러 번 실행해도 안전합니다.

-- 1) 서버 시각(밀리초): 기기 시계가 틀려도 모든 화면의 타이머가 같게 보이도록 보정에 씁니다.
create or replace function public.ptw_now() returns double precision
  language sql stable
  as $$ select extract(epoch from now()) * 1000 $$;
grant execute on function public.ptw_now() to anon, authenticated;

-- 2) 정리 도구: 진행자가 올라온 그림·파일 목록을 보고 지울 수 있게(목록 보기 권한은 진행자만)
drop policy if exists live_files_admin_select on storage.objects;
create policy live_files_admin_select on storage.objects for select to authenticated
  using (bucket_id in ('live-uploads', 'live-files') and (auth.jwt() ->> 'email') = 'admin@ptw.local');
