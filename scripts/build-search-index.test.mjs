// 索引を作る script (scripts/build-search-index.mjs) の試験。依存なし (node --test)。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  selectPublicPages, parsePage, toEntries, summarize, disambiguateTitles,
  normalizeExternalUrl, matchRule, collectExternalLinks, selectExternalLinks, buildSourcesMarkdown, build,
  EXCLUDED_DIRS, MAX_INDEX_BYTES, SOURCE_TYPES, RULES_FILE,
  readEntities, pageEvidenceText, buildEntityEntries,
  ENTITIES_FILE, ENTITY_KINDS, MAX_ENTITY_SUMMARY, MAX_ENTITY_LINKS,
} from './build-search-index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_FILE = path.join(ROOT, 'assets/search/search-index.json');
const SCRIPT = path.join(ROOT, 'scripts/build-search-index.mjs');

/** 決まった語の項目の小さな見本。pages は parsePage を小さな HTML 2 つに当てた Map、entries は手で 3 つ。 */
function samplePagesMap() {
  const htmlA = `<html><head><title>代表の字 | Cursorvers</title><meta name="description" content="代表の説明。"></head><body><main><h1>代表の字</h1><p>大田原正幸は Founder である。</p></main></body></html>`;
  const htmlB = `<html><head><title>受賞 | Cursorvers</title></head><body><main><h1>受賞</h1><p>受賞の知らせ。</p></main></body></html>`;
  const origin = 'https://cursorvers.com';
  return new Map([
    ['message.html', parsePage('message.html', htmlA, { origin })],
    ['news/2026-10-04-jsmsp-3rd-excellence-award.html', parsePage('news/2026-10-04-jsmsp-3rd-excellence-award.html', htmlB, { origin })],
  ]);
}
const sampleEntries = [
  { id: 'message', title: '代表の字', page: 'message.html', url: '/message.html', summary: '代表の説明。', headings: [], body: '大田原正幸は Founder である。' },
  { id: 'news-award', title: '受賞', page: 'news/2026-10-04-jsmsp-3rd-excellence-award.html', url: '/news/2026-10-04-jsmsp-3rd-excellence-award.html', summary: '受賞の知らせ。', headings: ['お知らせ'], date: '2026-10-04' },
  { id: 'ext-0123456789', title: '外の資料', page: 'message.html', url: 'https://ext.example/doc', summary: '資料・ext.example', headings: ['資料'], external: true },
];
function baseEntity() {
  return {
    id: 'otawara-masayuki', kind: '人', title: '大田原正幸',
    names: ['大田原正幸', '大田原'], words: ['Founder'],
    summary: 'Founder の紹介です。',
    evidence: [{ page: 'message.html', text: '大田原正幸は' }],
    links: ['/message.html', 'https://ext.example/doc'],
  };
}

function trackedHtml() {
  return execFileSync('git', ['ls-files', '-z', '--', '*.html'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
}
function sitemapPaths() {
  const xml = readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  return new Set([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname));
}

test('repo の公開 HTML が全部索引に入る (noindex・下書きの dir・部品は外れる)', () => {
  const { included, excluded, notInSitemap } = selectPublicPages(ROOT, { tracked: trackedHtml(), sitemap: { paths: sitemapPaths() } });
  const includedFiles = included.map((p) => p.file);
  // sitemap に載っている頁は全部入る
  for (const file of trackedHtml()) {
    if (file.startsWith('_site2/') || file.startsWith('hero-preview/') || file.startsWith('assets/') || file === '404.html') {
      assert.ok(!includedFiles.includes(file), `下書き・部品は外れる: ${file}`);
    } else if (sitemapPaths().has(`/${file}`) || sitemapPaths().has(file === 'index.html' ? '/' : `/${file}`)) {
      assert.ok(includedFiles.includes(file), `公開頁は入る: ${file}`);
    }
  }
  // news/ の公開頁 (sitemap に載っていない) も入る
  const news = trackedHtml().filter((f) => f.startsWith('news/'));
  assert.ok(news.length >= 13);
  for (const f of news) assert.ok(includedFiles.includes(f), `news は入る: ${f}`);
  assert.equal(notInSitemap.length, news.filter((f) => !sitemapPaths().has(`/${f}`)).length, 'sitemap に無い公開頁は警告として数える');
  // noindex の頁は入らない
  assert.ok(excluded.every((e) => e.reason !== 'noindex' || !includedFiles.includes(e.file)));
});

test('noindex の頁と下書きの dir は外れる (小さな見本で確かめる)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cv-search-index-'));
  const files = {
    'index.html': '<html><head><title>トップ</title><meta name="description" content="説明"></head><body><main><h1>トップ</h1><p>本文です。</p></main></body></html>',
    'draft.html': '<html><head><meta name="robots" content="noindex, follow"><title>下書き</title></head><body><main><h1>下書き</h1></main></body></html>',
    'drafts/x.html': '<html><head><title>x</title></head><body><main><h1>x</h1></main></body></html>',
    'secret.html': '<html><head><meta name="robots" content="noindex"></head><body><main><h1>秘密</h1></main></body></html>',
    'contact.html': '<html><head><title>問い合わせ</title></head><body><main><h1>問い合わせ</h1></main></body></html>',
  };
  for (const [f, html] of Object.entries(files)) {
    const full = path.join(dir, f);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, html, { flag: 'w' });
  }
  const read = (p) => readFileSync(p, 'utf8');
  const { included, excluded } = selectPublicPages(dir, { tracked: Object.keys(files), sitemap: null, read });
  assert.deepEqual(included.map((p) => p.file).sort(), ['contact.html', 'index.html']);
  assert.equal(excluded.find((e) => e.file === 'secret.html').reason, 'noindex');
  assert.equal(excluded.find((e) => e.file === 'draft.html').reason, 'noindex');
  assert.match(excluded.find((e) => e.file === 'drafts/x.html').reason, /drafts/);
});

