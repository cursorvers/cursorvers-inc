// サイト内検索の窓 (assets/search/site-search.js) を本物の索引で確かめる試験。依存なし (node --test)。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 窓の js を context の window は context 自身、document は無しで動かす。
function loadSiteSearch() {
  const code = readFileSync(path.join(ROOT, 'assets/search/site-search.js'), 'utf8');
  const sandbox = {};
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.window.CursorversSiteSearch;
}

const search = loadSiteSearch();
const index = JSON.parse(readFileSync(path.join(ROOT, 'assets/search/search-index.json'), 'utf8'));
const ctx = { entries: search.prepareEntries(index.entries) };
const entities = JSON.parse(readFileSync(path.join(ROOT, 'scripts/search-entities.json'), 'utf8')).entities;

function top3(c) { return c.results.slice(0, 3).map((r) => r.url); }
function matchesAny(url, prefixes) { return prefixes.some((p) => url.startsWith(p)); }

test('取りこぼし: 問いの末尾が付いても in_scope で結果がある', () => {
  const cases = [
    { q: '今の電子カルテを替えないといけませんか', prefixes: ['/medical-ai.html'] },
    { q: '学会で話す予定はありますか', prefixes: ['/news/'] },
    { q: '申し込んだ後のキャンセルはできますか', prefixes: ['/tokushoho.html', '/terms.html'] },
  ];
  for (const { q, prefixes } of cases) {
    const c = search.classifyQuery(q, ctx);
    assert.equal(c.kind, 'in_scope', q);
    assert.ok(c.results.length >= 1, `${q}: 結果が 1 件以上`);
    assert.ok(top3(c).some((u) => matchesAny(u, prefixes)), `${q}: ${top3(c).join(' ')}`);
  }
});

test('切り分けの 7 問は in_scope で 1 件以上', () => {
  for (const q of ['学会', '学会で登壇', '学会で話す予定はありますか', 'キャンセル', 'キャンセルできますか', '電子カルテ', '電子カルテを替える必要']) {
    const c = search.classifyQuery(q, ctx);
    assert.equal(c.kind, 'in_scope', q);
    assert.ok(c.results.length >= 1, `${q}: 結果が 1 件以上`);
  }
});

test('範囲の外 (unrelated)', () => {
  for (const q of ['AIで年賀状の絵を描きたい', '頭痛が続くときに飲む薬は', 'ChatGPTで画像を作る方法']) {
    assert.equal(search.classifyQuery(q, ctx).kind, 'unrelated', q);
  }
});

test('根拠なし (not_found・結果 0 件・entity が null)', () => {
  for (const q of ['取引銀行はどこですか', '社員は何人いますか', '上場の予定はありますか']) {
    const c = search.classifyQuery(q, ctx);
    assert.equal(c.kind, 'not_found', q);
    assert.equal(c.results.length, 0, q);
    assert.equal(c.entity, null, q);
  }
});

test('今までの問いは in_scope で上位 3 件に期待の url がある', () => {
  const cases = [
    { q: 'どんなことをしてくれる会社ですか', prefixes: ['/#paths-heading'] },
    { q: '相談したいのですが、どこに連絡すればいいですか', prefixes: ['/contact.html'] },
    { q: '補助金', prefixes: ['/subsidy.html', '/medical-ai.html#pricing'] },
    { q: '医療AIガバナンス研修', prefixes: ['/#paths', '/gov-lead.html'] },
    { q: '社会福祉法人のAI導入', prefixes: ['/welfare-ai.html'] },
    { q: '代表者について知りたい', prefixes: ['/message.html'] },
  ];
  for (const { q, prefixes } of cases) {
    const c = search.classifyQuery(q, ctx);
    assert.equal(c.kind, 'in_scope', q);
    assert.ok(top3(c).some((u) => matchesAny(u, prefixes)), `${q}: ${top3(c).join(' ')}`);
  }
});

test('決まった語: search-entities.json の全項目の names と words で entity が当たる', () => {
  assert.ok(entities.length > 0);
  for (const ent of entities) {
    for (const n of ent.names || []) {
      const c = search.classifyQuery(n, ctx);
      assert.ok(c.entity, `${ent.id}: names の語 ${n}`);
      assert.equal(c.entity.id, `entity-${ent.id}`, `${ent.id}: names の語 ${n}`);
    }
    for (const w of ent.words || []) {
      const c = search.classifyQuery(w, ctx);
      assert.ok(c.entity, `${ent.id}: words の語 ${w}`);
      assert.equal(c.entity.id, `entity-${ent.id}`, `${ent.id}: words の語 ${w}`);
    }
  }
});

test('決まった語: 人の項目はいろいろな書き方で当たる', () => {
  for (const q of ['大田原正幸とは', 'おおたわら', 'オオタワラ', 'Otawara', 'masayuki otawara', '大田原の経歴']) {
    const c = search.classifyQuery(q, ctx);
    assert.ok(c.entity, q);
    assert.equal(c.entity.id, 'entity-otawara-masayuki', q);
  }
});

test('取り違えない', () => {
  const aws = search.classifyQuery('AWS Activate Founders', ctx);
  assert.ok(aws.entity);
  assert.equal(aws.entity.id, 'entity-aws-activate');
  assert.equal(search.classifyQuery('Cursorversの補助金', ctx).entity, null);
  const rep = search.classifyQuery('代表', ctx).entity;
  assert.ok(rep === null || rep.kind !== '人');
  assert.equal(search.classifyQuery('研修', ctx).entity, null);
});

test('名前の入力: 敬称だけを外して決まった語に当たれば止めない', () => {
  assert.equal(search.blocksPersonalInfo('大田原さん', ctx), false);
  assert.equal(search.blocksPersonalInfo('大田原正幸先生', ctx), false);
  assert.equal(search.blocksPersonalInfo('山田さん', ctx), true);
  assert.equal(search.blocksPersonalInfo('test@example.com', ctx), true);
});

test('例: config.examples は 8〜12 個、kind が 6 種類以上、q が重ならず、すべて in_scope', () => {
  const examples = search.config.examples;
  assert.ok(examples.length >= 8 && examples.length <= 12, `例は ${examples.length} 個`);
  const kinds = new Set(examples.map((e) => e.kind));
  assert.ok(kinds.size >= 6, `kind は ${kinds.size} 種類`);
  assert.equal(new Set(examples.map((e) => e.q)).size, examples.length, 'q は重ならない');
  for (const { q } of examples) {
    const c = search.classifyQuery(q, ctx);
    assert.equal(c.kind, 'in_scope', q);
    assert.ok(c.results.length + (c.entity ? 1 : 0) >= 1, `${q}: 結果か entity がある`);
  }
});
