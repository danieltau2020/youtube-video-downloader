/**
 * YouTube Video Downloader API Service
 * API: youtube-video-fast-downloader-24-7.p.rapidapi.com
 * Endpoint (path param): GET /download_video/{videoId}?return_available_quality=true
 *
 * This API returns MUXED (video+audio) links that are NOT ip-locked, so they
 * download reliably through our Netlify Function on free static hosting.
 * Its links are keyed under names like "File" / "Reserved File" — we must
 * keep those URLs and only use the key for labelling.
 */

const RAPIDAPI_KEY = import.meta.env.VITE_RAPIDAPI_KEY;
const RAPIDAPI_HOST = 'youtube-video-fast-downloader-24-7.p.rapidapi.com';

const ITAG_MAP = {
  18:  { res: '360p',  container: 'MP4' },
  22:  { res: '720p',  container: 'MP4' },
  37:  { res: '1080p', container: 'MP4' },
  59:  { res: '480p',  container: 'MP4' },
  43:  { res: '360p',  container: 'WEBM' },
  44:  { res: '720p',  container: 'WEBM' },
  45:  { res: '1080p', container: 'WEBM' },
};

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
const heightOfRes = (res) => { const m = String(res).match(/(\d+)p/i); return m ? Number(m[1]) : 0; };
const bytesToSize = (bytes) => {
  const n = Number(bytes);
  if (!n || Number.isNaN(n)) return 'Unknown';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(1)} ${units[i]}`;
};

// Keys that are meaningless as a *label* (but their URLs must still be kept!).
const LABEL_NOISE = new Set([
  'file', 'reserved file', 'url', 'link', 'downloadurl', 'dlink', 'videourl',
  'video', 'audio', 'data', 'contents', 'formats', 'qualities', 'links',
  'result', 'results', 'item', 'items', '0', '1', '2', '3', '4', '5',
]);

const codecFrom = (mimeOrUrl) => {
  const s = String(mimeOrUrl || '').toLowerCase();
  if (/avc1|h264|video\/mp4/.test(s)) return 'H.264';
  if (/vp9|vp8|webm/.test(s)) return 'VP9';
  if (/av01|av1/.test(s)) return 'AV1';
  return '';
};

/* ---- 1. collect every playable URL (never filtered by key name) ---- */
function collectRawUrls(node, acc, depth = 0, key = '') {
  if (node == null || depth > 16) return;
  if (typeof node === 'string') {
    if (isPlayableUrl(node)) acc.push({ url: node, key, obj: null });
    return;
  }
  if (Array.isArray(node)) { node.forEach((n) => collectRawUrls(n, acc, depth + 1, key)); return; }
  if (typeof node === 'object') {
    const direct = node.url || node.link || node.downloadUrl || node.dlink || node.videoUrl;
    if (isPlayableUrl(direct)) acc.push({ url: direct, key, obj: node });
    for (const [k, v] of Object.entries(node)) {
      if (['url', 'link', 'downloadUrl', 'dlink', 'videoUrl'].includes(k)) continue;
      collectRawUrls(v, acc, depth + 1, k);
    }
  }
}

/* ---- 2. collect quality metadata (any array of {label,url} / {itag,url}) ---- */
function collectQualityMeta(node, byUrl, byItag, depth = 0) {
  if (node == null || depth > 16) return;
  if (Array.isArray(node)) { node.forEach((n) => collectQualityMeta(n, byUrl, byItag, depth + 1)); return; }
  if (typeof node === 'object') {
    const url = node.url || node.link || node.downloadUrl || node.dlink;
    const label = node.quality || node.qualityLabel || node.label || node.resolution;
    const itag = node.itag != null ? Number(node.itag) : (isPlayableUrl(url) ? getItag(url) : null);
    const hasMeta = label || node.height || node.size || node.contentLength || node.sizeText;
    if (isPlayableUrl(url) && hasMeta) {
      const rec = {
        quality: label || (node.height ? `${node.height}p` : null),
        size: node.size || node.contentLength || node.sizeText || null,
        mime: node.mimeType || node.mime || '',
        height: node.height || heightOfRes(label || ''),
      };
      byUrl.set(url, rec);
      if (itag != null && !byItag.has(itag)) byItag.set(itag, rec);
    }
    for (const v of Object.values(node)) collectQualityMeta(v, byUrl, byItag, depth + 1);
  }
}

/* ---- 3. resolve a clean format entry for one URL ---- */
function resolveFormat(raw, byUrl, byItag) {
  const itag = raw.obj?.itag != null ? Number(raw.obj.itag) : getItag(raw.url);
  const meta = byUrl.get(raw.url) || (itag != null ? byItag.get(itag) : null) || null;
  const obj = raw.obj || {};

  let res =
    meta?.quality ||
    obj.qualityLabel || obj.quality || obj.label || obj.resolution ||
    (obj.height ? `${obj.height}p` : null) ||
    (meta?.height ? `${meta.height}p` : null) ||
    (itag != null && ITAG_MAP[itag] ? ITAG_MAP[itag].res : null);

  // meaningful parent key (e.g. "720p") beats a generic one ("File")
  const keyIsMeaningful = raw.key && !LABEL_NOISE.has(raw.key.toLowerCase()) && /\d+p/i.test(raw.key);
  if (!res && keyIsMeaningful) res = raw.key;

  const codec = codecFrom(meta?.mime || obj.mimeType || obj.mime || raw.url);
  if (!res) res = codec ? `HD · ${codec}` : 'HD';

  let container = null;
  const mime = meta?.mime || obj.mimeType || obj.mime || '';
  const m = String(mime).match(/video\/([a-z0-9]+)/i);
  if (m) container = m[1].toUpperCase();
  else if (itag != null && ITAG_MAP[itag]) container = ITAG_MAP[itag].container;
  else if (/\.webm/i.test(raw.url)) container = 'WEBM';
  else container = 'MP4';

  const sizeRaw = meta?.size || obj.contentLength || obj.size || obj.filesize || obj.sizeText;
  const size = sizeRaw ? (typeof sizeRaw === 'string' ? sizeRaw : bytesToSize(sizeRaw)) : 'Unknown';

  return { url: raw.url, quality: res, type: container, size, height: heightOfRes(res) };
}

/* ---- 4. title (fields first, then oEmbed) ---- */
function deepFindTitle(node, depth = 0) {
  if (node == null || depth > 12) return null;
  if (Array.isArray(node)) { for (const v of node) { const t = deepFindTitle(v, depth + 1); if (t) return t; } return null; }
  if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (/^(title|name)$/i.test(k) && typeof v === 'string' && v.trim()) return v.trim();
    }
    for (const v of Object.values(node)) { const t = deepFindTitle(v, depth + 1); if (t) return t; }
  }
  return null;
}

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
    } catch { /* next */ }
  }
  return null;
}

async function fetchOnce(path, videoId) {
  const url = `https://${RAPIDAPI_HOST}${path}/${encodeURIComponent(videoId)}?return_available_quality=true`;
  const response = await fetch(url, {
    method: 'GET',
    headers: { 'X-RapidAPI-Key': RAPIDAPI_KEY, 'X-RapidAPI-Host': RAPIDAPI_HOST },
  });
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { data = null; }
  return { ok: response.ok, data };
}