test('頁ごとに題・説明・見出し・要約・URL を取り出す', () => {
  const html = `<html><head><title>医療機関向け | Cursorvers</title>
<meta name="description" content="医療機関のAI導入の説明。"><link rel="canonical" href="https://cursorvers.com/medical-ai.html"></head>
<body><header><nav>ヘッダー</nav></header>
<main><h1>医療機関向け伴走</h1><p lang="en">English text.</p>
<section id="process"><h2>進め方</h2><p>初回の相談から始めます。次に現状を整理します。</p><h3 id="step1">相談</h3><p>無料で壁打ちをします。</p></section>
<section id="pricing"><h2>料金</h2><p>料金の案内。</p></section>
</main><footer>フッター</footer><script>var x = 1;</script></body></html>`;
  const page = parsePage('medical-ai.html', html, { origin: 'https://cursorvers.com' });
  assert.equal(page.title, '医療機関向け | Cursorvers');
  assert.equal(page.description, '医療機関のAI導入の説明。');
  assert.equal(page.urlPath, '/medical-ai.html');
  assert.deepEqual(page.h1, ['医療機関向け伴走']);
  assert.deepEqual(page.headings.map((h) => [h.text, h.id]), [['進め方', 'process'], ['相談', 'step1'], ['料金', 'pricing']]);
  assert.ok(!page.body.includes('English'), 'lang="en" の対訳は入らない');
  assert.ok(!page.body.includes('フッター') && !page.body.includes('ヘッダー'), 'header/footer は入らない');
  assert.ok(!page.body.includes('var x'));
  const entries = toEntries(page);
  assert.equal(entries.length, 4);
  assert.equal(entries[0].id, 'medical-ai');
  assert.equal(entries[0].url, '/medical-ai.html');
  assert.equal(entries[0].summary, '医療機関のAI導入の説明。');
  assert.ok(!('description' in entries[0]), '項目は description を持たない');
  assert.ok(!('urlPath' in entries[0]), 'urlPath は外れている');
  const process = entries.find((e) => e.id === 'medical-ai-process');
  assert.equal(process.url, '/medical-ai.html#process');
  assert.equal(process.title, '進め方');
  assert.ok(!('body' in process), '節の項目は body を持たない');
  assert.ok(process.summary.includes('初回の相談') && !process.summary.includes('料金の案内'), '節の要約はその節だけ');
  assert.ok(!('description' in process), '節の項目は description を持たない');
  assert.equal(new Set(entries.map((e) => e.id)).size, entries.length);
});

test('お知らせの頁は body と節の項目を作らない', () => {
  const html = `<html><head><title>お知らせ | Cursorvers</title></head><body><main><h1>あるお知らせ</h1>
<section id="a"><h2>節の見出し</h2><p>節の本文です。</p></section><p>本文の続きです。</p></main></body></html>`;
  const page = parsePage('news/2026-12-04-coremed-youtube.html', html, { origin: 'https://cursorvers.com' });
  const entries = toEntries(page);
  assert.equal(entries.length, 1, '節の項目は無い');
  assert.ok(!('body' in entries[0]), 'body は無い');
  assert.ok(!('description' in entries[0]), 'description は無い');
  assert.equal(entries[0].date, '2026-12-04');
  assert.ok(entries[0].summary.length <= 60);
});

