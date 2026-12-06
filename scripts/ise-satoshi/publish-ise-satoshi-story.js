const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { hostOnGithubRelease } = require('../ig-direct-upload');
const ROOT = path.resolve(__dirname, '..', '..');
const token = (process.env.IG_TOKEN_ISE_SATOSHI || '').trim();
const video = process.argv[2] || path.join(ROOT, 'ise_satoshi_media', 'generated', 'story.mp4');
const igUserId = process.env.IG_USER_ID || '17841401793428016';
if (!token) throw new Error('IG_TOKEN_ISE_SATOSHI secret is missing');
if (!fs.existsSync(video)) throw new Error(`動画がありません: ${video}`);
function curl(args) { return execFileSync('curl', args, { encoding:'utf8', stdio:['ignore','pipe','pipe'] }); }
function direct(url) { try { return curl(['-s','-I','-L','-o','/dev/null','-w','%{http_code} %{content_type}',url]).trim().startsWith('200 video/'); } catch { return false; } }
function upload() {
  const candidates=[['litterbox',['-s','-F','reqtype=fileupload','-F','time=24h','-F',`fileToUpload=@${video}`,'https://litterbox.catbox.moe/resources/internals/api.php']],['uguu',['-s','-F',`files[]=@${video}`,'https://uguu.se/upload?output=text']]];
  for (const [name,args] of candidates) { try { const u=curl(args).trim(); if (u.startsWith('https://')&&direct(u)) { console.log(`upload: ${name}`); return u; } } catch {} }
  throw new Error('公開URLの作成に失敗しました');
}
let cleanupLater=()=>{};
async function main() {
  const base=`https://graph.instagram.com/v23.0/${igUserId}`;
  // Instagramログイン方式のストーリーは直接アップロード不可。一時置き場は2026-12-04から使えないので、
  // GitHubのリリースに一時的に置いたURLを渡す(失敗したら従来の一時置き場)
  let hosted;
  try { hosted=hostOnGithubRelease(video); } catch (e) { console.log('GitHub release error, 一時置き場で再試行:', e.message.slice(0,200)); hosted={ url:upload(), cleanup(){} }; }
  const create=JSON.parse(curl(['-s','-X','POST',`${base}/media`,'-d','media_type=STORIES','-d',`video_url=${encodeURIComponent(hosted.url)}`,'-d',`access_token=${token}`]));
  cleanupLater=hosted.cleanup;
  if(!create.id) throw new Error(`コンテナ作成失敗: ${JSON.stringify(create)}`);
  let status='IN_PROGRESS';
  for(let i=0;i<20&&status!=='FINISHED';i++){await new Promise(r=>setTimeout(r,6000));const s=JSON.parse(curl(['-s',`https://graph.instagram.com/v23.0/${create.id}?fields=status_code&access_token=${token}`]));status=s.status_code;if(status==='ERROR')throw new Error(`動画処理失敗: ${JSON.stringify(s)}`);}
  if(status!=='FINISHED')throw new Error(`動画処理タイムアウト: ${status}`);
  const result=JSON.parse(curl(['-s','-X','POST',`${base}/media_publish`,'-d',`creation_id=${create.id}`,'-d',`access_token=${token}`]));
  if(!result.id)throw new Error(`公開失敗: ${JSON.stringify(result)}`);
  console.log(`Instagramストーリーズ公開完了: ${result.id}`);
}
// 投稿の成否にかかわらず、GitHubリリースに置いた一時ファイルは消す
main().then(()=>cleanupLater()).catch(e=>{cleanupLater();console.error(e.message);process.exit(1);});

