#!/usr/bin/env python3
"""수업 파일 점검 + lessons/index.json 만들기.

  python3 tools/check.py            # 모든 수업 점검, 문제 없으면 index.json 갱신
  python3 tools/check.py demo       # 한 수업만 점검

점검 항목: 머리말(title), 단계 id 중복, 알 수 없는 블록, 닫히지 않은 블록·코드 울타리,
블록 id 중복, 퀴즈 정답 유무, 슬라이더 형식, 저장소 안 파일(그림·체험) 존재, 강의 코드 중복.
오류가 있으면 종료 코드 1 을 돌려줍니다.
"""
import hashlib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LESSONS = os.path.join(ROOT, 'lessons')
BLOCKS = {'md', 'card', 'prompt', 'callout', 'steps', 'compare', 'tabs', 'toggle', 'reveal', 'quiz', 'flip', 'slider', 'builder', 'embed', 'html', 'image', 'video', 'qr', 'note', 'answer', 'board', 'upload', 'check', 'file', 'download', 'poll', 'words', 'questions'}
LIVE = {'answer', 'board', 'upload', 'check', 'file', 'poll', 'words', 'questions'}
FENCE = re.compile(r'^\s*(`{3,}|~{3,})')
ATTR = re.compile(r'([\w-]+)(?:=(?:"([^"]*)"|\'([^\']*)\'|(\S+)))?')


def attrs(s):
    out = {}
    for m in ATTR.finditer(s or ''):
        out[m.group(1)] = next((g for g in m.groups()[1:] if g is not None), True)
    return out


def split_title(t):
    m = re.search(r'\s*\{([^{}]*)\}\s*$', t)
    return (t[: m.start()].strip(), attrs(m.group(1))) if m else (t.strip(), {})


def parse(path):
    src = open(path, encoding='utf-8').read().replace('\r\n', '\n')
    meta, errs, warns = {}, [], []
    body = src
    if src.startswith('---\n'):
        end = src.find('\n---', 4)
        if end < 0:
            errs.append('머리말(---)이 닫히지 않았습니다')
        else:
            for line in src[4:end].split('\n'):
                if ':' in line:
                    k, v = line.split(':', 1)
                    meta[k.strip()] = v.strip().strip('"\'')
            body = src[end + 4 :].split('\n', 1)[1] if '\n' in src[end + 4 :] else ''
    steps, blocks = [], []
    step, block, fence, seq = None, None, None, 0
    off = src[: len(src) - len(body)].count('\n')
    for i, line in enumerate(body.split('\n'), start=off + 1):
        fm = FENCE.match(line)
        if fence:
            if fm and fm.group(1)[0] == fence[0] and len(fm.group(1)) >= len(fence) and line.strip() == fm.group(1):
                fence = None
            if block:
                block['lines'].append(line)
            continue
        if block:
            if line.strip() == ':::':
                blocks.append(block)
                block = None
                continue
            if fm:
                fence = fm.group(1)
            block['lines'].append(line)
            continue
        bm = re.match(r'^:::\s*([\w-]+)\s*(.*)$', line)
        if bm:
            seq += 1
            title, a = split_title(bm.group(2))
            block = {'type': bm.group(1), 'title': title, 'attrs': a, 'lines': [], 'line': i, 'step': step, 'id': a.get('id') or f'b{seq}'}
            continue
        hm = re.match(r'^#\s+(.+)$', line)
        if hm:
            title, a = split_title(hm.group(1))
            if a.get('part'):
                continue
            step = {'id': a.get('id') or f's{len(steps) + 1}', 'title': title, 'attrs': a, 'line': i}
            steps.append(step)
            continue
        if fm:
            fence = fm.group(1)
        elif re.match(r'^:::\s*$', line):
            warns.append(f'{i}행: 짝이 없는 ::: 줄')
    if block:
        errs.append(f"{block['line']}행: '{block['type']}' 블록이 ::: 로 닫히지 않았습니다")
        blocks.append(block)
    if fence:
        errs.append('코드 울타리(```)가 닫히지 않았습니다')
    return meta, steps, blocks, errs, warns


