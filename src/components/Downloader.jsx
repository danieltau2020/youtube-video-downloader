import React, { useState } from 'react';
import { extractVideoId, getVideoDetails } from '../services/youtubeApi';
import './Downloader.css';

function sanitizeName(s) {
  if (!s) return '';
  return s.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function Downloader() {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [videoData, setVideoData] = useState(null);
  const [downloadingIndex, setDownloadingIndex] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setVideoData(null);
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
    setError('');
    setNotice('');
    setDownloadingIndex(index);

    const ext = (format.type || 'mp4').toLowerCase();
    const fileName = `${sanitizeName(videoData?.title) || extractVideoId(url) || 'youtube-video'}.${ext}`;
    const proxyHref = `/download?url=${encodeURIComponent(format.url)}&name=${encodeURIComponent(fileName)}`;

    try {
      // Ask the proxy if it's alive. On Vite (no functions) this returns text/html,
      // so we know to fall back to the direct link instead of saving a fake file.
      const check = await fetch(proxyHref, { method: 'HEAD' });
      const ct = (check.headers.get('content-type') || '').toLowerCase();
      const proxyAlive = check.ok && !ct.includes('text/html');

      const a = document.createElement('a');
      if (proxyAlive) {
        a.href = proxyHref;          // clean filename via our own header
      } else {
        a.href = format.url;         // fallback: real video, source filename
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        setNotice(
          'Saved with the source filename. Run with "netlify dev" or deploy to Netlify ' +
          'to download with the clean title name.'
        );
      }
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      console.error('Download error:', err);
      setError(err.message || "Couldn't download this video. Please try again.");
    } finally {
      setDownloadingIndex(null);
    }
  };

  const handleClear = () => { setUrl(''); setError(''); setNotice(''); setVideoData(null); };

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
            </div>

            <div className="formats-section">
              <h4 className="formats-title">Select Quality to Download:</h4>
              <div className="formats-grid">
                {videoData.formats.map((format, index) => (
                  <button
                    key={index} type="button" className="format-btn"
                    disabled={downloadingIndex !== null}
                    onClick={() => handleDownload(format, index)}
                  >
                    {downloadingIndex === index ? (
                      <span className="format-loading">Preparing…</span>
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