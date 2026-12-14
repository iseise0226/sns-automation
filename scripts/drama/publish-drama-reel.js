// ドラマのリールを graph.instagram.com（Instagramログイン方式）で投稿する。
// 動画・カバー・キャプションは手元から GitHub リリース（TAG）に置いてから呼ぶ。投稿後にリリースを消す。
const { execFileSync } = require('child_process');
const ACC = {
  doki2_drama: { id: '17841474757587980', env: 'IG_TOKEN_DOKI2_DRAMA' },
  otona_kyun_drama: { id: '17841434365740941', env: 'IG_TOKEN_OTONA_KYUN_DRAMA' },
};
const a = ACC[process.env.ACCOUNT];
if (!a) throw new Error(`unknown account: ${process.env.ACCOUNT}`);
const token = (process.env[a.env] || '').trim();
if (!token) throw new Error(`${a.env} secret is missing`);
const API = 'https://graph.instagram.com/v23.0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(path, method = 'GET', params = {}) {
  const body = new URLSearchParams({ ...params, access_token: token });
  const r = method === 'GET' ? await fetch(`${API}/${path}?${body}`) : await fetch(`${API}/${path}`, { method, body });
  const j = await r.json();
  if (j.error) throw new Error(`${path}: ${JSON.stringify(j.error)}`);
  return j;
}
const gh = (args) => execFileSync('gh', args, { encoding: 'utf8' });
async function main() {
  const me = await api('me', 'GET', { fields: 'user_id,username' });
  console.log(`token OK: @${me.username} (${me.user_id})`);
  if (me.username !== process.env.ACCOUNT) throw new Error(`token belongs to @${me.username}, not @${process.env.ACCOUNT}`);
  if (process.env.MODE !== 'post') return;
  const tag = process.env.TAG, repo = process.env.REPO;
  if (!tag) throw new Error('TAG is required for post');
  const base = `https://github.com/${repo}/releases/download/${tag}`;
  const caption = gh(['release', 'view', tag, '-R', repo, '--json', 'body', '-q', '.body']).trim();
  const c = await api(`${a.id}/media`, 'POST', {
    media_type: 'REELS', video_url: `${base}/video.mp4`, cover_url: `${base}/cover.jpg`, caption, share_to_feed: 'true',
  });
  let st = '';
  for (let i = 0; i < 60 && st !== 'FINISHED'; i++) {
    await sleep(10000);
    const s = await api(c.id, 'GET', { fields: 'status_code,status' });
    st = s.status_code; console.log(`processing: ${st}`);
    if (st === 'ERROR') throw new Error(`video processing failed: ${JSON.stringify(s)}`);
  }
  if (st !== 'FINISHED') throw new Error('video processing timeout');
  const p = await api(`${a.id}/media_publish`, 'POST', { creation_id: c.id });
  const m = await api(p.id, 'GET', { fields: 'permalink' });
  console.log(`PUBLISHED ${p.id} ${m.permalink}`);
  try { gh(['release', 'delete', tag, '-R', repo, '--yes', '--cleanup-tag']); console.log(`release ${tag} deleted`); } catch (e) { console.log(`release delete failed: ${e.message}`); }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