test('要約は文の区切りで切り、長さを超えない', () => {
  // 文の区切りで切り、収まる文だけを並べる
  assert.equal(summarize('一つ目の文です。二つ目の文です。三つ目の文です。', 14), '一つ目の文です。');
  assert.equal(summarize('一つ目の文です。二つ目の文です。三つ目の文です。', 20), '一つ目の文です。二つ目の文です。');
  // 区切りが無い長い文は途中で切って「…」を付ける
  const long = summarize('あ'.repeat(50), 10);
  assert.equal(long.length, 10);
  assert.ok(long.endsWith('…'));
  assert.equal(summarize('短い', 100), '短い');
});

test('規則の file の全規則が形を満たす', () => {
  const rules = JSON.parse(readFileSync(path.join(ROOT, RULES_FILE), 'utf8'));
  assert.match(rules.version, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(Array.isArray(rules.externalSources) && rules.externalSources.length > 0);
  for (const r of rules.externalSources) {
    assert.ok(typeof r.prefix === 'string' && r.prefix.startsWith('https://'), `prefix: ${JSON.stringify(r)}`);
    assert.equal(typeof r.include, 'boolean');
    assert.ok(typeof r.reason === 'string' && r.reason.length > 0, `reason: ${r.prefix}`);
    if (r.include) assert.ok(SOURCE_TYPES.includes(r.type), `type: ${r.prefix}`);
  }
});

test('URL の正規化と規則の選択', () => {
  assert.equal(normalizeExternalUrl('https://example.com/a?utm_source=mail&amp;b=1'), 'https://example.com/a?b=1');
  assert.equal(normalizeExternalUrl('http://example.com/'), null, 'https だけ');
  const rules = [
    { prefix: 'https://a.jp/', include: false, reason: 'top' },
    { prefix: 'https://a.jp/deep/', include: true, type: '資料', reason: '深い' },
  ];
  assert.equal(matchRule('https://a.jp/deep/x', rules).include, true, '長い prefix を使う');
  assert.equal(matchRule('https://a.jp/other', rules).include, false);
  assert.equal(matchRule('https://b.jp/', rules), null);
});

test('小さな見本: 外の link は規則で選ばれ、utm_ が外れ、一覧に理由が付く', () => {
  const html = `<html><head><title>頁</title></head><body><main><h1>頁</h1>
<p><a href="https://keep.example/doc?utm_source=x&amp;id=2">入れる資料</a></p>
<p><a href="https://drop.example/">外す頁</a></p>
<p><a href="https://none.example/z">規則に無い頁</a></p>
</main></body></html>`;
  const links = collectExternalLinks([{ file: 'index.html', html }]);
  assert.equal(links.length, 3);
  const kept = links.find((l) => l.url.startsWith('https://keep.example/'));
  assert.equal(kept.url, 'https://keep.example/doc?id=2', 'utm_ の query が外れる');
  const rules = { externalSources: [
    { prefix: 'https://keep.example/', include: true, type: '資料', reason: '自社の資料' },
    { prefix: 'https://drop.example/', include: false, reason: '外す理由' },
  ] };
  const external = selectExternalLinks(links, rules.externalSources);
  const entries = external.filter((x) => x.entry).map((x) => x.entry);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].title, '入れる資料');
  assert.equal(entries[0].external, true);
  assert.equal(entries[0].sourceType, '資料');
  assert.match(entries[0].id, /^ext-[0-9a-f]{10}$/);
  assert.equal(entries[0].summary, '資料・keep.example');
  assert.equal(entries[0].page, 'index.html');
  const dropped = external.filter((x) => !x.include);
  assert.equal(dropped.length, 2);
  assert.equal(dropped.find((x) => x.url.startsWith('https://drop.example/')).reason, '外す理由');
  assert.match(dropped.find((x) => x.url.startsWith('https://none.example/')).reason, /規則に無い/);
  // 一覧には 3 つとも出て、外した 2 つに理由が付く
  const md = buildSourcesMarkdown({
    date: '2026-12-05', bytes: 100, entryCount: 1,
    pages: [{ file: 'index.html', title: '頁', urlPath: '/' }], excluded: [], external,
  });
  for (const u of ['https://keep.example/doc?id=2', 'https://drop.example/', 'https://none.example/z']) {
    assert.ok(md.includes(u), `一覧に出る: ${u}`);
  }
  assert.match(md, /入れない \| 外す理由/);
  assert.match(md, /入れない \| 規則に無い/);
  assert.match(md, /\| 入れた \|/);
});

