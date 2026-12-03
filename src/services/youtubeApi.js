/**
 * YouTube Video Downloader API Service
 * API: youtube-video-fast-downloader-24-7.p.rapidapi.com
 *
 * The API returns download URLs under keys like "File" / "Reserved File"
 * (no quality labels), but the SAME response contains an `availableQuality`
 * list mapping itag ids -> real quality + size. Each URL carries `itag=`.
 * We match them, label properly, and drop duplicate qualities.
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

/* ---- build itag -> {quality, size, mime} from availableQuality ---- */
function findQualityIndex(node, map, depth = 0) {
  if (node == null || depth > 12) return;
  if (Array.isArray(node)) {
    // an array of {id, type, quality, size...} = the availableQuality list
    if (node.length && node[0] && typeof node[0] === 'object' && 'type' in node[0] && ('quality' in node[0] || node[0].type === 'audio')) {
      for (const q of node) {
        if (q.type === 'video' && q.id != null && q.quality) {
          map.set(Number(q.id), { quality: q.quality, size: q.size || null, mime: q.mime || '' });
        }
      }
    }
    node.forEach((n) => findQualityIndex(n, map, depth + 1));
    return;
  }
  if (typeof node === 'object') {
    if (node.availableQuality && Array.isArray(node.availableQuality)) findQualityIndex(node.availableQuality, map, depth + 1);
    for (const v of Object.values(node)) findQualityIndex(v, map, depth + 1);
  }
}

/* ---- collect every playable URL anywhere in the response ---- */
function collectRawUrls(node, acc, depth = 0) {
  if (node == null || depth > 16) return;
  if (typeof node === 'string') { if (isPlayableUrl(node)) acc.push(node); return; }
  if (Array.isArray(node)) { node.forEach((n) => collectRawUrls(n, acc, depth + 1)); return; }
  if (typeof node === 'object') {
    const direct = node.url || node.link || node.downloadUrl || node.dlink || node.videoUrl;
    if (isPlayableUrl(direct)) acc.push(direct);
    for (const v of Object.values(node)) collectRawUrls(v, acc, depth + 1);
  }
}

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

    const rawUrls = [];
    collectRawUrls(res.data, rawUrls);
    if (rawUrls.length === 0) continue;

    const qualityIndex = new Map();
    findQualityIndex(res.data, qualityIndex);

    // Build one entry per URL, labelled from availableQuality via itag
    const byQuality = new Map(); // key: "360p|MP4" -> format (first wins)
    for (const url of rawUrls) {
      const itag = getItag(url);
      const meta = itag != null ? qualityIndex.get(itag) : null;
      const fallback = itag != null ? ITAG_MAP[itag] : null;

      const quality = meta?.quality || fallback?.res || 'HD';
      const mime = meta?.mime || '';
      const type = /webm/i.test(mime) || /\.webm/i.test(url)
        ? 'WEBM'
        : (/mp4/i.test(mime) || fallback?.container === 'MP4' ? 'MP4' : 'MP4');
      const size = meta?.size ? bytesToSize(meta.size) : 'Unknown';

      const key = `${quality}|${type}`;
      if (!byQuality.has(key)) {
        byQuality.set(key, { url, quality, type, size, height: heightOfRes(quality) });
      }
    }

    let formats = Array.from(byQuality.values());
    formats.sort((a, b) => b.height - a.height);

    // If nothing matched metadata (all "HD"), rank by order and label plainly
    if (formats.every((f) => f.quality === 'HD')) {
      const tiers = ['Best quality', 'High quality', 'Medium quality', 'Low quality'];
      formats.forEach((f, i) => { f.quality = tiers[Math.min(i, tiers.length - 1)]; });
    }

    const d = res.data || {};

    // thumbnail may be a string OR an array of {url,width,height}
    let thumbnail =
      (typeof d.thumbnail === 'string' && d.thumbnail) ||
      (Array.isArray(d.thumbnail) && d.thumbnail.length
        ? d.thumbnail[d.thumbnail.length - 1].url
        : null) ||
      d.videoDetails?.thumbnail?.thumbnails?.slice(-1)[0]?.url ||
      `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;

    let title = d.title || deepFindTitle(d) || null;
    if (!title) title = await fetchTitleFromOEmbed(videoId);

    if (formats.length > 0) {
      return { title: title || 'YouTube Video', thumbnail, formats };
    }
  }

  const apiMsg = lastData && (lastData.message || lastData.msg || lastData.error);
  if (apiMsg && /private|age|restrict|unavailable|region|not found|invalid/i.test(apiMsg)) {
    throw new Error("We couldn't open this video. It may be private, age‑restricted, or not available in your area. Please try a different one.");
  }
  throw new Error("We couldn't get a download link for this video. It may be temporarily unavailable — please try again or use another link.");
}