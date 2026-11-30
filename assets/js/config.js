// 사이트 전체 설정. Supabase 공개(publishable) 키는 브라우저에 노출되는 값이라 여기 두어도 됩니다.
// 실제 권한은 supabase/live.sql 의 RLS 정책이 정합니다.
export const CONFIG = {
  siteName: '교사 AI 연수',
  supabaseUrl: 'https://pamgvqlvtlzvugayxnmt.supabase.co',
  supabaseKey: 'sb_publishable__OQrWszOKnEt6ibnsWoHrA_GuMAQRlL',
  adminEmail: 'admin@ptw.local',
  uploadBucket: 'live-uploads',
  fileBucket: 'live-files',
  // 폴링 간격(ms). 진행자가 따라가기를 켜면 stateFastMs 로 빨라집니다.
  stateMs: 5000,
  stateFastMs: 2500,
  postsMs: 6000,
  // 업로드 이미지 최대 변 길이(px)와 JPEG 품질
  imageMax: 1024,
  imageQuality: 0.8,
};
