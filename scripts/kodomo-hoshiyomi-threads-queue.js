// kodomo_hoshiyomi の手書き投稿を、決めた日時に1本ずつそのまま Threads に出す。
// 文章は data/kodomo_hoshiyomi_threads_queue.json の text を一字一句そのまま使う（AIは通さない）。
// 投稿済みかどうかは Threads 上の最近の投稿と本文を照らし合わせて判断するので、二重投稿しない。
const https = require('https');
const queue = require('../data/kodomo_hoshiyomi_threads_queue.json');

const USERNAME = 'kodomo_hoshiyomi';

function request(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = https.request({ hostname: target.hostname, path: target.pathname + target.search, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let json = {};
        try { json = JSON.parse(raw || '{}'); } catch (_) { json = { raw }; }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const norm = (s) => String(s || '').replace(/\r\n/g, '\n').trim();

async function profile(token) {
  const query = new URLSearchParams({ fields: 'id,username', access_token: token });
  const res = await request(`https://graph.threads.net/v1.0/me?${query}`);
  if (res.status !== 200 || !res.json.id) {
    throw new Error(`Threads connection failed (${res.status}): ${res.json.error?.message || JSON.stringify(res.json)}`);
  }
  if (res.json.username !== USERNAME) {
    throw new Error(`Token belongs to @${res.json.username}, not @${USERNAME}`);
  }
  return res.json;
}

async function recentTexts(token, userId) {
  const query = new URLSearchParams({ fields: 'id,text,timestamp', limit: '50', access_token: token });
  const res = await request(`https://graph.threads.net/v1.0/${userId}/threads?${query}`);
  if (res.status !== 200) throw new Error(`Threads history failed (${res.status}): ${res.json.error?.message || ''}`);
  const items = res.json.data || [];
  const queued = new Set(queue.map((item) => norm(item.text)));
  return {
    posted: new Set(items.map((item) => norm(item.text))),
    lastAt: Math.max(0, ...items.filter((item) => queued.has(norm(item.text))).map((item) => new Date(item.timestamp).getTime() || 0)),
  };
}

async function publish(token, userId, text) {
  const createBody = new URLSearchParams({ media_type: 'TEXT', text, access_token: token }).toString();
  const created = await request(`https://graph.threads.net/v1.0/${userId}/threads`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: createBody,
  });
  if (!created.json.id) throw new Error(`Threads container failed (${created.status}): ${created.json.error?.message || ''}`);
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const publishBody = new URLSearchParams({ creation_id: created.json.id, access_token: token }).toString();
  const published = await request(`https://graph.threads.net/v1.0/${userId}/threads_publish`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: publishBody,
  });
  if (!published.json.id) throw new Error(`Threads publish failed (${published.status}): ${published.json.error?.message || ''}`);
  return published.json.id;
}

const label = (item) => `${item.day}日目・${item.slot}`;

async function main() {
  const mode = process.env.QUEUE_MODE || 'publish';
  if (mode === 'dryrun') {
    for (const item of queue) console.log(`--- ${label(item)} (${item.at}) ---\n${item.text}\n`);
    return;
  }
  const token = (process.env.THREADS_TOKEN_KODOMO_HOSHIYOMI || '').trim();
  if (!token && process.env.QUEUE_SCHEDULED === '1') {
    console.log('Threads token is not set yet. Nothing posted.');
    return;
  }
  if (!token) throw new Error('THREADS_TOKEN_KODOMO_HOSHIYOMI is required');
  const account = await profile(token);
  if (mode === 'verify') {
    console.log(`Connection verified for @${account.username}.`);
    return;
  }
  if (mode !== 'publish') throw new Error('QUEUE_MODE must be dryrun, verify, or publish');

  const { posted, lastAt } = await recentTexts(token, account.id);
  const done = queue.filter((item) => posted.has(norm(item.text)));
  // 順番を守り、時刻を過ぎた未投稿のうち一番早い1本だけ出す（取りこぼしは次の回で1本ずつ追いつく）
  const next = queue.find((item) => !posted.has(norm(item.text)));
  if (!next) {
    console.log(`All ${queue.length} posts are already published.`);
    return;
  }
  if (new Date(next.at).getTime() > Date.now()) {
    console.log(`Done ${done.length}/${queue.length}. Next: ${label(next)} at ${next.at}`);
    return;
  }
  // 夜中（22:45〜7:00）は出さない。定時実行が遅れて明け方に動くことがあるため
  const jst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const minutes = jst.getUTCHours() * 60 + jst.getUTCMinutes();
  if (minutes < 7 * 60 || minutes > 22 * 60 + 45) {
    console.log(`Done ${done.length}/${queue.length}. Night time, not posting.`);
    return;
  }
  // 遅れた分がたまっても続けて出さないよう、前の投稿から3時間は空ける
  if (Date.now() - lastAt < 3 * 60 * 60 * 1000) {
    console.log(`Done ${done.length}/${queue.length}. Last post was less than 3 hours ago.`);
    return;
  }
  if (process.env.QUEUE_SCHEDULED === '1') {
    // 15分おきの確認時刻にそろわないよう、出す直前に0〜13分ランダムに待つ
    const waitMs = Math.floor(Math.random() * 13 * 60 * 1000);
    console.log(`Waiting ${Math.round(waitMs / 60000)} min before posting ${label(next)}`);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  const id = await publish(token, account.id, next.text);
  console.log(`Published ${label(next)} (${done.length + 1}/${queue.length}): ${id}`);
}

main().catch((error) => { console.error(error.message); process.exit(1); });
