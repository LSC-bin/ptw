// 비공개 강의 입장 확인. 강의 이름(코드)은 index.json 에 해시로만 저장되고,
// 첫 화면이나 강의 페이지의 입력칸에 맞는 이름을 넣은 탭에서만 강의가 열립니다.
// (공개 저장소라 파일 자체를 숨기지는 못합니다. 목록·검색·주소로 쉽게 들어오는 길을 막는 장치입니다.)

// 띄어쓰기·대소문자 무시
export const normalizeCode = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();

export async function codeHash(s) {
  const data = new TextEncoder().encode('ptw:' + normalizeCode(s));
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 입력한 이름에 맞는 강의 찾기(공개 강의는 slug 로도 찾음)
export async function findByCode(index, input) {
  const h = await codeHash(input);
  const n = normalizeCode(input);
  return index.find((x) => x.codeHash === h) || index.find((x) => x.listed && x.slug === n) || null;
}

const KEY = (slug) => 'ptw2_enter:' + slug;
export function hasPass(slug) {
  try {
    return sessionStorage.getItem(KEY(slug)) === '1';
  } catch {
    return false;
  }
}
export function grantPass(slug) {
  try {
    sessionStorage.setItem(KEY(slug), '1');
  } catch {}
}
