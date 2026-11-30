#!/usr/bin/env python3
"""기존 ptw(Supabase) 강의·탭·카드를 lessons/<slug>/lesson.md 파일로 옮깁니다.

사용법:
  python3 tools/migrate.py <덤프 폴더>      # courses.json, tabs.json, course_tabs.json, cards.json
  python3 tools/migrate.py --fetch <폴더>    # Supabase 에서 덤프를 받아 폴더에 저장한 뒤 변환

연수생 실명이 들어 있는 shared_cards, board 는 옮기지 않습니다.
카드 이미지(Supabase Storage)는 lessons/_shared/img/ 로 내려받습니다.
"""
import json
import os
import re
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SB = 'https://pamgvqlvtlzvugayxnmt.supabase.co'
KEY = 'sb_publishable__OQrWszOKnEt6ibnsWoHrA_GuMAQRlL'
TABLES = ['courses', 'tabs', 'course_tabs', 'cards']

SLUGS = {
    'c_prompt': 'claude-notebooklm',
    'c_agent': 'ai-agent',
    'cda2105bb': 'isabel-ms',
    'c2660dca1': 'vibecoding-guide',
    'c1c0f63d3': 'yeoncheon-ms',
    'c67e9cf52': 'claude-design',
    'c8f3f80ea': 'training-1019',
}


def fetch(dump):
    os.makedirs(dump, exist_ok=True)
    for t in TABLES:
        req = urllib.request.Request(f'{SB}/rest/v1/{t}?select=*', headers={'apikey': KEY, 'Authorization': 'Bearer ' + KEY})
        with urllib.request.urlopen(req) as r, open(os.path.join(dump, t + '.json'), 'wb') as f:
            f.write(r.read())


def num(v):
    try:
        return float(v or 0)
    except ValueError:
        return 0.0


def attr(v):
    v = str(v).replace('"', '”').replace('\n', ' ').strip()
    return f'"{v}"' if re.search(r'[\s{}=]', v) or not v else v


def clean_body(b):
    b = (b or '').replace('\r\n', '\n').strip('\n')
    # 예전 편집기의 그림 크기 표기 ![](url =700) → 표준 마크다운
    b = re.sub(r'!\[([^\]]*)\]\((\S+)\s+=\d+\)', r'![\1](\2)', b)
    # 블록 구분자와 겹치는 줄 보호
    b = re.sub(r'^(:::|\|\|\|)', r'\\\1', b, flags=re.M)
    return b


def local_img(url, img_dir):
    if not url.startswith(SB):
        return url
    name = url.rsplit('/', 1)[-1].split('?')[0]
    path = os.path.join(img_dir, name)
    if not os.path.exists(path):
        try:
            with urllib.request.urlopen(url) as r, open(path, 'wb') as f:
                f.write(r.read())
        except Exception as e:  # 받지 못하면 원래 주소 유지
            print('  ! 그림 받기 실패', url, e)
            return url
    return '../_shared/img/' + name


def main():
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        sys.exit(1)
    if args[0] == '--fetch':
        dump = args[1]
        fetch(dump)
    else:
        dump = args[0]
    load = lambda t: json.load(open(os.path.join(dump, t + '.json'), encoding='utf-8'))
    courses, tabs, links, cards = (load(t) for t in TABLES)
    tab_by = {t['id']: t for t in tabs}
    img_dir = os.path.join(ROOT, 'lessons', '_shared', 'img')
    os.makedirs(img_dir, exist_ok=True)

    for c in sorted(courses, key=lambda x: num(x['order'])):
        slug = SLUGS.get(c['id'], re.sub(r'[^\w-]', '-', c['id']))
        out = [
            '---',
            f"title: {c['name']}",
            f"code: {c['code']}",
            f"subtitle: {(c.get('description') or '').strip()}",
            'listed: false',
            f"legacy: {c['id']}",
            '---',
            '',
        ]
        my = sorted([l for l in links if l['courseId'] == c['id'] and not l.get('hidden')], key=lambda l: num(l['order']))
        n_cards = 0
        for l in my:
            t = tab_by.get(l['tabId'])
            if not t:
                continue
            if t.get('kind') == 'divider':
                out += [f"# {t['name'].strip()} {{part}}", '']
                continue
            a = [f"id={t['id']}"]
            if (t.get('icon') or '').strip():
                a.append(f"icon={attr(t['icon'].strip())}")
            out += [f"# {t['name'].strip()} {{{' '.join(a)}}}", '']
            tc = sorted([k for k in cards if k['tabId'] == t['id'] and not k.get('hidden')], key=lambda k: num(k['order']))
            for k in tc:
                ka = [f"id={k['id']}"]
                if k.get('group'):
                    ka.append(f"group={attr(k['group'])}")
                if k.get('tag'):
                    ka.append(f"tag={attr(k['tag'])}")
                if k.get('copy'):
                    ka.append('copy')
                if k.get('pinned'):
                    ka.append('pin')
                if k.get('img'):
                    ka.append(f"img={attr(local_img(k['img'], img_dir))}")
                    if k.get('imgAlt'):
                        ka.append(f"alt={attr(k['imgAlt'])}")
                title = (k.get('title') or '').strip().replace('{', '(').replace('}', ')')
                out += [f"::: card {title} {{{' '.join(ka)}}}", clean_body(k.get('body')), ':::', '']
                n_cards += 1
        d = os.path.join(ROOT, 'lessons', slug)
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, 'lesson.md'), 'w', encoding='utf-8') as f:
            f.write('\n'.join(out).rstrip() + '\n')
        print(f'{slug}: 탭 {len(my)}개, 카드 {n_cards}장')


if __name__ == '__main__':
    main()
