// functions/api/ask.ts の中継の試験 (外へ通信しない。fetch を差し替える)
// 実行: node --experimental-strip-types --test scripts/ask-api.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

const mod = await import('../functions/api/ask.ts');
const { onRequestGet, onRequestPost } = mod;

const ANTHROPIC_HOST = 'https://api.anthropic.com';

const INDEX = {
  version: '2026-12-04',
  entries: [
    { id: 'about', title: '会社情報', summary: 'Cursorvers 株式会社の会社情報の抜粋です。', url: '/index.html' },
    { id: 'medical-ai', title: '医療 AI', summary: '医療機関向け AI 導入の進め方の抜粋です。', url: '/medical-ai.html' },
    { id: 'ext-1', title: '外部の記事', summary: '外部の記事の抜粋です。', url: 'https://example.com/a', external: true },
  ],
};

const WRONG_SHAPE_INDEX = {
  version: '2026-12-04',
  items: [
    { id: 'about', title: '会社情報', summary: 'Cursorvers 株式会社の会社情報の抜粋です。', url: '/index.html' },
    { id: 'medical-ai', title: '医療 AI', summary: '医療機関向け AI 導入の進め方の抜粋です。', url: '/medical-ai.html' },
  ],
};

function anthropicResponse(parsed) {
  const text = typeof parsed === 'string' ? parsed : JSON.stringify(parsed);
  return JSON.stringify({
    content: [{ type: 'text', text }],
  });
}

function makeEnv(overrides = {}) {
  const calls = { fetch: [], kv: [] };
  const kvStore = new Map();
  const kv = {
    async get(key) { return kvStore.has(key) ? kvStore.get(key) : null; },
    async put(key, value) { kvStore.set(key, value); calls.kv.push(key); },
  };
  const env = {
    ASSETS: {
      fetch(url) {
        calls.fetch.push({ assets: true, url: String(url) });
        return new Response(JSON.stringify(INDEX), { status: 200 });
      },
    },
    AI_USAGE: kv,
    ANTHROPIC_API_KEY: 'dummy-key',
    IP_HASH_SALT: 'dummy-salt',
    AI_LAYER: 'claude',
    ...overrides,
  };
  if (overrides.AI_USAGE === null) delete env.AI_USAGE;
  if (overrides.ANTHROPIC_API_KEY === null) delete env.ANTHROPIC_API_KEY;
  if (overrides.IP_HASH_SALT === null) delete env.IP_HASH_SALT;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.fetch.push({ url: u, init });
    if (u.startsWith(ANTHROPIC_HOST)) {
      const body = JSON.parse(init.body);
      const sys = body.system;
      // 試験の都合上、応答は init 経由で渡せないので global 変数で指定する
      const parsed = globalThis.__anthropicReply || {
        status: 'answered',
        answer: '医療機関向け AI 導入の進め方についての答えです。',
        used_source_ids: ['medical-ai'],
      };
      return new Response(anthropicResponse(parsed), { status: 200 });
    }
    throw new Error('unexpected fetch: ' + u);
  };
  return { env, calls, kvStore, restore: () => { globalThis.fetch = originalFetch; delete globalThis.__anthropicReply; } };
}

