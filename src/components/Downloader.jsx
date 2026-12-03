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
  const [videoData, setVideoData] = useState(null);
  const [busyIndex, setBusyIndex] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setVideoData(null);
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

  const handleDownload = (format, index) => {
    if (!format || !format.url) { setError("We couldn't start this download. Please try again."); return; }
    setError('');
    setBusyIndex(index);

    const ext = (format.type || 'mp4').toLowerCase();
    const fileName = `${sanitizeName(videoData?.title) || extractVideoId(url) || 'youtube-video'}.${ext}`;
    const href = `/download?url=${encodeURIComponent(format.url)}&name=${encodeURIComponent(fileName)}`;

    try {
      const a = document.createElement('a');
      a.href = href;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setError(err.message || "We couldn't finish this download. Please try again.");
    } finally {
      setBusyIndex(null);
    }
  };

  const handleClear = () => { setUrl(''); setError(''); setVideoData(null); };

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

        {error && (
          <div className="error-message">
            <span className="error-icon">❌</span><span>{error}</span>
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
              <p className="download-warning">👉 Please download right away — these links stop working after a short while.</p>
            </div>

            <div className="formats-section">
              <h4 className="formats-title">Choose a size to download:</h4>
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
            </div>

            <button type="button" className="reset-btn" onClick={handleClear}>
              Download Another Video
            </button>
          </div>
        )}
      </form>

      <div className="features">
        <div className="feature">
          <div className="feature-icon">🎬</div>
          <h4>Good Quality</h4>
          <p>Up to 720p resolution with sound</p>
        </div>
        <div className="feature">
          <div className="feature-icon">⚡</div>
          <h4>Fast Processing</h4>
          <p>Instant video links</p>
        </div>
        <div className="feature">
          <div className="feature-icon">📱</div>
          <h4>All Devices</h4>
          <p>Works on mobile &amp; desktop</p>
        </div>
      </div>
    </div>
  );
}

export default Downloader;