#!/usr/bin/env node
// 公開 HTML からサイト内検索の索引 (assets/search/search-index.json) を作る。
// 依存なし。sitemap.xml と照らし、noindex と下書きの dir は外す。
// 入力した語は扱わない (索引は公開頁の題・見出し・本文だけから作る)。
// 外のサイトの一次情報は、規則の file (scripts/search-index-rules.json) で選び、
// 外のサイトには接続しない (fetch しない)。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_OUTPUT = 'assets/search/search-index.json';
export const RULES_FILE = 'scripts/search-index-rules.json';
// 索引の大きさの上限 (byte)。
export const MAX_INDEX_BYTES = 100000;
// 下書き・部品・配布物の dir。ここは索引に入れない。
export const EXCLUDED_DIRS = ['_site', '_site2', '_workspace', 'drafts', 'hero-preview', 'assets', 'dist', 'node_modules', 'tests', 'functions', 'docs'];
// 索引に入れない頁 (sitemap に無い法定頁などは入れてよい。部品とエラー頁は外す)。
export const EXCLUDED_FILES = new Set(['404.html']);
export const SOURCE_TYPES = ['自社の頁', '資料', '公式の登録', '公式の発表'];
export const NO_RULE_REASON = '規則に無い (当社に関する一次情報と確かめていない)';
export const ENTITIES_FILE = 'scripts/search-entities.json';
export const ENTITY_KINDS = ['人', '会社', '研修', 'サービス', '道具', '採択', '受賞', '登録', '協業先'];
export const MAX_ENTITY_SUMMARY = 120;
export const MAX_ENTITY_LINKS = 7;

function decodeEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}
function stripTags(html) { return html.replace(/<[^>]+>/g, ' '); }
function collapse(text) { return text.replace(/\s+/g, ' ').trim(); }