test('生成済みの索引は公開頁を全部持ち、commit した物と同じ作り', () => {
  assert.ok(existsSync(INDEX_FILE), '索引は commit する');
  const index = JSON.parse(readFileSync(INDEX_FILE, 'utf8'));
  assert.equal(index.generatedFrom, 'scripts/build-search-index.mjs');
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(index.version));
  const pages = index.pages.map((p) => p.file).sort();
  for (const p of index.pages) {
    assert.deepEqual(Object.keys(p).sort(), ['file', 'title'], 'pages は { file, title } だけ');
  }
  const expected = trackedHtml().filter((f) => !EXCLUDED_DIRS.includes(f.split('/')[0]) && f !== '404.html').sort();
  assert.deepEqual(pages, expected);
  assert.equal(typeof index.notInSitemapCount, 'number');
  assert.equal(new Set(index.entries.map((e) => e.id)).size, index.entries.length, 'id は一意');
  for (const e of index.entries) {
    assert.ok(e.id && e.title && typeof e.summary === 'string', `項目の形: ${e.id}`);
    assert.ok(!('urlPath' in e), `urlPath は外れている: ${e.id}`);
    assert.ok(!('description' in e), `description は外れている: ${e.id}`);
    if (e.url.includes('#')) {
      assert.ok(!('body' in e), `節の項目は body を持たない: ${e.id}`);
    }
    if (e.external) {
      assert.ok(e.url.startsWith('https://'), `外の項目の URL: ${e.url}`);
      assert.ok(e.title.length > 0);
    } else {
      assert.ok(e.url.startsWith('/'), `URL は root からの path (自社の頁と決まった語の項目): ${e.url}`);
    }
  }
  assert.ok(index.entries.some((e) => e.page === 'index.html' && e.url === '/'));
  assert.ok(index.entries.some((e) => e.url === '/contact.html'));
});

test('決まった語の項目: 正しい項目が通り、link の題は索引の項目から取る', () => {
  const { entries, records, errors } = buildEntityEntries([baseEntity()], { pages: samplePagesMap(), entries: sampleEntries });
  assert.deepEqual(errors, []);
  assert.equal(entries.length, 1);
  const e = entries[0];
  assert.equal(e.id, 'entity-otawara-masayuki');
  assert.equal(e.entity, true);
  assert.equal(e.kind, '人');
  assert.equal(e.title, '大田原正幸');
  assert.equal(e.url, '/message.html');
  assert.ok(!('page' in e), 'page は無い');
  assert.equal(e.summary, 'Founder の紹介です。');
  assert.deepEqual(e.names, ['大田原正幸', '大田原']);
  assert.deepEqual(e.words, ['Founder']);
  assert.ok(!('headings' in e), 'headings は無い');
  assert.deepEqual(e.links, [
    { title: '代表の字', url: '/message.html' },
    { title: '外の資料', url: 'https://ext.example/doc', external: true },
  ]);
  assert.equal(records.length, 1);
  assert.deepEqual(records[0].sources, ['message.html']);
  assert.deepEqual(records[0].links, ['/message.html', 'https://ext.example/doc']);
});

test('決まった語の項目: evidence と links の確かめに落ちると errors に入る', () => {
  const run = (ent) => buildEntityEntries([ent], { pages: samplePagesMap(), entries: sampleEntries }).errors;
  const noText = baseEntity(); noText.evidence = [{ page: 'message.html', text: '頁に無い字' }];
  assert.match(run(noText).join('\n'), /evidence の字が頁に無い/);
  const noPage = baseEntity(); noPage.evidence = [{ page: 'missing.html', text: '大田原正幸は' }];
  assert.match(run(noPage).join('\n'), /evidence の頁が無い/);
  const noUrl = baseEntity(); noUrl.links = ['/missing.html', '/message.html'];
  assert.match(run(noUrl).join('\n'), /link が索引の項目に無い/);
  const extFirst = baseEntity(); extFirst.links = ['https://ext.example/doc', '/message.html'];
  assert.match(run(extFirst).join('\n'), /先頭の link/);
  const many = baseEntity(); many.links = ['/message.html', 'https://ext.example/doc'].concat(Array.from({ length: 6 }, (_, i) => `/x${i}.html`));
  assert.match(run(many).join('\n'), /links が 8 個/);
});

