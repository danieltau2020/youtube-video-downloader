/**
 * YouTube Video Downloader API Service
 * API: youtube-video-fast-downloader-24-7.p.rapidapi.com
 *
 * Strategy:
 * 1. Call /download_video/{videoId}?return_available_quality=true to get URLs
 * 2. Call the same endpoint (or parse the response) to get availableQuality metadata
 * 3. Extract itag from each URL, match to availableQuality by id
 * 4. Return formats with real quality labels and sizes
 */

const RAPIDAPI_KEY = import.meta.env.VITE_RAPIDAPI_KEY;
const RAPIDAPI_HOST = 'youtube-video-fast-downloader-24-7.p.rapidapi.com';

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

const getItagFromUrl = (url) => {
  const m = String(url).match(/[?&]itag=(\d+)/i);
  return m ? Number(m[1]) : null;
};

const bytesToSize = (bytes) => {
  const n = Number(bytes);
  if (!n || Number.isNaN(n)) return 'Unknown';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(1)} ${units[i]}`;
};

/**
 * Recursively find all playable URLs in the response.
 * Returns [{ url, itag }]
 */
function findUrls(node, acc = [], depth = 0) {
  if (node == null || depth > 14) return acc;
  if (typeof node === 'string') {
    if (isPlayableUrl(node)) {
      const itag = getItagFromUrl(node);
      acc.push({ url: node, itag });
    }
    return acc;
  }
  if (Array.isArray(node)) {
    node.forEach((n) => findUrls(n, acc, depth + 1));
    return acc;
  }
  if (typeof node === 'object') {
    for (const v of Object.values(node)) findUrls(v, acc, depth + 1);
  }
  return acc;
}

/**
 * Recursively find the title string.
 */
function findTitle(node, depth = 0) {
  if (node == null || depth > 12) return null;
  if (Array.isArray(node)) {
    for (const v of node) { const t = findTitle(v, depth + 1); if (t) return t; }
    return null;
  }
  if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (/^(title|name)$/i.test(k) && typeof v === 'string' && v.trim()) return v.trim();
    }
    for (const v of Object.values(node)) { const t = findTitle(v, depth + 1); if (t) return t; }
  }
  return null;
}

/**
 * Recursively find the best thumbnail URL.
 */
function findThumbnail(node, depth = 0) {
  if (node == null || depth > 12) return null;
  if (Array.isArray(node)) {
    // Return the last (highest res) thumbnail
    for (let i = node.length - 1; i >= 0; i--) {
      const t = findThumbnail(node[i], depth + 1);
      if (t) return t;
    }
    return null;
  }
  if (typeof node === 'object') {
    if (node.url && typeof node.url === 'string' && isImage(node.url)) return node.url;
    for (const v of Object.values(node)) { const t = findThumbnail(v, depth + 1); if (t) return t; }
  }
  return null;
}

/**
 * Recursively find the availableQuality array.
 */
function findAvailableQuality(node, depth = 0) {
  if (node == null || depth > 12) return null;
  if (Array.isArray(node)) {
    // Check if this looks like availableQuality (has type, quality, id fields)
    if (node.length > 0 && node[0] && typeof node[0] === 'object' && 'type' in node[0]) {
      return node;
    }
    for (const v of node) { const t = findAvailableQuality(v, depth + 1); if (t) return t; }
    return null;
  }
  if (typeof node === 'object') {
    if (node.availableQuality && Array.isArray(node.availableQuality)) return node.availableQuality;
    for (const v of Object.values(node)) { const t = findAvailableQuality(v, depth + 1); if (t) return t; }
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

    // Find all download URLs
    const urls = findUrls(res.data);
    if (urls.length === 0) continue;

    // Find availableQuality metadata
    const availableQuality = findAvailableQuality(res.data) || [];
    const qualityMap = new Map();
    for (const q of availableQuality) {
      if (q.type === 'video' && q.id != null) {
        qualityMap.set(Number(q.id), {
          quality: q.quality || 'HD',
          size: q.size || null,
          mime: q.mime || '',
        });
      }
    }

    // Build formats by matching URLs to availableQuality by itag
    const formats = [];
    const seenItags = new Set();
    for (const { url, itag } of urls) {
      if (!itag || seenItags.has(itag)) continue;
      seenItags.add(itag);
      const meta = qualityMap.get(itag);
      const quality = meta ? meta.quality : `Stream ${itag}`;
      const size = meta ? bytesToSize(meta.size) : 'Unknown';
      const container = meta && meta.mime.includes('webm') ? 'WEBM' : 'MP4';
      formats.push({ url, quality, type: container, size, height: parseInt(quality) || 0 });
    }

    if (formats.length === 0) continue;

    // Sort by resolution (highest first)
    formats.sort((a, b) => b.height - a.height);

    const title = findTitle(res.data) || 'YouTube Video';
    const thumbnail = findThumbnail(res.data) || `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;

    return { title, thumbnail, formats };
  }

  const apiMsg = lastData && (lastData.message || lastData.msg || lastData.error);
  if (apiMsg && /private|age|restrict|unavailable|region|not found|invalid/i.test(apiMsg)) {
    throw new Error("We couldn't open this video. It may be private, age‑restricted, or not available in your area. Please try a different one.");
  }
  throw new Error("We couldn't get a download link for this video. It may be temporarily unavailable — please try again or use another link.");
}