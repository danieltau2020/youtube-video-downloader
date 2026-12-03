/**
 * YouTube Video Downloader API Service
 * API: youtube-video-fast-downloader-24-7.p.rapidapi.com
 * Title is fetched from YouTube oEmbed (CORS-enabled) when the API omits it.
 */

const RAPIDAPI_KEY = import.meta.env.VITE_RAPIDAPI_KEY;
const RAPIDAPI_HOST = 'youtube-video-fast-downloader-24-7.p.rapidapi.com';

const ITAG_MAP = {
  18:  { res: '360p',  container: 'MP4',  audio: true },
  22:  { res: '720p',  container: 'MP4',  audio: true },
  37:  { res: '1080p', container: 'MP4',  audio: true },
  59:  { res: '480p',  container: 'MP4',  audio: true },
  43:  { res: '360p',  container: 'WEBM', audio: true },
  44:  { res: '720p',  container: 'WEBM', audio: true },
  45:  { res: '1080p', container: 'WEBM', audio: true },
  160: { res: '144p',  container: 'MP4',  audio: false },
  133: { res: '240p',  container: 'MP4',  audio: false },
  134: { res: '360p',  container: 'MP4',  audio: false },
  135: { res: '480p',  container: 'MP4',  audio: false },
  136: { res: '720p',  container: 'MP4',  audio: false },
  137: { res: '1080p', container: 'MP4',  audio: false },
  138: { res: '2160p', container: 'MP4',  audio: false },
  243: { res: '240p',  container: 'WEBM', audio: false },
  244: { res: '360p',  container: 'WEBM', audio: false },
  245: { res: '480p',  container: 'WEBM', audio: false },
  246: { res: '720p',  container: 'WEBM', audio: false },
  247: { res: '1080p', container: 'WEBM', audio: false },
  248: { res: '2160p', container: 'WEBM', audio: false },
};

const GENERIC_KEYS = new Set([
  'file', 'reserved file', 'url', 'link', 'downloadurl', 'dlink', 'videourl',
  'video', 'audio', 'data', 'contents', 'formats', 'qualities', 'links',
  'result', 'results', 'item', 'items', '0', '1', '2', '3', '4', '5',
]);

export function extractVideoId(url) {
  if (!url) return null;
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const p of patterns) { const m = url.match(p); if (m) return m[1]; }
  return null;
}

const isImage = (u) =>
  /\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(u) ||
  /thumbnail|thumb|mqdefault|hqdefault|maxres|sddefault|logo|icon/i.test(u);
const isSourcePage = (u) =>
  /youtube\.com\/watch|youtu\.be\/|youtube\.com\/shorts|youtube\.com\/embed/i.test(u);
const isPlayableUrl = (u) =>
  typeof u === 'string' && /^https?:\/\//.test(u) && !isImage(u) && !isSourcePage(u);
