// 読むだけ: 指定アカウントの最近のリールのインサイトを out/reel_insights.json に書き出す(投稿や変更はしない)
const fs = require('fs');
const account = process.argv[2] || 'satoshi_mindset';
const limit = Number(process.argv[3] || 40);
const igUserId = require('../data/wf4_accounts.json')[account].igUserId;
const token = (process.env[`IG_TOKEN_${account.toUpperCase()}`] || '').trim();
const G = 'https://graph.facebook.com/v23.0';
const get = async (u) => (await fetch(u + (u.includes('?') ? '&' : '?') + 'access_token=' + encodeURIComponent(token))).json();
const METRICS = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'follows', 'profile_visits', 'ig_reels_avg_watch_time', 'ig_reels_video_view_total_time', 'reels_skip_rate'];
(async () => {
  const list = await get(`${G}/${igUserId}/media?fields=id,timestamp,caption,media_product_type,permalink,like_count,comments_count&limit=${limit}`);
  if (!list.data) throw new Error(JSON.stringify(list));
  const rows = [];
  for (const m of list.data) {
    const row = { date: m.timestamp, type: m.media_product_type, title: (m.caption || '').split('\n')[0].slice(0, 40), url: m.permalink };
    for (const k of METRICS) {
      const r = await get(`${G}/${m.id}/insights?metric=${k}`);
      row[k] = r.data?.[0]?.values?.[0]?.value ?? r.data?.[0]?.total_value?.value ?? null;
    }
    rows.push(row);
  }
  const acc = await get(`${G}/${igUserId}/insights?metric=reach&period=day&since=${Math.floor(Date.now() / 1000) - 29 * 86400}&until=${Math.floor(Date.now() / 1000)}`);
  const perms = await get(`${G}/me/permissions`);
  const app = await get(`${G}/app?fields=id,name`);
  const me = await get(`${G}/me?fields=id,name`);
  fs.mkdirSync('out', { recursive: true });
  fs.writeFileSync('out/token_info.json', JSON.stringify({ perms, app, me }, null, 1));
  fs.writeFileSync('out/reel_insights.json', JSON.stringify({ account, rows, accountReach: acc.data?.[0]?.values || acc }, null, 1));
  console.log('rows:', rows.length);
})().catch((e) => { console.error(e.message); process.exit(1); });
