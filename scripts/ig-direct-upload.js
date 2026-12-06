// Instagramへ動画を「直接アップロード」してコンテナを作る(resumable upload)。
// これまでは動画を一時置き場(litterbox/uguu/tmpfiles)に置いてURLを渡していたが、
// 2026-12-04から3つとも使えなくなり投稿が止まったため、外部サイトを通さない公式の方法に切り替えた。
const fs = require('fs');
const { execFileSync } = require('child_process');

const API_VERSION = 'v23.0';

function curlJson(args) {
  const out = execFileSync('curl', ['-s', ...args], { timeout: 600000, maxBuffer: 16 * 1024 * 1024 }).toString();
  try {
    return JSON.parse(out);
  } catch (e) {
    throw new Error(`JSONでない応答: ${out.slice(0, 300)}`);
  }
}

// params: { media_type: 'REELS' | 'STORIES', caption?, thumb_offset?, ... }
// host: 'https://graph.facebook.com'(既定) か 'https://graph.instagram.com'
// 戻り値: コンテナID(このあと status_code を待って media_publish する)
function createContainerWithUpload({ igUserId, token, videoPath, params, host = 'https://graph.facebook.com' }) {
  const form = [];
  for (const [k, v] of Object.entries({ ...params, upload_type: 'resumable', access_token: token })) {
    if (v === undefined || v === null) continue;
    form.push('--data-urlencode', `${k}=${v}`);
  }
  const container = curlJson(['-X', 'POST', `${host}/${API_VERSION}/${igUserId}/media`, ...form]);
  if (!container.id) throw new Error(`container failed: ${JSON.stringify(container)}`);
  const uploadUri = container.uri || `https://rupload.facebook.com/ig-api-upload/${API_VERSION}/${container.id}`;
  const size = fs.statSync(videoPath).size;
  const res = curlJson([
    '-X', 'POST', uploadUri,
    '-H', `Authorization: OAuth ${token}`,
    '-H', 'offset: 0',
    '-H', `file_size: ${size}`,
    '--data-binary', `@${videoPath}`,
  ]);
  if (!res.success) throw new Error(`direct upload failed: ${JSON.stringify(res)}`);
  console.log(`direct upload ok (${(size / 1024 / 1024).toFixed(1)}MB)`);
  return container.id;
}

// Instagramログイン方式(graph.instagram.com)のストーリーは直接アップロードを受け付けず、video_urlが必須。
// そのため動画をこのリポジトリ(公開)のリリース「ig-media-temp」に一時的に添付し、そのURLを渡す。
// Actions側で GH_TOKEN と permissions: contents: write が必要。投稿が終わったら cleanup() で消す。
const GITHUB_RELEASE_TAG = 'ig-media-temp';

function hostOnGithubRelease(videoPath) {
  const repo = process.env.GITHUB_REPOSITORY || 'iseise0226/sns-automation';
  const name = `ig_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.mp4`;
  const tmp = require('path').join(require('os').tmpdir(), name);
  fs.copyFileSync(videoPath, tmp);
  execFileSync('gh', ['release', 'upload', GITHUB_RELEASE_TAG, tmp, '--clobber', '-R', repo], { stdio: 'inherit', timeout: 600000 });
  fs.unlinkSync(tmp);
  const url = `https://github.com/${repo}/releases/download/${GITHUB_RELEASE_TAG}/${name}`;
  console.log(`hosted on GitHub release: ${url}`);
  return {
    url,
    cleanup() {
      try {
        execFileSync('gh', ['release', 'delete-asset', GITHUB_RELEASE_TAG, name, '-y', '-R', repo], { stdio: 'inherit', timeout: 120000 });
      } catch (e) {
        console.log('release asset cleanup failed:', e.message.slice(0, 200));
      }
    },
  };
}

module.exports = { createContainerWithUpload, hostOnGithubRelease };
