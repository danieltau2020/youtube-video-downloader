/**
 * YouTube Video Downloader API Service
 * API: youtube-media-downloader.p.rapidapi.com
 * Working endpoint (from RapidAPI curl):
 *   GET /v2/video/details?videoId={id}&urlAccess=normal&videos=auto&audios=auto
 *
 * NOTE: videos.items are VIDEO-ONLY (hasAudio:false). Audio is a separate
 * track in audios.items. The UI muxes them together with ffmpeg.wasm.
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

/** Pick the ORIGINAL-language audio track, preferring AAC/m4a (muxes into MP4). */
function pickAudio(audios) {
  if (!Array.isArray(audios) || audios.length === 0) return null;
  const isOriginal = (a) => /acont%3Doriginal|acont=original/i.test(a.url || '');
  const m4a = audios.filter((a) => a.extension === 'm4a' && a.url);
  const candidates = m4a.length ? m4a : audios.filter((a) => a.url);
  const original = candidates.filter(isOriginal);
  const pool = original.length ? original : candidates;
  // highest bitrate = biggest file
  return pool.slice().sort((a, b) => (b.size || 0) - (a.size || 0))[0] || null;
}

export async function getVideoDetails(videoId) {
  if (!RAPIDAPI_KEY) {
    throw new Error("The downloader isn't set up yet. Please add your API key and redeploy.");
  }

  const url =
    `https://${RAPIDAPI_HOST}/v2/video/details` +
    `?videoId=${encodeURIComponent(videoId)}` +
    `&urlAccess=normal&videos=auto&audios=auto`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'X-RapidAPI-Key': RAPIDAPI_KEY,
      'X-RapidAPI-Host': RAPIDAPI_HOST,
    },
  });

  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  console.log('Raw API response:', data ?? text);

  if (!response.ok) {
    const apiMsg = data && (data.message || data.msg || data.error);
    throw new Error(
      apiMsg || "We couldn't reach the video service. Please try again in a moment."
    );
  }

  if (!data || data.errorId !== 'Success') {
    throw new Error(
      "We couldn't get this video. It may be private, age‑restricted, or not available in your region."
    );
  }

  const title = data.title || 'YouTube Video';
  const thumbs = data.thumbnails || [];
  const thumbnail = thumbs.length
    ? thumbs[thumbs.length - 1].url
    : `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;

  // MP4 video-only streams, highest resolution first
  const videoItems = (data.videos && data.videos.items) || [];
  const formats = videoItems
    .filter((v) => v.url && v.extension === 'mp4')
    .map((v) => ({
      url: v.url,
      quality: v.quality || `${v.height || '?'}p`,
      type: 'MP4',
      size: v.sizeText || 'Unknown',
      height: v.height || 0,
      hasAudio: !!v.hasAudio, // will be false for this API
    }))
    .sort((a, b) => b.height - a.height);

  if (formats.length === 0) {
    throw new Error("No downloadable MP4 streams found for this video.");
  }

  const audio = pickAudio(data.audios && data.audios.items);

  return { title, thumbnail, formats, audioUrl: audio ? audio.url : null };
}