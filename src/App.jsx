import React from 'react';
import Downloader from './components/Downloader';
import './App.css';

function App() {
  return (
    <div className="app">
      <header className="app-header">
        <div className="logo">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none">
            <path
              d="M23 7s-.2-1.4-.8-2c-.8-.9-1.6-.9-2-1C17.3 3.7 12 3.7 12 3.7s-5.3 0-8.2.3c-.4.1-1.2.1-2 1C1.2 5.6 1 7 1 7S.8 8.9.8 10.8v1.8C.8 14.5 1 16.4 1 16.4s.2 1.4.8 2c.8.9 1.8.9 2.3 1 1.6.2 7.9.3 7.9.3s5.3 0 8.2-.3c.4-.1 1.2-.1 2-1 .6-.6.8-2 .8-2s.2-1.9.2-3.8v-1.8C23.2 8.9 23 7 23 7z"
              fill="#FF0000"
            />
            <path d="M9.8 15.3V8.7l6 3.3-6 3.3z" fill="#FFF" />
          </svg>
          <h1>YouTube Video Downloader</h1>
        </div>
        <p className="tagline">Download videos in MP4 format with sound</p>
      </header>

      <main className="app-main">
        <Downloader />
      </main>

      <footer className="app-footer">
        <p>
          ⚠️ Respect copyright and YouTube's Terms of Service.
        </p>
      </footer>
    </div>
  );
}

export default App;