function makeRequest(host = 'cursorvers.com', payload = { question: '医療 AI の導入の進め方は?', ids: ['medical-ai', 'about'] }, opts = {}) {
  return new Request(`https://${host}/api/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.1' },
    body: opts.body !== undefined ? opts.body : JSON.stringify(payload),
  });
}

async function post(h, request) {
  const res = await onRequestPost({ env: h.env, request });
  return { status: res.status, json: res.status === 200 ? await res.json() : null };
}

async function get(h, host = 'cursorvers.com') {
  const res = await onRequestGet({ env: h.env, request: new Request(`https://${host}/api/ask`) });
  return { status: res.status, json: res.status === 200 ? await res.json() : null };
}

test('鍵も切り替えも無い env: GET も POST も 404、fetch 0 回、body を読まない', async () => {
  const h = makeEnv({ AI_LAYER: undefined, ANTHROPIC_API_KEY: null, IP_HASH_SALT: null, AI_USAGE: null });
  try {
    const g = await get(h);
    assert.equal(g.status, 404);
    // body を読むと throw する Request の偽物
    const req = makeRequest();
    Object.defineProperty(req, 'text', { value: async () => { throw new Error('body must not be read'); } });
    const p = await post(h, req);
    assert.equal(p.status, 404);
    const external = h.calls.fetch.filter((c) => !c.assets);
    assert.equal(external.length, 0);
  } finally { h.restore(); }
});

test('AI_LAYER=off / 知らない値 / 鍵が無い / AI_USAGE が無い / AI_KILL=1: すべて 404、fetch 0 回', async () => {
  const cases = [
    { AI_LAYER: 'off' },
    { AI_LAYER: 'yes' },
    { ANTHROPIC_API_KEY: null },
    { AI_USAGE: null },
    { AI_KILL: '1' },
  ];
  for (const overrides of cases) {
    const h = makeEnv(overrides);
    try {
      const g = await get(h);
      assert.equal(g.status, 404, JSON.stringify(overrides));
      const p = await post(h, makeRequest());
      assert.equal(p.status, 404, JSON.stringify(overrides));
      assert.equal(h.calls.fetch.length, 0, JSON.stringify(overrides));
    } finally { h.restore(); }
  }
});

test('mock で host が example.com: 404', async () => {
  const h = makeEnv({ AI_LAYER: 'mock', ANTHROPIC_API_KEY: null, IP_HASH_SALT: null, AI_USAGE: null });
  try {
    const g = await get(h, 'example.com');
    assert.equal(g.status, 404);
    const p = await post(h, makeRequest('example.com'));
    assert.equal(p.status, 404);
    assert.equal(h.calls.fetch.length, 0);
  } finally { h.restore(); }
});

test('mock で host が 127.0.0.1: GET は 200 {enabled:true}、POST は answered で渡した自社の項目だけ', async () => {
  const h = makeEnv({ AI_LAYER: 'mock', ANTHROPIC_API_KEY: null, IP_HASH_SALT: null, AI_USAGE: null });
  try {
    const g = await get(h, '127.0.0.1');
    assert.equal(g.status, 200);
    assert.deepEqual(g.json, { enabled: true });
    const p = await post(h, makeRequest('127.0.0.1'));
    assert.equal(p.status, 200);
    assert.equal(p.json.layer, 'mock');
    assert.equal(p.json.status, 'answered');
    assert.deepEqual(p.json.sources.map((s) => s.id), ['medical-ai', 'about']);
    assert.ok(p.json.sources.every((s) => s.url.startsWith('/')));
    const anthropicCalls = h.calls.fetch.filter((c) => !c.assets && c.url.startsWith(ANTHROPIC_HOST));
    assert.equal(anthropicCalls.length, 0);
  } finally { h.restore(); }
});

test('有効 (claude): 普通の問いは answered、sources は渡した id の項目だけ、URL は / 始まり', async () => {
  const h = makeEnv();
  try {
    const p = await post(h, makeRequest());
    assert.equal(p.status, 200);
    assert.equal(p.json.status, 'answered');
    assert.equal(p.json.layer, 'claude');
    assert.equal(typeof p.json.answer, 'string');
    assert.deepEqual(p.json.sources.map((s) => s.id), ['medical-ai']);
    assert.ok(p.json.sources.every((s) => s.url.startsWith('/')));
    const init = h.calls.fetch.find((c) => !c.assets).init;
    const sent = JSON.parse(init.body);
    assert.match(sent.system, /out_of_scope/);
    assert.match(sent.messages[0].content, /<source id="medical-ai">/);
    assert.equal(sent.max_tokens, 800);
    assert.equal(init.headers['anthropic-version'], '2023-06-01');
  } finally { h.restore(); }
});

test('項目を items に持つ (誤った形の) 索引 → 普通の問いでも refused / out_of_scope、Anthropic を呼ばない', async () => {
  const h = makeEnv();
  try {
    const original = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith(ANTHROPIC_HOST)) return original(url, init);
      throw new Error('unexpected fetch: ' + url);
    };
    // 索引 (assets) の fetch を誤った形の索引に差し替える
    h.env.ASSETS = {
      fetch(url) {
        return new Response(JSON.stringify(WRONG_SHAPE_INDEX), { status: 200 });
      },
    };
    const p = await post(h, makeRequest());
    assert.equal(p.status, 200);
    assert.equal(p.json.status, 'refused');
    assert.equal(p.json.refused, true);
    assert.equal(p.json.reason, 'out_of_scope');
    assert.equal(p.json.answer, null);
    const anthropicCalls = h.calls.fetch.filter((c) => !c.assets && c.url.startsWith(ANTHROPIC_HOST));
    assert.equal(anthropicCalls.length, 0);
  } finally { h.restore(); }
});

