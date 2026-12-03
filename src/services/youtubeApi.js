/**
 * YouTube Video Downloader API Service
 * API: youtube-media-downloader.p.rapidapi.com
 * Endpoint: /v2/video/details?id={videoId}
 * 
 * This API returns raw YouTube streaming data, which often includes 
 * 720p combined (video+audio) streams.
 */

const RAPIDAPI_KEY = import.meta.env.VITE_RAPIDAPI_KEY;
const RAPIDAPI_HOST = 'youtube-media-downloader.p.rapidapi.com';

// Map common YouTube itags to human-readable qualities
const ITAG_MAP = {
  18:  { res: '360p', container: 'MP4' },
  22:  { res: '720p', container: 'MP4' }, // The holy grail: HD with audio!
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

export async function getVideoDetails(videoId) {
  if (!RAPIDAPI_KEY) {
    throw new Error("API key missing. Set VITE_RAPIDAPI_KEY in your .env file.");
  }

  // 1. Fetch video details from the new API
  const url = `https://${RAPIDAPI_HOST}/v2/video/details?id=${encodeURIComponent(videoId)}`;
  
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'X-RapidAPI-Key': RAPIDAPI_KEY,
      'X-RapidAPI-Host': RAPIDAPI_HOST,
    },
  });

  if (!response.ok) {
    throw new Error(`API request failed (${response.status}). Check your RapidAPI subscription.`);
  }

  const data = await response.json();
  console.log('API Response:', data);

  // 2. Validate response structure
  if (data.status !== 'ok' || !data.contents) {
    throw new Error("Invalid response from API. The video might be private or age-restricted.");
  }

  const contents = data.contents;
  const videoDetails = contents.videoDetails || {};
  const streamingData = contents.streamingData || {};

  // 3. Extract Metadata
  const title = videoDetails.title || 'YouTube Video';
  const thumbnails = videoDetails.thumbnail?.thumbnails || [];
  const thumbnail = thumbnails.length > 0 
    ? thumbnails[thumbnails.length - 1].url 
    : `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;

  // 4. Extract Formats (Prioritize 'formats' which are muxed video+audio)
  // 'adaptiveFormats' are separate video/audio, which we can't easily merge on a static site.
  const rawFormats = streamingData.formats || [];

  const formats = rawFormats
    .filter(f => {
      // Only keep MP4 streams (best compatibility) that have a URL
      return f.url && f.mimeType && f.mimeType.includes('video/mp4');
    })
    .map(f => {
      const itag = f.itag;
      const meta = ITAG_MAP[itag] || {};
      
      return {
        url: f.url,
        // Use qualityLabel (e.g. "720p") if available, else fallback to itag map
        quality: f.qualityLabel || meta.res || 'HD',
        type: meta.container || 'MP4',
        size: bytesToSize(f.contentLength),
        hasAudio: true, // 'formats' array always contains audio
        height: f.height || 0,
      };
    })
    // Sort by resolution (highest first) so 720p appears at the top
    .sort((a, b) => b.height - a.height);

  if (formats.length === 0) {
    throw new Error("No downloadable MP4 streams found. This video may only be available in WebM or requires premium.");
  }

  return { title, thumbnail, formats };
}