function readSitemap(root) {
  const file = path.join(root, 'sitemap.xml');
  if (!existsSync(file)) return null;
  const urls = [...readFileSync(file, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  const origins = new Set(urls.map((u) => { try { return new URL(u).origin; } catch { return null; } }).filter(Boolean));
  return { urls, origins: [...origins], paths: new Set(urls.map((u) => new URL(u).pathname)) };
}

function listTrackedHtml(root) {
  const out = execFileSync('git', ['ls-files', '-z', '--', '*.html', '*.htm'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\0').filter(Boolean);
}

function isNoindex(html) {
  return /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(html)
    || /<meta[^>]+content=["'][^"']*noindex[^"']*["'][^>]+name=["']robots["']/i.test(html);
}

function firstMatch(html, re) { const m = html.match(re); return m ? decodeEntities(m[1]) : ''; }

function extractMain(html) {
  const m = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  return m ? m[1] : html.replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, ' ').replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, ' ').replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, ' ');
}

function cleanFragment(fragment) {
  return fragment
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    // 英語の対訳 (lang="en") は索引に入れない。日本語の頁の検索に混ざるのを防ぐ。
    .replace(/<(p|span|div|li|dd|dt|h[1-6]|a|button)\b[^>]*\slang=["']en["'][^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
}

function textOf(fragment) {
  // 日本語の間の tag の跡は空白にしない (「臨床と 運用の」のようにならないように)
  return collapse(decodeEntities(stripTags(cleanFragment(fragment)).replace(/(?<=[一-鿿ぁ-ゟァ-ヶ])\s+(?=[一-鿿ぁ-ゟァ-ヶ、。・])/g, '')
    .replace(/(?<=[、。・])\s+(?=[一-鿿ぁ-ゎァ-ヶ])/g, '')));
}

function makeId(file, anchor) {
  const base = file.replace(/\.html?$/i, '').replace(/^index$/i, 'home').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
  return anchor ? `${base}-${anchor.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}` : base;
}

/** 1 頁分: 題・説明・見出し・本文の要約・URL と、節ごとの見出し (anchor) を返す。 */
export function parsePage(file, html, { origin = '' } = {}) {
  const head = (html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i) || [, ''])[1];
  const title = collapse(firstMatch(html, /<title[^>]*>([\s\S]*?)<\/title>/i)) || file;
  const description = collapse(firstMatch(head, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)
    || firstMatch(head, /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i));
  const canonicalPath = (() => { const c = firstMatch(head, /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i); try { return c ? new URL(c).pathname : null; } catch { return null; } })();
  const main = extractMain(html);
  const h1s = [...main.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => textOf(m[1])).filter(Boolean);
  // 見出しと節。h2/h3 自身に id が無ければ、囲んでいる一番近い <section id="..."> の id を節の anchor に使う。
  // 節の本文は、その見出しから次の見出し (h2/h3) までとする (頁全体ではない)。
  const headings = [];
  const re = /<(section|div)\b([^>]*)>|<h([2-3])\b([^>]*)>([\s\S]*?)<\/h\3>/gi;
  let m; let lastSectionId = '';
  let lastH2 = ''; // 直前の level 2 の見出し (level 3 の parent に使う)
  const marks = [];
  while ((m = re.exec(main))) {
    if (m[1]) {
      const id = (m[2].match(/\bid=["']([^"']+)["']/) || [])[1] || '';
      if (id) lastSectionId = id;
      if (id && m[1] === 'section') lastH2 = '';
      continue;
    }
    const text = textOf(m[5]);
    if (!text) continue;
    const ownId = (m[4].match(/\bid=["']([^"']+)["']/) || [])[1] || '';
    if (Number(m[3]) === 2) lastH2 = text;
    marks.push({ level: Number(m[3]), id: ownId || lastSectionId, text, parent: Number(m[3]) === 3 ? lastH2 : '', start: m.index, end: re.lastIndex });
  }
  marks.forEach((mk, i) => {
    const nextStart = i + 1 < marks.length ? marks[i + 1].start : main.length;
    headings.push({ level: mk.level, id: mk.id, text: mk.text, sectionText: textOf(main.slice(mk.end, nextStart)), parent: mk.parent });
  });
  const body = textOf(main);
  const urlPath = canonicalPath || `/${file.replace(/(^|\/)index\.html?$/i, '$1')}`;
  return {
    file, title, description, h1: h1s, headings, body, urlPath,
    url: `${origin}${urlPath === '/' ? '/' : urlPath}`,
    noindex: isNoindex(html),
  };
}

export function summarize(text, max = 160) {
  const sentences = text.split(/(?<=[。！？!?])\s*/).filter((s) => s.trim().length > 1);
  let out = '';
  for (const s of sentences) { if ((out + s).length > max) break; out += s; }
  if (!out) out = text.slice(0, max);
  // 途中で切ったときは「…」を付ける (文の区切りで終わっているときは付けない)
  return out.length > max ? out.slice(0, max - 1) + '…' : (out.length < text.length && !/[。！？!?]$/.test(out) ? out.slice(0, max - 1) + '…' : out);
}

/** 1 頁から索引の項目を作る。頁 1 件 + id の付いた節 (h2/h3) ごとに 1 件。
 *  どの項目にも description を入れない (窓の js は summary だけを使う)。
 *  お知らせ (news/) は題・見出し・日付・URL・summary だけにし、body と節の項目は作らない。 */
export function toEntries(page, { summaryLength = 120, bodyLength = 160, withSections = true } = {}) {
  const entries = [];
  const dateM = page.file.match(/^news\/(\d{4}-\d{2}-\d{2})-/);
  const date = dateM ? { date: dateM[1] } : {};
  const baseId = makeId(page.file);
  if (dateM) {
    entries.push({
      id: baseId, title: page.h1[0] || page.title, page: page.file, url: page.urlPath,
      summary: page.description || summarize(page.body, 60),
      headings: ['お知らせ'].concat(page.headings.map((h) => h.text)), ...date,
    });
    return entries;
  }
  entries.push({
    id: baseId, title: page.h1[0] || page.title, page: page.file, url: page.urlPath,
    summary: page.description || summarize(page.body, summaryLength),
    headings: page.headings.map((h) => h.text), body: page.body.slice(0, bodyLength),
  });
  if (withSections) {
    for (const h of page.headings) {
      if (!h.id) continue;
      // 英字だけの level 3 の見出しは親見出しを付けて区別する (例: 「体制を整える：Lite」)
      const title = (h.level === 3 && h.parent && !/[ぁ-んァ-ヶ一-鿿]/.test(h.text)) ? `${h.parent}：${h.text}` : h.text;
      entries.push({
        id: makeId(page.file, h.id), title, page: page.file, url: `${page.urlPath}#${h.id}`,
        summary: summarize(h.sectionText, 60) || page.description || summarize(page.body, 60),
        headings: [h.text],
      });
    }
  }
  // 同じ id になった節には番号を付ける (id は固定で一意)。
  const seen = Object.create(null);
  for (const e of entries) { if (seen[e.id]) { seen[e.id] += 1; e.id = `${e.id}-${seen[e.id]}`; } else seen[e.id] = 1; }
  return entries;
}

/** 公開 HTML を全部選ぶ。追跡される HTML のうち、noindex・除外 dir・sitemap に無い頁を外す。 */
export function selectPublicPages(root, { tracked, sitemap, excludedDirs = EXCLUDED_DIRS, excludedFiles = EXCLUDED_FILES, read = readFileSync } = {}) {
  const included = []; const excluded = []; const notInSitemap = [];
  for (const file of tracked) {
    const dir = file.includes('/') ? file.split('/')[0] : '';
    if (excludedDirs.includes(dir)) { excluded.push({ file, reason: `下書き・部品の dir (${dir}/)` }); continue; }
    if (excludedFiles.has(file) || /\/partials\//.test(file)) { excluded.push({ file, reason: '部品・エラー頁' }); continue; }
    const html = read(path.join(root, file), 'utf8');
    if (isNoindex(html)) { excluded.push({ file, reason: 'noindex' }); continue; }
    const urlPath = `/${file.replace(/(^|\/)index\.html?$/i, '$1')}`;
    // sitemap.xml に無い公開頁は外さず、警告として記録する (news/ が当たる。索引に入れないと利用者が辿れない)。
    if (sitemap && !sitemap.paths.has(urlPath) && !sitemap.paths.has(`/${file}`)) notInSitemap.push({ file, urlPath });
    included.push({ file, html });
  }
  return { included, excluded, notInSitemap };
}

/** 違う頁の項目と同じ題を持つ、トップページ (index.html) の節の題に「（トップページ）」を付ける。 */
export function disambiguateTitles(entries) {
  const pagesByTitle = new Map();
  for (const e of entries) {
    const pages = pagesByTitle.get(e.title) || new Set();
    pages.add(e.page);
    pagesByTitle.set(e.title, pages);
  }
  return entries.map((e) => {
    if (e.page !== 'index.html' || !e.url.includes('#')) return e;
    if ((pagesByTitle.get(e.title) || new Set()).size < 2) return e;
    return { ...e, title: `${e.title}（トップページ）` };
  });
}

/** URL を正規化する: `&amp;` を戻し、`utm_` で始まる query を外す。 */
export function normalizeExternalUrl(href) {
  let u;
  try { u = new URL(decodeEntities(String(href)).trim()); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  for (const key of [...u.searchParams.keys()]) {
    if (key.startsWith('utm_')) u.searchParams.delete(key);
  }
  return u.toString();
}

export function readRules(root) {
  const file = path.join(root, RULES_FILE);
  if (!existsSync(file)) return { externalSources: [] };
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return { externalSources: [] }; }
}

/** 決まった語の項目 (scripts/search-entities.json) を読む。
 *  file が無ければ空。JSON が壊れていたら throw (黙って空にしない)。 */
export function readEntities(root, file = ENTITIES_FILE) {
  const p = path.join(root, file);
  if (!existsSync(p)) return { entities: [] };
  return JSON.parse(readFileSync(p, 'utf8'));
}

/** parsePage の結果から、題・説明・h1・見出しの字 (text と sectionText)・本文をつないだ字を返す。 */
export function pageEvidenceText(page) {
  return [page.title, page.description, ...page.h1, ...page.headings.flatMap((h) => [h.text, h.sectionText]), page.body].join('');
}

/** URL に当たる規則のうち、prefix が最も長いものを返す。当たらなければ null。 */
export function matchRule(url, rules) {
  let best = null;
  for (const r of rules || []) {
    if (typeof r.prefix === 'string' && url.startsWith(r.prefix) && (!best || r.prefix.length > best.prefix.length)) best = r;
  }
  return best;
}

/** 索引に入れた自社の頁の <a href="https://..."> を集める。外のサイトには接続しない。 */
export function collectExternalLinks(included) {
  const byUrl = new Map();
  for (const { file, html } of included) {
    for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const attrs = m[1];
      const href = (attrs.match(/\bhref=["']([^"']+)["']/i) || [])[1] || '';
      if (!/^https:\/\//i.test(href.trim())) continue;
      const url = normalizeExternalUrl(href);
      if (!url) continue;
      let text = collapse(decodeEntities(stripTags(m[2]))).replace(/↗\s*$/, '').trim();
      if (!text) text = collapse(decodeEntities((attrs.match(/\baria-label=["']([^"']+)["']/i) || [])[1] || ''));
      if (!text) text = collapse(decodeEntities((attrs.match(/\btitle=["']([^"']+)["']/i) || [])[1] || ''));
      const rec = byUrl.get(url) || { url, texts: [], pages: [] };
      if (text && !rec.texts.includes(text)) rec.texts.push(text);
      if (!rec.pages.includes(file)) rec.pages.push(file);
      byUrl.set(url, rec);
    }
  }
  return [...byUrl.values()].sort((a, b) => a.url.localeCompare(b.url));
}

/** 外の link を規則で選び、索引の項目と、一覧のための記録を作る。 */
export function selectExternalLinks(links, rules) {
  const out = [];
  for (const link of links) {
    const rule = matchRule(link.url, rules);
    const include = !!(rule && rule.include);
    const type = rule ? rule.type || '-' : '-';
    const title = (link.texts[0] || (rule && rule.title) || link.url);
    const host = (() => { try { return new URL(link.url).host; } catch { return ''; } })();
    out.push({
      include, url: link.url, title, type, pages: link.pages,
      reason: include ? '' : (rule ? rule.reason : NO_RULE_REASON),
      entry: include ? {
        id: `ext-${createHash('sha1').update(link.url).digest('hex').slice(0, 10)}`,
        title, url: link.url, summary: `${rule.type}・${host}`, headings: [rule.type],
        external: true, sourceType: rule.type, page: link.pages[0],
      } : null,
    });
  }
  return out;
}

/** 決まった語の項目を確かめて、索引の項目を作る。
 *  確かめに落ちても止めず、errors に「<id>: <理由>」を全部集める。
 *  pages は file 名 -> parsePage の結果 の Map。entries はそれまでに作った索引の項目。 */
export function buildEntityEntries(entities, { pages, entries }) {
  const out = []; const records = []; const errors = [];
  const strip = (s) => String(s == null ? '' : s).replace(/\s+/g, '');
  const byUrl = new Map(entries.map((e) => [e.url, e]));
  const usedIds = new Set(entries.map((e) => e.id));
  const usedRawIds = new Set();
  for (const ent of entities || []) {
    const id = ent && typeof ent.id === 'string' ? ent.id : String(ent && ent.id);
    const before = errors.length;
    const bad = (reason) => errors.push(`${id}: ${reason}`);
    if (typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id)) bad('id が /^[a-z0-9-]+$/ に合わない');
    if (usedIds.has(`entity-${id}`) || usedRawIds.has(id)) bad('id がほかの項目と重なる');
    if (!ENTITY_KINDS.includes(ent.kind)) bad(`kind が一覧に無い (${ent.kind})`);
    if (!ent.title) bad('title が空');
    const names = Array.isArray(ent.names) ? ent.names : null;
    const words = Array.isArray(ent.words) ? ent.words : null;
    const allWords = names && words ? [...names, ...words] : [];
    if (!names || !words || !allWords.every((w) => typeof w === 'string')) bad('names/words が文字列の配列でない');
    if (allWords.length < 1) bad('語が 1 語も無い');
    for (const w of allWords) {
      if (typeof w === 'string' && w.replace(/[\s\p{P}\p{S}]/gu, '').length < 2) bad(`語が短い (${w})`);
    }
    const summary = ent.summary;
    if (!summary) bad('summary が空');
    else if ([...summary].length > MAX_ENTITY_SUMMARY) bad(`summary が ${MAX_ENTITY_SUMMARY} 字を超える`);
    const evidence = Array.isArray(ent.evidence) ? ent.evidence : [];
    if (evidence.length < 1) bad('evidence が 1 つも無い');
    for (const ev of evidence) {
      const page = ev && pages.get(ev.page);
      if (!page) { bad(`evidence の頁が無い (${ev && ev.page})`); continue; }
      if (!strip(pageEvidenceText(page)).includes(strip(ev.text))) bad(`evidence の字が頁に無い (${ev.page})`);
    }
    const links = Array.isArray(ent.links) ? ent.links : [];
    if (links.length < 1) bad('links が 1 個も無い');
    if (links.length > MAX_ENTITY_LINKS) bad(`links が ${links.length} 個 (上限 ${MAX_ENTITY_LINKS})`);
    if (new Set(links).size !== links.length) bad('links が重なる');
    if (links.length && (typeof links[0] !== 'string' || !links[0].startsWith('/'))) bad('先頭の link が自社の頁 (/ で始まる) でない');
    for (const u of links) {
      if (typeof u !== 'string' || !byUrl.has(u)) bad(`link が索引の項目に無い (${u})`);
    }
    if (errors.length > before) continue;
    usedIds.add(`entity-${id}`);
    usedRawIds.add(id);
    out.push({
      id: `entity-${id}`, entity: true, kind: ent.kind, title: ent.title,
      url: links[0], summary, names, words,
      links: links.map((u) => {
        const t = byUrl.get(u);
        return { title: t.title, url: u, ...(t.external ? { external: true } : {}) };
      }),
    });
    records.push({ id, kind: ent.kind, title: ent.title, sources: [...new Set(evidence.map((ev) => ev.page))], links });
  }
  return { entries: out, records, errors };
}

/** 一次情報の一覧 (markdown) を作る。 */
export function buildSourcesMarkdown({ date, bytes, entryCount, pages, excluded, external, entities = [] }) {
  const lines = [];
  lines.push(`作った日: ${date}`);
  lines.push(`索引の大きさ: ${bytes} byte`);
  lines.push(`項目の数: ${entryCount}`);
  lines.push('');
  lines.push('| 出どころ | 種類 | URL | 索引に入れたか | 入れない理由 |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const p of pages) {
    const type = p.file.startsWith('news/') ? 'お知らせ' : '自社の頁';
    lines.push(`| ${p.file} | ${type} | https://cursorvers.com${p.urlPath === '/' ? '/' : p.urlPath} | 入れた |  |`);
  }
  const byReasonDir = new Map();
  for (const e of excluded) {
    if (/下書き・部品の dir/.test(e.reason)) {
      const key = e.reason;
      const rec = byReasonDir.get(key) || { reason: e.reason, files: 0 };
      rec.files += 1;
      byReasonDir.set(key, rec);
    } else {
      lines.push(`| ${e.file} | - | - | 入れない | ${e.reason} |`);
    }
  }
  for (const rec of byReasonDir.values()) {
    lines.push(`| - | - | - | 入れない | ${rec.reason} の ${rec.files} 件 |`);
  }
  for (const x of external) {
    lines.push(`| ${x.title} | ${x.type} | ${x.url} | ${x.include ? '入れた' : '入れない'} | ${x.reason} |`);
  }
  lines.push('');
  lines.push('## 決まった語の項目');
  lines.push('| 語 | 種類 | 出どころの頁 | link |');
  lines.push('| --- | --- | --- | --- |');
  for (const ent of entities) {
    lines.push(`| ${ent.title} | ${ent.kind} | ${ent.sources.join('、')} | ${ent.links.join(' ')} |`);
  }
  return lines.join('\n') + '\n';
}

export function build({ root = ROOT, output = DEFAULT_OUTPUT, version, maxBytes = MAX_INDEX_BYTES, write, rulesPath, entitiesPath } = {}) {
  const sitemap = readSitemap(root);
  const tracked = listTrackedHtml(root);
  const { included, excluded, notInSitemap } = selectPublicPages(root, { tracked, sitemap });
  const origin = sitemap && sitemap.origins[0] ? sitemap.origins[0] : '';
  let entries = []; const pages = []; const pagesMap = new Map();
  for (const { file, html } of included) {
    const page = parsePage(file, html, { origin });
    pagesMap.set(file, page);
    pages.push({ file: page.file, title: page.title, urlPath: page.urlPath });
    entries = entries.concat(toEntries(page));
  }
  entries = disambiguateTitles(entries);
  const rulesFile = rulesPath ? path.join(root, rulesPath) : path.join(root, RULES_FILE);
  let rules = { externalSources: [] };
  if (existsSync(rulesFile)) { try { rules = JSON.parse(readFileSync(rulesFile, 'utf8')); } catch { rules = { externalSources: [] }; } }
  const external = selectExternalLinks(collectExternalLinks(included), rules.externalSources);
  entries = entries.concat(external.filter((x) => x.entry).map((x) => x.entry));
  const entityData = readEntities(root, entitiesPath || ENTITIES_FILE);
  const entityResult = buildEntityEntries(entityData.entities, { pages: pagesMap, entries });
  const entityErrors = entityResult.errors;
  entries = entries.concat(entityResult.entries);
  const index = {
    version: version || new Date().toISOString().slice(0, 10), origin,
    generatedFrom: 'scripts/build-search-index.mjs',
    pages: pages.map(({ file, title }) => ({ file, title })),
    notInSitemapCount: notInSitemap.length, entries,
  };
  const json = JSON.stringify(index, null, 0) + '\n';
  const bytes = Buffer.byteLength(json);
  const outPath = path.isAbsolute(output) ? output : path.join(root, output);
  const writer = write || writeFileSync;
  // 確かめに 1 つでも落ちたら書かない (fail closed)。
  const skipped = bytes > maxBytes || entityErrors.length > 0;
  if (!skipped) writer(outPath, json);
  return {
    index, excluded, notInSitemap, outPath, bytes, skipped, external, pages,
    entities: entityResult.records, ...(entityErrors.length ? { entityErrors } : {}),
  };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--sources-md') out.sourcesMd = argv[++i];
    else if (a === '--output') out.output = argv[++i];
    else if (a === '--max-bytes') out.maxBytes = Number(argv[++i]);
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const out = build({ output: args.output || DEFAULT_OUTPUT, maxBytes: args.maxBytes || MAX_INDEX_BYTES });
  if (out.entityErrors) {
    for (const line of out.entityErrors) console.error(line);
    process.exitCode = 1;
  }
  if (out.skipped && !out.entityErrors) {
    console.error(`索引は ${out.bytes} byte で上限 (${args.maxBytes || MAX_INDEX_BYTES} byte) を超えるので書かない。`);
    process.exitCode = 1;
  } else if (!out.skipped) {
    console.log(`索引を書いた: ${out.outPath} (${out.bytes} byte)`);
  }
  if (args.sourcesMd) {
    const md = buildSourcesMarkdown({
      date: out.index.version, bytes: out.bytes, entryCount: out.index.entries.length,
      pages: out.pages, excluded: out.excluded, external: out.external, entities: out.entities,
    });
    const mdPath = path.isAbsolute(args.sourcesMd) ? args.sourcesMd : path.join(ROOT, args.sourcesMd);
    writeFileSync(mdPath, md);
    console.log(`一覧を書いた: ${mdPath}`);
  }
  if (!out.skipped) {
    const byReason = {};
    for (const e of out.excluded) byReason[e.reason] = (byReason[e.reason] || 0) + 1;
    console.log(`頁 ${out.index.pages.length} 件、項目 ${out.index.entries.length} 件。外した ${out.excluded.length} 件:`);
    for (const [r, n] of Object.entries(byReason)) console.log(`  - ${r}: ${n}`);
    if (out.notInSitemap.length) console.log(`sitemap.xml に載っていない公開頁 ${out.notInSitemap.length} 件 (索引には入れた): ${out.notInSitemap.map((p) => p.urlPath).join(' ')}`);
    const extIn = out.external.filter((x) => x.include).length;
    console.log(`外の一次情報: 入れた ${extIn} 件、外した ${out.external.length - extIn} 件。`);
    console.log(`決まった語の項目: ${out.entities.length} 件`);
  }
}