const getItag = (url) => { const m = String(url).match(/[?&]itag=(\d+)/i); return m ? Number(m[1]) : null; };
const bytesToSize = (bytes) => {
  const n = Number(bytes);
  if (!n || Number.isNaN(n)) return 'Unknown';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(1)} ${units[i]}`;
};
const resToHeight = (res) => { const m = String(res).match(/(\d+)p/i); return m ? Number(m[1]) : 0; };

function deepFindFormats(node, acc, depth = 0, parentKey = '') {
  if (node == null || depth > 14) return;
  if (typeof node === 'string') {
    if (isPlayableUrl(node) && parentKey && !GENERIC_KEYS.has(parentKey.toLowerCase()))
      acc.push(buildFormat(node, {}, parentKey));
    return;
  }
  if (Array.isArray(node)) { node.forEach((n) => deepFindFormats(n, acc, depth + 1, parentKey)); return; }
  if (typeof node === 'object') {
    const direct = node.url || node.link || node.downloadUrl || node.dlink || node.videoUrl;
    if (isPlayableUrl(direct)) acc.push(buildFormat(direct, node, parentKey));
    for (const [key, value] of Object.entries(node)) {
      if (['url', 'link', 'downloadUrl', 'dlink', 'videoUrl'].includes(key)) continue;
      deepFindFormats(value, acc, depth + 1, key);
    }
  }
}

function buildFormat(url, obj, parentKey) {
  const itag = obj.itag != null ? Number(obj.itag) : getItag(url);
  const meta = itag != null ? ITAG_MAP[itag] : null;
  let res =
    obj.qualityLabel || obj.resolution || (obj.height ? `${obj.height}p` : null) ||
    (meta ? meta.res : null);
  if (!res && parentKey && !GENERIC_KEYS.has(parentKey.toLowerCase()) && /\d+p/i.test(parentKey))
    res = parentKey;
  res = res || (itag != null ? `Stream ${itag}` : 'HD');
  let container = null;
  if (obj.mimeType) { const m = String(obj.mimeType).match(/video\/([a-z0-9]+)/i); if (m) container = m[1].toUpperCase(); }
  if (!container && meta) container = meta.container;
  if (!container) container = /\.webm/i.test(url) ? 'WEBM' : 'MP4';
  return {
    url,
    quality: res,
    type: container,
    size: bytesToSize(obj.contentLength || obj.size || obj.filesize || obj.file_size),
    height: resToHeight(res),
    audio: meta ? meta.audio : !!(obj.audioTrack || obj.hasAudio),
    itag,
  };
}

/* Pull a title string from common shapes: "x", {simpleText:"x"}, {runs:[{text:"x"}]} */
function extractTitleString(v) {
  if (typeof v === 'string') return v.trim() || null;
  if (v && typeof v === 'object') {
    if (typeof v.simpleText === 'string') return v.simpleText.trim() || null;
    if (Array.isArray(v.runs)) { const t = v.runs.map((r) => r.text || '').join('').trim(); if (t) return t; }
  }
  return null;
}
function deepFindTitle(node, depth = 0) {
  if (node == null || depth > 12) return null;
  if (Array.isArray(node)) { for (const v of node) { const t = deepFindTitle(v, depth + 1); if (t) return t; } return null; }
  if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (/^(title|video_title|videoTitle|name|video_name|videoName)$/i.test(k)) {
        const t = extractTitleString(v); if (t) return t;
      }
    }
    for (const v of Object.values(node)) { const t = deepFindTitle(v, depth + 1); if (t) return t; }
  }
  return null;
}

/* Authoritative title via YouTube oEmbed (CORS-enabled) [[12]], noembed backup [[3]] */
async function fetchTitleFromOEmbed(videoId) {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const sources = [
    `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
    `https://noembed.com/embed?url=${encodeURIComponent(watchUrl)}`,
  ];
  for (const s of sources) {
    try {
      const r = await fetch(s);
      if (!r.ok) continue;
      const j = await r.json();
      if (j && typeof j.title === 'string' && j.title.trim()) return j.title.trim();
    } catch { /* try next source */ }
  }
  return null;
}

async function fetchOnce(path, videoId, withQuality) {
  const qs = withQuality ? '?return_available_quality=true' : '';
  const url = `https://${RAPIDAPI_HOST}${path}/${encodeURIComponent(videoId)}${qs}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: { 'X-RapidAPI-Key': RAPIDAPI_KEY, 'X-RapidAPI-Host': RAPIDAPI_HOST },
  });
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { data = null; }
  return { ok: response.ok, data };
}

export async function getVideoDetails(videoId) {
  if (!RAPIDAPI_KEY)
    throw new Error("The downloader isn't set up yet. Please add your API key and redeploy.");

  const attempts = [
    { path: '/download_video', quality: true },
    { path: '/get_video', quality: true },
    { path: '/video', quality: true },
    { path: '/download_video', quality: false },
  ];

  let lastData = null;
  for (const a of attempts) {
    let res;
    try { res = await fetchOnce(a.path, videoId, a.quality); } catch { continue; }
    if (res.data) lastData = res.data;
    if (!res.ok) continue;

    const acc = [];
    deepFindFormats(res.data, acc);
    const byUrl = new Map();
    for (const f of acc) if (f.url && !byUrl.has(f.url)) byUrl.set(f.url, f);
    let formats = Array.from(byUrl.values());

    if (formats.length > 0) {
      formats.sort((x, y) => (y.audio - x.audio) || (y.height - x.height));
      const d = res.data || {};
      let title =
        d.title || d.videoDetails?.title || d.data?.title || deepFindTitle(d) || null;
      if (!title) title = await fetchTitleFromOEmbed(videoId); // oEmbed fallback [[12]]
      const thumbnail =
        d.thumbnail ||
        d.videoDetails?.thumbnail?.thumbnails?.slice(-1)[0]?.url ||
        `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
      return { title: title || 'YouTube Video', thumbnail, formats };
    }
  }

  const apiMsg = lastData && (lastData.message || lastData.msg || lastData.error);
  if (apiMsg && /private|age|restrict|unavailable|region|not found|invalid/i.test(apiMsg))
    throw new Error("We couldn't get this video. It may be private, age‑restricted, or not available in your region. Please try a different one.");
  throw new Error("We couldn't get a download link for this video. It may be temporarily unavailable — please try again or use another link.");
}