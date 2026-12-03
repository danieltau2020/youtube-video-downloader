import React, { useState } from 'react';
import { extractVideoId, getVideoDetails } from '../services/youtubeApi';
import './Downloader.css';

function sanitizeName(s) {
  if (!s) return '';
  return s.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/* ffmpeg.wasm loader (cached across downloads) */
let ffmpegPromise = null;
function loadFFmpeg() {
  if (ffmpegPromise) return ffmpegPromise;
  ffmpegPromise = (async () => {
    if (!window.FFmpegWASM || !window.FFmpegUtil) throw new Error('tool not ready');
    const { FFmpeg } = window.FFmpegWASM;
    const { toBlobURL } = window.FFmpegUtil;
    const ff = new FFmpeg();
    const base = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd';
    await ff.load({
      coreURL: await toBlobURL(`${base}/ffmpeg-core.js`, 'text/javascript'),
      wasmURL: await toBlobURL(`${base}/ffmpeg-core.wasm`, 'application/wasm'),
    });
    return ff;
  })();
  return ffmpegPromise;
}

/* Fetch a googlevideo stream through our same-origin proxy (no CORS). */
async function fetchViaProxy(srcUrl) {
  const res = await fetch(`/download?url=${encodeURIComponent(srcUrl)}&name=raw.bin`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.hint || body.error || 'stream fetch failed');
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
    if (!videoId) { setError("That doesn't look like a YouTube link. Please paste a full video URL."); return; }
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
    if (!format || !format.url) { setError("We couldn't start this download. Please try again."); return; }
    setError(''); setNotice(''); setBusyIndex(index);

    const fileName = `${sanitizeName(videoData?.title) || extractVideoId(url) || 'youtube-video'}.mp4`;

    try {
      setStatus('Getting your video…');
      const videoBlob = await fetchViaProxy(format.url);

      let audioBlob = null;
      if (videoData.audioUrl) {
        setStatus('Getting the sound…');
        try { audioBlob = await fetchViaProxy(videoData.audioUrl); } catch { audioBlob = null; }
      }

      if (!audioBlob) {
        setStatus('');
        triggerBlobDownload(videoBlob, fileName);
        setNotice("We couldn't add the sound this time, so the video was saved without it. Please try again.");
        return;
      }

      setStatus('Putting it together…');
      const ff = await loadFFmpeg();
      const aExt = videoData.audioExt || 'm4a';
      await ff.writeFile('in.mp4', new Uint8Array(await videoBlob.arrayBuffer()));
      await ff.writeFile('in.' + aExt, new Uint8Array(await audioBlob.arrayBuffer()));

      // AAC (m4a) copies straight in; Opus (weba) must be re-encoded to AAC for MP4.
      const args = aExt === 'weba'
        ? ['-i', 'in.mp4', '-i', 'in.weba', '-c:v', 'copy', '-c:a', 'aac', '-movflags', '+faststart', 'out.mp4']
        : ['-i', 'in.mp4', '-i', 'in.m4a', '-c', 'copy', '-movflags', '+faststart', 'out.mp4'];

      await ff.exec(args);
      const out = await ff.readFile('out.mp4');
      await ff.deleteFile('in.mp4');
      await ff.deleteFile('in.' + aExt);
      await ff.deleteFile('out.mp4');

      setStatus('');
      triggerBlobDownload(new Blob([out], { type: 'video/mp4' }), fileName);
    } catch (err) {
      console.error('Download error:', err);
      setStatus('');
      setError("We couldn't finish this download. It may be too large — please try a smaller size.");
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
            {loading ? (<><span className="spinner" />Loading...</>) : (
              <>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z" />
                </svg>
                Get Video
              </>
            )}
          </button>
        </div>

        {error && <div className="error-message"><span className="error-icon">❌</span><span>{error}</span></div>}
        {notice && <div className="notice-message"><span className="notice-icon">ℹ️</span><span>{notice}</span></div>}

        {videoData && (
          <div className="result-card">
            <div className="video-preview">
              <img
                src={videoData.thumbnail} alt={videoData.title} className="video-thumbnail"
                onError={(e) => { e.target.src = `https://img.youtube.com/vi/${extractVideoId(url)}/hqdefault.jpg`; }}
              />
              <h3 className="video-title">{videoData.title}</h3>
              <p className="download-warning">👉 Download right away — these links expire quickly.</p>
              {status && <p className="status-line">{status}</p>}
            </div>

            <div className="formats-section">
              <h4 className="formats-title">Choose a size to download (sound added automatically):</h4>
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
                        {format.size !== 'Unknown' && <span className="format-size">{format.size}</span>}
                      </>
                    )}
                  </button>
                ))}
              </div>
              <p className="size-hint">💡 720p is the most reliable size on free hosting.</p>
            </div>

            <button type="button" className="reset-btn" onClick={handleClear}>Download Another Video</button>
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