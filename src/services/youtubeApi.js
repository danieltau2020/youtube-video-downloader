/**
 * YouTube Video Downloader API Service
 * API: youtube-media-downloader.p.rapidapi.com
 * Working free-tier endpoint (from the RapidAPI curl):
 *   GET /v2/video/details?videoId={id}&urlAccess=proxy&videos=auto&audios=auto
 *
 * IMPORTANT: urlAccess=proxy makes the returned links fetchable from our
 * Netlify Function. urlAccess=normal returns googlevideo links that are
 * locked to the scraper's IP and fail mid-download.
 *
 * videos.items are VIDEO-ONLY (hasAudio:false); audios.items holds the
 * separate audio track. The UI muxes them with ffmpeg.wasm.
 */

const RAPIDAPI_KEY = import.meta.env.VITE_RAPIDAPI_KEY;
const RAPIDAPI_HOST = 'youtube-media-downloader.p.rapidapi.com';

export function extractVideoId(url) {
  if (!url) return null;
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const p of patterns) { const m = url.match(p); if (m) return m[1]; }
  return null;
}

const bytesToSize = (bytes) => {
  const n = Number(bytes);
  if (!n || Number.isNaN(n)) return 'Unknown';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(1)} ${units[i]}`;
};

// Lower = more compatible codec. AV1 (av01) fails in many players -> drop it.
const codecRank = (mimeType = '') => {
  if (/avc1/i.test(mimeType)) return 0;   // H.264 — plays everywhere
  if (/vp9/i.test(mimeType))  return 1;   // VP9 — widely supported
  if (/av01/i.test(mimeType)) return 2;   // AV1 — patchy support
  return 3;
};
const heightOf = (q) => { const m = String(q).match(/(\d+)p/i); return m ? Number(m[1]) : 0; };

function buildFormats(videos) {
  // One clean button per resolution, preferring the most compatible codec.
  const best = new Map();
  for (const v of videos) {
    if (!v.url || v.extension !== 'mp4') continue;
    const rank = codecRank(v.mimeType);
    if (rank >= 2) continue; // skip AV1
    const quality = v.quality || `${v.height || '?'}p`;
    const prev = best.get(quality);
    if (!prev || rank < prev._rank || (rank === prev._rank && (v.size || 0) < (prev._size || 0))) {
      best.set(quality, {
        url: v.url,
        quality,
        type: 'MP4',
        size: v.sizeText || bytesToSize(v.size),
        height: v.height || heightOf(quality),
        _rank: rank,
        _size: v.size || 0,
      });
    }
  }
  return Array.from(best.values()).sort((a, b) => b.height - a.height);
}

function pickAudio(audios) {
  if (!Array.isArray(audios) || audios.length === 0) return null;
  const isOriginal = (a) => /acont%3Doriginal|acont=original/i.test(a.url || '');
  // AAC (m4a) muxes into MP4 cleanly; Opus (weba) needs a re-encode.
  const m4a = audios.filter((a) => a.extension === 'm4a' && a.url);
  const pool = m4a.length ? m4a : audios.filter((a) => a.url);
  const original = pool.filter(isOriginal);
  const chosen = (original.length ? original : pool)
    .slice()
    .sort((a, b) => (b.size || 0) - (a.size || 0))[0];
  if (!chosen) return null;
  return { url: chosen.url, ext: chosen.extension === 'm4a' ? 'm4a' : 'weba' };
}

export async function getVideoDetails(videoId) {
  if (!RAPIDAPI_KEY) {
    throw new Error("The downloader isn't set up yet. Please add your key and redeploy.");
  }

  // urlAccess=proxy => links are not locked to one IP, so they actually download.
  const url =
    `https://${RAPIDAPI_HOST}/v2/video/details` +
    `?videoId=${encodeURIComponent(videoId)}` +
    `&urlAccess=proxy&videos=auto&audios=auto`;

  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { 'X-RapidAPI-Key': RAPIDAPI_KEY, 'X-RapidAPI-Host': RAPIDAPI_HOST },
    });
  } catch {
    throw new Error("We couldn't reach the video service. Please check your connection and try again.");
  }

  let data = null;
  try { data = await response.json(); } catch { /* not JSON */ }
  console.log('Raw API response:', data);

  if (!response.ok || !data || data.errorId !== 'Success') {
    throw new Error(
      "We couldn't open this video. It may be private, age‑restricted, or not available in your area. Please try a different one."
    );
  }

  const title = data.title || 'YouTube Video';
  const thumbs = data.thumbnails || [];
  const thumbnail = thumbs.length
    ? thumbs[thumbs.length - 1].url
    : `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;

  const formats = buildFormats((data.videos && data.videos.items) || []);
  if (formats.length === 0) {
    throw new Error("There's no downloadable copy of this video right now. Please try another one.");
  }

  const audio = pickAudio((data.audios && data.audios.items) || []);
  return { title, thumbnail, formats, audioUrl: audio ? audio.url : null, audioExt: audio ? audio.ext : null };
}