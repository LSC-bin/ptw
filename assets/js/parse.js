// 수업 파일(lesson.md) 파서. 형식은 docs/lesson-format.md 참고.
//
//   ---                      ← 머리말(key: value)
//   title: ...
//   ---
//   # 단계 제목 {min=10 icon=◎ lock}
//   일반 마크다운
//   ::: card 카드 제목 {tag=개념 copy}
//   카드 본문(마크다운)
//   :::

const FENCE_RE = /^\s*(`{3,}|~{3,})/;

export function parseAttrs(s) {
  const out = {};
  const re = /([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|(\S+)))?/g;
  let m;
  while ((m = re.exec(s || ''))) {
    out[m[1]] = m[2] ?? m[3] ?? m[4] ?? true;
  }
  return out;
}

export function splitTitle(text) {
  const m = text.match(/\s*\{([^{}]*)\}\s*$/);
  if (!m) return [text.trim(), {}];
  return [text.slice(0, m.index).trim(), parseAttrs(m[1])];
}

function parseFrontMatter(src) {
  const meta = {};
  if (!src.startsWith('---\n')) return [meta, src];
  const end = src.indexOf('\n---', 4);
  if (end < 0) return [meta, src];
  src.slice(4, end).split('\n').forEach((line) => {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
  });
  const rest = src.slice(end + 4);
  return [meta, rest.slice(rest.indexOf('\n') + 1)];
}

export function parseLesson(raw) {
  const [meta, body] = parseFrontMatter(String(raw).replace(/\r\n?/g, '\n'));
  const lesson = { meta, intro: [], steps: [], parts: [] };
  let step = null;
  let part = '';
  let block = null;
  let buf = [];
  let fence = null; // 현재 열린 코드 울타리 표시(``` 등)
  let blockSeq = 0;

  const target = () => (step ? step.blocks : lesson.intro);
  const flushText = () => {
    const t = buf.join('\n');
    buf = [];
    if (t.trim()) target().push({ type: 'md', body: t, id: 'b' + ++blockSeq });
  };

  for (const line of body.split('\n')) {
    const fm = line.match(FENCE_RE);
    if (fence) {
      (block ? block.lines : buf).push(line);
      if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length && line.trim() === fm[1]) fence = null;
      continue;
    }
    if (block) {
      if (line.trim() === ':::') {
        block.body = block.lines.join('\n');
        delete block.lines;
        target().push(block);
        block = null;
        continue;
      }
      if (fm) fence = fm[1];
      block.lines.push(line);
      continue;
    }
    const bm = line.match(/^:::\s*([\w-]+)\s*(.*)$/);
    if (bm) {
      flushText();
      const [title, attrs] = splitTitle(bm[2] || '');
      blockSeq++;
      block = { type: bm[1], title, attrs, lines: [], id: attrs.id || 'b' + blockSeq };
      continue;
    }
    const hm = line.match(/^#\s+(.+)$/);
    if (hm) {
      flushText();
      const [title, attrs] = splitTitle(hm[1]);
      if (attrs.part) {
        part = title;
        lesson.parts.push(title);
        continue;
      }
      step = {
        id: attrs.id || 's' + (lesson.steps.length + 1),
        title,
        icon: attrs.icon && attrs.icon !== true ? attrs.icon : '',
        min: Number(attrs.min) || 0,
        lock: !!attrs.lock,
        part,
        attrs,
        blocks: [],
      };
      lesson.steps.push(step);
      continue;
    }
    if (fm) fence = fm[1];
    buf.push(line);
  }
  if (block) {
    block.body = block.lines.join('\n');
    delete block.lines;
    target().push(block);
  }
  flushText();
  return lesson;
}

// 본문을 ||| 줄로 나눕니다. 각 조각의 첫 줄이 "## 이름"이면 label 로 씁니다.
export function splitPanes(body) {
  const panes = [];
  let cur = [];
  let fence = null;
  for (const line of String(body || '').split('\n')) {
    const fm = line.match(FENCE_RE);
    if (fence) {
      if (fm && fm[1][0] === fence[0] && line.trim() === fm[1]) fence = null;
      cur.push(line);
      continue;
    }
    if (fm) fence = fm[1];
    if (line.trim() === '|||') {
      panes.push(cur);
      cur = [];
      continue;
    }
    cur.push(line);
  }
  panes.push(cur);
  return panes
    .map((lines) => {
      while (lines.length && !lines[0].trim()) lines.shift();
      let label = '';
      if (lines.length && /^##\s+/.test(lines[0])) label = lines.shift().replace(/^##\s+/, '').trim();
      return { label, body: lines.join('\n').trim() };
    })
    .filter((p) => p.label || p.body);
}
