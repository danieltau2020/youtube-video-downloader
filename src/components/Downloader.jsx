import React, { useState } from 'react';
import { extractVideoId, getVideoDetails } from '../services/youtubeApi';
import './Downloader.css';

/* ---------- ffmpeg.wasm loader (lazy, cached) ---------- */
let ffmpegPromise = null;
function loadFFmpeg() {
  if (ffmpegPromise) return ffmpegPromise;
  ffmpegPromise = (async () => {
    if (!window.FFmpegWASM || !window.FFmpegUtil) {
      throw new Error('ffmpeg not available');
    }
    const { FFmpeg } = window.FFmpegWASM;
    const { toBlobURL } = window.FFmpegUtil;
    const ff = new FFmpeg();
    const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd';
    await ff.load({
      coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
      wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
    });
    return ff;
  })();
  return ffmpegPromise;
}

function sanitizeName(s) {
  if (!s) return '';
  return s.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** Fetch stream bytes through our same-origin proxy (googlevideo blocks CORS). */
async function fetchViaProxy(srcUrl) {
  const res = await fetch(`/download?url=${encodeURIComponent(srcUrl)}&name=raw.bin`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.hint || body.error || 'Stream fetch failed');
  }
  return res.blob();
}

function triggerBlobDownload(blob, fileName) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function Downloader() {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [status, setStatus] = useState('');
  const [videoData, setVideoData] = useState(null);
  const [busyIndex, setBusyIndex] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(''); setNotice(''); setStatus(''); setVideoData(null);
    const videoId = extractVideoId(url);
    if (!videoId) { setError('Please enter a valid YouTube URL'); return; }
    setLoading(true);
    try {
      const data = await getVideoDetails(videoId);
      setVideoData(data);
    } catch (err) {
      console.error('Fetch error:', err);
      setError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = async (format, index) => {
    if (!format || !format.url) {
      setError("Couldn't start this download. Please try another quality.");
      return;
    }
    setError(''); setNotice('');
    setBusyIndex(index);

    const fileName = `${sanitizeName(videoData?.title) || extractVideoId(url) || 'youtube-video'}.mp4`;

    try {
      // 1) Get video bytes (always) and audio bytes (if present) via proxy
      setStatus('Downloading video…');
      const videoBlob = await fetchViaProxy(format.url);

      let audioBlob = null;
      if (videoData.audioUrl) {
        setStatus('Downloading audio…');
        try { audioBlob = await fetchViaProxy(videoData.audioUrl); }
        catch { audioBlob = null; }
      }

      // 2) No audio track at all → just save the video
      if (!audioBlob) {
        setStatus('');
        triggerBlobDownload(videoBlob, fileName);
        setNotice('This video has no separate audio track, so it was saved as video-only.');
        return;
      }

      // 3) Mux video + audio losslessly with ffmpeg.wasm
      setStatus('Preparing ffmpeg…');
      const ff = await loadFFmpeg();
      setStatus('Merging video + audio…');

      await ff.writeFile('in.mp4', new Uint8Array(await videoBlob.arrayBuffer()));
      await ff.writeFile('in.m4a', new Uint8Array(await audioBlob.arrayBuffer()));
      await ff.exec([
        '-i', 'in.mp4',
        '-i', 'in.m4a',
        '-c', 'copy',
        '-movflags', '+faststart',
        'out.mp4',
      ]);
      const out = await ff.readFile('out.mp4');
      await ff.deleteFile('in.mp4');
      await ff.deleteFile('in.m4a');
      await ff.deleteFile('out.mp4');

      setStatus('');
      triggerBlobDownload(new Blob([out], { type: 'video/mp4' }), fileName);
    } catch (err) {
      console.error('Download error:', err);
      // Fallback: save video-only through the proxy link
      try {
        const a = document.createElement('a');
        a.href = `/download?url=${encodeURIComponent(format.url)}&name=${encodeURIComponent(fileName)}`;
        a.download = fileName;
        document.body.appendChild(a); a.click(); a.remove();
        setNotice('Couldn’t add audio automatically, so the video was saved without sound. Please try again.');
      } catch {
        setError(err.message || "Couldn't download this video. Please try again.");
      }
    } finally {
      setBusyIndex(null);
    }
  };

  const handleClear = () => { setUrl(''); setError(''); setNotice(''); setStatus(''); setVideoData(null); };

  return (
    <div className="downloader-card">
      <form onSubmit={handleSubmit} className="downloader-form">
        <label htmlFor="youtube-url" className="form-label">Paste YouTube Video URL</label>
        <div className="input-group">
          <div className="url-input-wrap">
            <input
              id="youtube-url" type="text" className="url-input"
              placeholder="https://www.youtube.com/watch?v=..."
              value={url} onChange={(e) => setUrl(e.target.value)}
              disabled={loading} autoComplete="off"
            />
            {url && !loading && (
              <button type="button" className="clear-btn" onClick={handleClear}
                aria-label="Clear input" title="Clear">✕</button>
            )}
          </div>
          <button type="submit" className="convert-btn" disabled={loading || !url.trim()}>
            {loading ? (<><span className="spinner" />Fetching...</>) : (
              <>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z" />
                </svg>
                Get Video
              </>
            )}
          </button>
        </div>

        {error && (
          <div className="error-message">
            <span className="error-icon">❌</span><span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="notice-message">
            <span className="notice-icon">ℹ️</span><span>{notice}</span>
          </div>
        )}

        {videoData && (
          <div className="result-card">
            <div className="video-preview">
              <img
                src={videoData.thumbnail} alt={videoData.title} className="video-thumbnail"
                onError={(e) => { e.target.src = `https://img.youtube.com/vi/${extractVideoId(url)}/hqdefault.jpg`; }}
              />
              <h3 className="video-title">{videoData.title}</h3>
              <p className="download-warning">⚠️ Download immediately — links expire quickly</p>
              {status && <p className="status-line">{status}</p>}
            </div>

            <div className="formats-section">
              <h4 className="formats-title">Select Quality to Download (audio auto‑merged):</h4>
              <div className="formats-grid">
                {videoData.formats.map((format, index) => (
                  <button
                    key={index} type="button" className="format-btn"
                    disabled={busyIndex !== null}
                    onClick={() => handleDownload(format, index)}
                  >
                    {busyIndex === index ? (
                      <span className="format-loading">Working…</span>
                    ) : (
                      <>
                        <span className="format-quality">{format.quality}</span>
                        <span className="format-type">{format.type}</span>
                        {format.size !== 'Unknown' && (
                          <span className="format-size">{format.size}</span>
                        )}
                      </>
                    )}
                  </button>
                ))}
              </div>
            </div>

            <button type="button" className="reset-btn" onClick={handleClear}>
              Download Another Video
            </button>
          </div>
        )}
      </form>

      <div className="features">
        <div className="feature"><div className="feature-icon">🎬</div><h4>HD Quality</h4><p>Up to 1080p resolution</p></div>
        <div className="feature"><div className="feature-icon">⚡</div><h4>Fast Processing</h4><p>Instant video links</p></div>
        <div className="feature"><div className="feature-icon">📱</div><h4>All Devices</h4><p>Works on mobile &amp; desktop</p></div>
      </div>
    </div>
  );
}

export default Downloader;