test('決まった語の項目: id・kind・summary の確かめに落ちると errors に入る', () => {
  const run = (ent) => buildEntityEntries([ent], { pages: samplePagesMap(), entries: sampleEntries }).errors;
  const dupErrors = buildEntityEntries([baseEntity(), baseEntity()], { pages: samplePagesMap(), entries: sampleEntries }).errors;
  assert.match(dupErrors.join('\n'), /id がほかの項目と重なる/);
  const kind = baseEntity(); kind.kind = '未知';
  assert.match(run(kind).join('\n'), /kind が一覧に無い/);
  const summary = baseEntity(); summary.summary = 'あ'.repeat(MAX_ENTITY_SUMMARY + 1);
  assert.match(run(summary).join('\n'), /summary が 120 字を超える/);
});

test('本物: search-entities.json の項目が全部、今の頁と項目で通る', () => {
  const data = readEntities(ROOT);
  assert.ok(Array.isArray(data.entities));
  const out = build({ write: () => {} });
  assert.ok(!out.entityErrors, (out.entityErrors || []).join('\n'));
  assert.equal(out.skipped, false);
});

test('生成済みの索引に決まった語の項目がある', () => {
  const index = JSON.parse(readFileSync(INDEX_FILE, 'utf8'));
  const ents = index.entries.filter((e) => e.entity === true);
  assert.ok(ents.length > 0, 'entity の項目はある');
  const o = index.entries.find((e) => e.id === 'entity-otawara-masayuki');
  assert.ok(o, 'entity-otawara-masayuki はある');
  assert.equal(o.url, '/message.html');
  assert.ok(o.names.includes('大田原'), 'names に「大田原」');
  assert.ok(!o.words.includes('代表'), 'words に「代表」は無い');
  const urls = new Set(index.entries.map((e) => e.url));
  for (const e of ents) {
    for (const l of e.links) assert.ok(urls.has(l.url), `link は索引のほかの項目の url に一致する: ${l.url}`);
  }
});

test('生成済みの索引の byte 数が上限以下', () => {
  const bytes = readFileSync(INDEX_FILE).byteLength;
  assert.ok(bytes <= MAX_INDEX_BYTES, `${bytes} byte <= ${MAX_INDEX_BYTES} byte`);
});

test('お知らせの項目に body が無く、news/ の節の項目が無い', () => {
  const index = JSON.parse(readFileSync(INDEX_FILE, 'utf8'));
  for (const e of index.entries) {
    if ((e.page || '').startsWith('news/')) {
      assert.ok(!('body' in e), `body は無い: ${e.id}`);
      assert.ok(!e.url.includes('#'), `節の項目は無い: ${e.id}`);
    }
  }
  assert.ok(index.entries.some((e) => e.page.startsWith('news/')), 'お知らせの項目はある');
});

test('外の項目は include: true の規則に当たる URL だけ', () => {
  const index = JSON.parse(readFileSync(INDEX_FILE, 'utf8'));
  const rules = JSON.parse(readFileSync(path.join(ROOT, RULES_FILE), 'utf8'));
  const ext = index.entries.filter((e) => e.external);
  assert.ok(ext.length > 0, '外の項目はある');
  for (const e of ext) {
    const rule = matchRule(e.url, rules.externalSources);
    assert.ok(rule && rule.include, `include の規則に当たる: ${e.url}`);
    assert.ok(e.title && e.title.length > 0, `題名が空でない: ${e.id}`);
  }
});

test('大きさの上限を超えたら書かない', () => {
  const written = [];
  const out = build({ maxBytes: 10, write: (p, data) => written.push([p, data]) });
  assert.equal(out.skipped, true);
  assert.equal(written.length, 0, '書かない');
  assert.ok(out.bytes > 10);
  // main として走らせたときは exitCode が 1
  const tmpOut = path.join(mkdtempSync(path.join(tmpdir(), 'cv-index-')), 'index.json');
  const r = spawnSync(process.execPath, [SCRIPT, '--max-bytes', '10', '--output', tmpOut], { encoding: 'utf8' });
  assert.equal(r.status, 1, `exitCode 1: ${r.stderr}`);
  assert.ok(!existsSync(tmpOut), 'file は書かれない');
  assert.match(r.stderr, /\d+ byte/);
});

test('disambiguateTitles は top の節の題に「（トップページ）」を付ける', () => {
  const entries = [
    { id: 'a', title: '料金', page: 'pricing.html', url: '/pricing.html' },
    { id: 'home-pricing', title: '料金', page: 'index.html', url: '/#pricing' },
  ];
  const out = disambiguateTitles(entries);
  assert.equal(out[0].title, '料金');
  assert.equal(out[1].title, '料金（トップページ）');
});
