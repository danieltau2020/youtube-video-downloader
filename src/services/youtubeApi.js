/**
 * YouTube Video Downloader API Service
 * API: youtube-media-downloader.p.rapidapi.com
 * 
 * Tries multiple endpoint variations to find the correct one.
 */

const RAPIDAPI_KEY = import.meta.env.VITE_RAPIDAPI_KEY;
const RAPIDAPI_HOST = 'youtube-media-downloader.p.rapidapi.com';

const ITAG_MAP = {
  18:  { res: '360p', container: 'MP4' },
  22:  { res: '720p', container: 'MP4' },
  37:  { res: '1080p', container: 'MP4' },
  43:  { res: '360p', container: 'WEBM' },
  44:  { res: '720p', container: 'WEBM' },
  45:  { res: '1080p', container: 'WEBM' },
};

export function extractVideoId(url) {
  if (!url) return null;
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const p of patterns) {
    const m = url.match(p);
    if (m) return m[1];
  }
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

async function tryEndpoint(path, params) {
  const url = new URL(`https://${RAPIDAPI_HOST}${path}`);
  Object.entries(params).forEach(([key, value]) => {
    url.searchParams.append(key, value);
  });

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'X-RapidAPI-Key': RAPIDAPI_KEY,
      'X-RapidAPI-Host': RAPIDAPI_HOST,
    },
  });

  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }

  return { ok: response.ok, status: response.status, data, text };
}

export async function getVideoDetails(videoId) {
  if (!RAPIDAPI_KEY) {
    throw new Error("API key missing. Set VITE_RAPIDAPI_KEY in your .env file.");
  }

  // Try multiple endpoint variations
  const attempts = [
    { path: '/v2/video/details', params: { id: videoId } },
    { path: '/video/details', params: { id: videoId } },
    { path: '/v2/video/details', params: { videoId } },
    { path: '/video/details', params: { videoId } },
    { path: '/video', params: { id: videoId } },
  ];

  let lastError = null;
  for (const attempt of attempts) {
    try {
      const res = await tryEndpoint(attempt.path, attempt.params);
      
      if (!res.ok) {
        lastError = res.data?.message || res.data?.msg || res.text || `Status ${res.status}`;
        continue;
      }

      // Validate response structure
      const contents = res.data?.contents || res.data;
      if (!contents) continue;

      const videoDetails = contents.videoDetails || {};
      const streamingData = contents.streamingData || {};

      const title = videoDetails.title || 'YouTube Video';
      const thumbnails = videoDetails.thumbnail?.thumbnails || [];
      const thumbnail = thumbnails.length > 0 
        ? thumbnails[thumbnails.length - 1].url 
        : `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;

      const rawFormats = streamingData.formats || [];
      const formats = rawFormats
        .filter(f => f.url && f.mimeType && f.mimeType.includes('video/mp4'))
        .map(f => {
          const itag = f.itag;
          const meta = ITAG_MAP[itag] || {};
          return {
            url: f.url,
            quality: f.qualityLabel || meta.res || 'HD',
            type: meta.container || 'MP4',
            size: bytesToSize(f.contentLength),
            hasAudio: true,
            height: f.height || 0,
          };
        })
        .sort((a, b) => b.height - a.height);

      if (formats.length > 0) {
        return { title, thumbnail, formats };
      }
    } catch (err) {
      lastError = err.message;
      continue;
    }
  }

  throw new Error(
    lastError 
      ? `API error: ${lastError}. Check your RapidAPI subscription and try again.`
      : 'No valid response from API. The video may be private or age-restricted.'
  );
}