test('AI が used_source_ids を空で返す → refused / out_of_scope、answer は null', async () => {
  const h = makeEnv();
  try {
    globalThis.__anthropicReply = { status: 'answered', answer: '何かの答え。', used_source_ids: [] };
    const p = await post(h, makeRequest());
    assert.equal(p.status, 200);
    assert.equal(p.json.status, 'refused');
    assert.equal(p.json.refused, true);
    assert.equal(p.json.reason, 'out_of_scope');
    assert.equal(p.json.answer, null);
  } finally { h.restore(); }
});

test('医療の相談・個人情報 → refused、索引を読む前に断り、Anthropic を呼ばない', async () => {
  const h = makeEnv();
  try {
    // 索引 (assets) を読もうとしたら throw する偽物。索引を読む前に断つことを確かめる。
    h.env.ASSETS = {
      fetch() { throw new Error('index must not be read'); },
    };
    const med = await post(h, makeRequest('cursorvers.com', { question: '頭痛の症状があります。診断してください', ids: ['medical-ai'] }));
    assert.equal(med.status, 200);
    assert.equal(med.json.refused, true);
    assert.equal(med.json.reason, 'medical');
    const pii = await post(h, makeRequest('cursorvers.com', { question: '山田様のメールは yamada@example.com です', ids: ['about'] }));
    assert.equal(pii.status, 200);
    assert.equal(pii.json.reason, 'personal_info');
    const anthropicCalls = h.calls.fetch.filter((c) => !c.assets && c.url.startsWith(ANTHROPIC_HOST));
    assert.equal(anthropicCalls.length, 0);
  } finally { h.restore(); }
});

test('外の項目の id だけ → refused / out_of_scope、Anthropic を呼ばない', async () => {
  const h = makeEnv();
  try {
    const p = await post(h, makeRequest('cursorvers.com', { question: '外部の記事について', ids: ['ext-1'] }));
    assert.equal(p.status, 200);
    assert.equal(p.json.status, 'refused');
    assert.equal(p.json.reason, 'out_of_scope');
    const anthropicCalls = h.calls.fetch.filter((c) => !c.assets && c.url.startsWith(ANTHROPIC_HOST));
    assert.equal(anthropicCalls.length, 0);
  } finally { h.restore(); }
});

test('日の上限に達している → fallback / limit、Anthropic を呼ばない', async () => {
  const h = makeEnv();
  try {
    const now = new Date();
    const dayKey = `day:${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
    h.kvStore.set(dayKey, '50'); // AI_DAILY_CAP の既定
    const p = await post(h, makeRequest());
    assert.equal(p.status, 200);
    assert.equal(p.json.status, 'fallback');
    assert.equal(p.json.reason, 'limit');
    const anthropicCalls = h.calls.fetch.filter((c) => !c.assets && c.url.startsWith(ANTHROPIC_HOST));
    assert.equal(anthropicCalls.length, 0);
  } finally { h.restore(); }
});

test('201 字の問い → 400', async () => {
  const h = makeEnv();
  try {
    const p = await post(h, makeRequest('cursorvers.com', { question: 'あ'.repeat(201), ids: ['about'] }));
    assert.equal(p.status, 400);
  } finally { h.restore(); }
});

test('Anthropic が 500 → 200 で fallback / error', async () => {
  const h = makeEnv();
  try {
    const original = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url).startsWith(ANTHROPIC_HOST)) return new Response('err', { status: 500 });
      return original(url);
    };
    const p = await post(h, makeRequest());
    assert.equal(p.status, 200);
    assert.equal(p.json.status, 'fallback');
    assert.equal(p.json.reason, 'error');
  } finally { h.restore(); }
});

test('問いの文が KV にも console にも出ない', async () => {
  const h = makeEnv();
  const logs = [];
  const originals = { log: console.log, warn: console.warn, error: console.error };
  console.log = (...a) => logs.push(a.join(' '));
  console.warn = (...a) => logs.push(a.join(' '));
  console.error = (...a) => logs.push(a.join(' '));
  const question = '医療AI導入の進め方を教えてください';
  try {
    await post(h, makeRequest('cursorvers.com', { question, ids: ['medical-ai'] }));
    const kvText = [...h.kvStore.entries()].map(([k, v]) => `${k}=${v}`).join('\n');
    assert.ok(!kvText.includes(question), 'question must not appear in KV');
    assert.ok(!logs.join('\n').includes(question), 'question must not appear in console');
  } finally {
    Object.assign(console, originals);
    h.restore();
  }
});