export async function getVideoDetails(videoId) {
  if (!RAPIDAPI_KEY) {
    throw new Error("The downloader isn't set up yet. Please add your key and redeploy.");
  }

  const attempts = ['/download_video', '/get_video', '/video'];
  let lastData = null;

  for (const path of attempts) {
    let res;
    try { res = await fetchOnce(path, videoId); } catch { continue; }
    if (res.data) lastData = res.data;
    if (!res.ok) continue;

    const raws = [];
    collectRawUrls(res.data, raws);
    if (raws.length === 0) continue;

    const byUrl = new Map();
    const byItag = new Map();
    collectQualityMeta(res.data, byUrl, byItag);

    const seen = new Set();
    const formats = [];
    for (const raw of raws) {
      if (seen.has(raw.url)) continue;
      seen.add(raw.url);
      formats.push(resolveFormat(raw, byUrl, byItag));
    }

    // highest resolution first; keep codec info when resolution is unknown
    formats.sort((a, b) => b.height - a.height);

    const d = res.data || {};
    let title = d.title || d.videoDetails?.title || d.data?.title || deepFindTitle(d) || null;
    if (!title) title = await fetchTitleFromOEmbed(videoId);
    const thumbnail =
      d.thumbnail ||
      d.videoDetails?.thumbnail?.thumbnails?.slice(-1)[0]?.url ||
      `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;

    return { title: title || 'YouTube Video', thumbnail, formats };
  }

  const apiMsg = lastData && (lastData.message || lastData.msg || lastData.error);
  if (apiMsg && /private|age|restrict|unavailable|region|not found|invalid/i.test(apiMsg)) {
    throw new Error("We couldn't open this video. It may be private, age‑restricted, or not available in your area. Please try a different one.");
  }
  throw new Error("We couldn't get a download link for this video. It may be temporarily unavailable — please try again or use another link.");
}