def check(slug):
    d = os.path.join(LESSONS, slug)
    path = os.path.join(d, 'lesson.md')
    meta, steps, blocks, errs, warns = parse(path)
    if not meta.get('title'):
        errs.append('머리말에 title 이 없습니다')
    seen = {}
    for s in steps:
        if s['id'] in seen:
            errs.append(f"{s['line']}행: 단계 id '{s['id']}' 가 {seen[s['id']]}행과 겹칩니다")
        seen[s['id']] = s['line']
        try:
            int(s['attrs'].get('min', 0) or 0)
        except ValueError:
            errs.append(f"{s['line']}행: min 은 숫자여야 합니다")
    if not steps:
        errs.append('단계(# 제목)가 하나도 없습니다')
    bids = {}
    for b in blocks:
        ln, t = b['line'], b['type']
        body = '\n'.join(b['lines'])
        if t not in BLOCKS:
            errs.append(f"{ln}행: 알 수 없는 블록 '{t}'")
            continue
        if b['id'] in bids:
            errs.append(f"{ln}행: 블록 id '{b['id']}' 가 {bids[b['id']]}행과 겹칩니다")
        bids[b['id']] = ln
        if t in LIVE and not b['attrs'].get('id'):
            warns.append(f"{ln}행: 참여 블록 '{t}' 에 id 를 붙이면 내용을 고쳐도 참여 기록이 유지됩니다 (예: {{id={t}-1}})")
        if t == 'quiz':
            opts = re.findall(r'^\s*[-*]\s*\[( |x|X)\]', body, re.M)
            if len(opts) < 2:
                errs.append(f'{ln}행: 퀴즈 보기가 2개 미만입니다')
            elif not any(o.strip() for o in opts):
                errs.append(f'{ln}행: 퀴즈에 정답([x])이 없습니다')
        if t == 'slider':
            vars_ = [l for l in body.split('\n') if l.strip() and not l.strip().startswith(('=', '>'))]
            for l in vars_:
                if not re.search(r'\|\s*-?[\d.]+\s*\.\.\s*-?[\d.]+', l):
                    errs.append(f'{ln}행: 슬라이더 줄 형식이 틀렸습니다 → "{l.strip()}" (예: A | 이름 | 0..10 = 5)')
            if not any(l.strip().startswith('=') for l in body.split('\n')):
                warns.append(f'{ln}행: 슬라이더에 결과(= 식) 줄이 없습니다')
        if t == 'poll' and len(re.findall(r'^\s*[-*]\s+\S', body, re.M)) < 2:
            errs.append(f'{ln}행: 투표 보기(- 보기)가 2개 미만입니다')
        if t == 'builder' and not re.search(r'^\s*\?', body, re.M):
            errs.append(f'{ln}행: 조립기에 "? 이름 | 보기" 줄이 없습니다')
        if t in ('compare', 'tabs', 'toggle', 'reveal', 'flip') and '|||' not in body and t != 'flip':
            warns.append(f'{ln}행: {t} 블록에 ||| 구분이 없습니다(칸이 하나뿐)')
        for key in ('img', 'src'):
            v = b['attrs'].get(key)
            if isinstance(v, str) and v and not re.match(r'^(https?:|data:|/)', v):
                if not os.path.exists(os.path.normpath(os.path.join(d, v))):
                    errs.append(f'{ln}행: 파일이 없습니다 → {v}')
        if t == 'download':
            for l in body.split('\n'):
                path = re.sub(r'^\s*[-*]\s*', '', l).split('|')[0].strip()
                if path and not re.match(r'^(https?:|/)', path) and not os.path.exists(os.path.normpath(os.path.join(d, path))):
                    errs.append(f'{ln}행: 내려받을 파일이 없습니다 → {path}')
        if t == 'file' and b['attrs'].get('accept'):
            ok = {'pdf','hwp','hwpx','doc','docx','ppt','pptx','xls','xlsx','csv','txt','md','html','htm','zip'}
            bad = [x for x in re.split(r'\s*,\s*', str(b['attrs']['accept']).lower()) if x.lstrip('.') not in ok]
            if bad:
                errs.append(f"{ln}행: file 블록 accept 에 허용되지 않는 확장자 {bad}")
        if t in ('embed', 'html') and not b['attrs'].get('src') and not body.strip():
            errs.append(f'{ln}행: embed 에 src 도 HTML 본문도 없습니다')
        for m in re.finditer(r'!\[[^\]]*\]\(([^)\s]+)', body):
            v = m.group(1)
            if not re.match(r'^(https?:|data:|/)', v) and not os.path.exists(os.path.normpath(os.path.join(d, v))):
                errs.append(f'{ln}행: 본문 그림 파일이 없습니다 → {v}')
    code = meta.get('code', '')
    info = {
        'slug': slug,
        'code': code,  # 아래 main() 에서 해시로 바꾸고 빼냅니다
        'title': meta.get('title', slug),
        'subtitle': meta.get('subtitle', ''),
        'date': meta.get('date', ''),
        'duration': meta.get('duration', ''),
        'listed': meta.get('listed', 'false').lower() == 'true',
        'steps': len(steps),
        'minutes': sum(int(s['attrs'].get('min', 0) or 0) for s in steps if str(s['attrs'].get('min', 0)).isdigit()),
    }
    return info, errs, warns


