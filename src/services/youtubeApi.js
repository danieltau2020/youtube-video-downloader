/**
 * YouTube Video Downloader API Service
 * API: youtube-media-downloader.p.rapidapi.com
 * Endpoint (from RapidAPI curl):
 *   /v2/video/details?videoId={id}&urlAccess=normal&videos=auto&audios=auto
 *
 * Reality from the response JSON:
 *   - videos.items are VIDEO-ONLY (hasAudio:false)
 *   - the real audio is a separate track in audios.items (pick acont=original)
 *   The UI muxes them together with ffmpeg.wasm.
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

// Codec compatibility: H.264 (avc1) plays everywhere; AV1 (av01) does not.
const codecRank = (mimeType = '') => {
  if (/avc1/i.test(mimeType)) return 0;
  if (/vp9/i.test(mimeType))  return 1;
  if (/av01/i.test(mimeType)) return 2;
  return 3;
};

function buildFormats(videos) {
  // Keep only mp4 (so it muxes into .mp4 cleanly), drop AV1,
  // then collapse to ONE entry per resolution (the most compatible codec).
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
        height: v.height || 0,
        _rank: rank,
        _size: v.size || 0,
      });
    }
  }
  return Array.from(best.values()).sort((a, b) => b.height - a.height);
}

// Pick the ORIGINAL-language audio (not a dubbed ar/bn/de/... track),
// preferring AAC (m4a) so it muxes into MP4 with no re-encode.
function pickAudio(audios) {
  if (!Array.isArray(audios) || audios.length === 0) return null;
  const isOriginal = (a) => /acont%3Doriginal|acont=original/i.test(a.url || '');
  const withUrl = audios.filter((a) => a.url);
  const m4a = withUrl.filter((a) => a.extension === 'm4a');
  const pool = m4a.length ? m4a : withUrl;
  const original = pool.filter(isOriginal);
  const chosen = (original.length ? original : pool)
    .slice()
    .sort((a, b) => (b.size || 0) - (a.size || 0))[0];
  if (!chosen) return null;
  return { url: chosen.url, ext: chosen.extension === 'm4a' ? 'm4a' : 'weba' };
}

export async function getVideoDetails(videoId) {
  if (!RAPIDAPI_KEY) {
    throw new Error("The downloader isn't set up yet. Please add your API key and redeploy.");
  }

  const url =
    `https://${RAPIDAPI_HOST}/v2/video/details` +
    `?videoId=${encodeURIComponent(videoId)}` +
    `&urlAccess=normal&videos=auto&audios=auto`;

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

  return {
    title,
    thumbnail,
    formats,
    audioUrl: audio ? audio.url : null,
    audioExt: audio ? audio.ext : null,
  };
}