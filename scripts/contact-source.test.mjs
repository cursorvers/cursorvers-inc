// functions/api/contact.ts の任意 1 問「何で当社を知りましたか」の扱いを確かめる (メールも DB も外に送らない)
// 実行: node --experimental-strip-types --test scripts/contact-source.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

const mod = await import('../functions/api/contact.ts');
const { onRequestPost } = mod;

const TURNSTILE_HOST = 'https://challenges.cloudflare.com';
const RESEND_HOST = 'https://api.resend.com';

// 送信先・鍵はダミー。fetch を差し替えて Turnstile は成功、Resend は受付を返す
function makeEnv() {
  const calls = { db: [], mail: [] };
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return { run: async () => { calls.db.push({ sql, args }); } };
          },
        };
      },
    },
    TURNSTILE_SECRET_KEY: 'dummy-turnstile-secret',
    RESEND_API_KEY: 'dummy-resend-key',
    NOTIFY_TO: 'notify@example.test',
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(TURNSTILE_HOST)) {
      return new Response(JSON.stringify({ success: true, hostname: 'cursorvers.com', action: 'contact_submit' }), { status: 200 });
    }
    if (u.startsWith(RESEND_HOST)) {
      calls.mail.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: 'test' }), { status: 200 });
    }
    throw new Error('unexpected fetch: ' + u);
  };
  return { env, calls, restore: () => { globalThis.fetch = originalFetch; } };
}

function basePayload(overrides) {
  return {
    type: 'hospital',
    org: 'テスト病院',
    name: '山田 太郎',
    email: 'yamada@example.test',
    phone: '',
    message: '問い合わせ本文',
    turnstileToken: 'dummy-token',
    website: '',
    ...overrides,
  };
}

async function post(payload) {
  const h = makeEnv();
  try {
    const res = await onRequestPost({
      request: new Request('https://cursorvers.com/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.1' },
        body: JSON.stringify(payload),
      }),
      env: h.env,
    });
    return { status: res.status, json: await res.json(), calls: h.calls };
  } finally {
    h.restore();
  }
}

test('欄が空 (source を送らない) でも受け付け、通知には「未回答」と載る', async () => {
  const r = await post(basePayload());
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.calls.mail.length, 1);
  assert.match(r.calls.mail[0].text, /^何で当社を知りましたか: 未回答$/m);
});

test('選んだ値が通知の本文に出る (「その他」の自由記入も 1 行に載る)', async () => {
  const r = await post(basePayload({ source: 'referral' }));
  assert.equal(r.status, 200);
  assert.match(r.calls.mail[0].text, /^何で当社を知りましたか: ご紹介$/m);

  const r2 = await post(basePayload({ source: 'other', sourceOther: ' 知人の\nブログで知った ' }));
  assert.equal(r2.status, 200);
  assert.match(r2.calls.mail[0].text, /^何で当社を知りましたか: その他 \(知人の ブログで知った\)$/m);
  const lines = r2.calls.mail[0].text.split('\n');
  assert.ok(lines.some((l) => l.startsWith('何で当社を知りましたか: その他')), 'free text must stay on one line');
});

test('自由記入は 100 文字に切り詰められる', async () => {
  const r = await post(basePayload({ source: 'other', sourceOther: 'あ'.repeat(500) }));
  assert.equal(r.status, 200);
  const line = r.calls.mail[0].text.split('\n').find((l) => l.startsWith('何で当社を知りましたか: その他'));
  assert.equal(line, `何で当社を知りましたか: その他 (${'あ'.repeat(100)})`);
});

test('リスト外の値は「未回答」になり、自由記入も捨てる', async () => {
  for (const bad of ['twitter', 'X', '', ' referral', 1, null, { k: 'x' }]) {
    const r = await post(basePayload({ source: bad, sourceOther: '自由記入' }));
    assert.equal(r.status, 200, `source=${JSON.stringify(bad)}`);
    assert.equal(r.calls.mail.length, 1);
    assert.match(r.calls.mail[0].text, /^何で当社を知りましたか: 未回答$/m);
  }
});

test('「その他」以外では自由記入を載せない', async () => {
  const r = await post(basePayload({ source: 'x', sourceOther: '自由記入' }));
  assert.match(r.calls.mail[0].text, /^何で当社を知りましたか: X$/m);
});

test('既存の検証・迷惑対策は変わらない (Honeypot・Turnstile・必須項目)', async () => {
  const honeypot = await post(basePayload({ website: 'http://spam.example' }));
  assert.equal(honeypot.status, 200);
  assert.equal(honeypot.calls.mail.length, 0);
  assert.equal(honeypot.calls.db.length, 0);

  const noToken = await post(basePayload({ turnstileToken: '' }));
  assert.equal(noToken.status, 400);

  const noOrg = await post(basePayload({ org: '' }));
  assert.equal(noOrg.status, 400);
});