def norm_code(c):
    return re.sub(r'\s+', '', str(c or '')).lower()


def code_hash(c):
    # assets/js/gate.js 의 codeHash() 와 같은 계산(앞에 'ptw:' 를 붙인 SHA-256)
    return hashlib.sha256(('ptw:' + norm_code(c)).encode('utf-8')).hexdigest() if norm_code(c) else ''


def public_entry(i):
    # 강의 이름(코드)은 해시로만 남깁니다. 비공개 강의는 제목·소개도 목록에 넣지 않습니다.
    e = {k: v for k, v in i.items() if k != 'code'}
    e['codeHash'] = code_hash(i['code'])
    if not i['listed']:
        e = {k: e[k] for k in ('slug', 'listed', 'codeHash', 'steps', 'minutes')}
    return e


def main():
    only = sys.argv[1:]
    slugs = sorted(x for x in os.listdir(LESSONS) if os.path.isfile(os.path.join(LESSONS, x, 'lesson.md')))
    infos, bad = [], False
    for slug in slugs:
        info, errs, warns = check(slug)
        infos.append(info)
        if only and slug not in only:
            continue
        mark = '✗' if errs else '✓'
        print(f"{mark} {slug}: 단계 {info['steps']}개" + (f", {info['minutes']}분" if info['minutes'] else ''))
        for e in errs:
            print('   오류:', e)
        for w in warns:
            print('   참고:', w)
        bad = bad or bool(errs)
    codes = {}
    for i in infos:
        c = norm_code(i['code'])
        if c and c in codes:
            print(f"✗ 강의 코드 '{i['code']}' 가 {codes[c]} 와 {i['slug']} 에서 겹칩니다 (띄어쓰기·대소문자 무시)")
            bad = True
        codes[c] = i['slug']
    if bad:
        print('\n오류가 있어 index.json 을 바꾸지 않았습니다.')
        sys.exit(1)
    with open(os.path.join(LESSONS, 'index.json'), 'w', encoding='utf-8') as f:
        json.dump([public_entry(i) for i in infos], f, ensure_ascii=False, indent=1)
        f.write('\n')
    print(f'\nlessons/index.json 갱신: 강의 {len(infos)}개')


if __name__ == '__main__':
    main()
