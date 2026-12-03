// Netlify Function: proxies a stream URL as a real video with a clean filename.
// - HEAD requests short-circuit (cheap proxy-availability check).
// - GET requests peek the first bytes to verify it's a real video (not an HTML error page),
//   then STREAM the rest (no full buffering, avoids timeouts).

const sanitize = (s) =>
  (s || 'video.mp4')
    .replace(/[\r\n\t"\\]/g, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 150) || 'video.mp4';

const isVideoSignature = (bytes) => {
  if (!bytes || bytes.length < 4) return false;
  // MP4: ASCII "ftyp" within the first 16 bytes
  for (let i = 0; i < Math.min(bytes.length - 3, 16); i++) {
    if (bytes[i] === 0x66 && bytes[i+1] === 0x74 && bytes[i+2] === 0x79 && bytes[i+3] === 0x70) return true;
  }
  // WebM: EBML header at offset 0
  return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
};

const concat = (a, b) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0); out.set(b, a.length);
  return out;
};

export default async (request) => {
  const { searchParams } = new URL(request.url);
  const src = searchParams.get('url');
  const rawName = searchParams.get('name');

  if (!src || !/^https?:\/\//i.test(src)) {
    return new Response('Missing or invalid "url" parameter', { status: 400 });
  }

  const name = sanitize(rawName);
  const asciiName = name.replace(/[^\x20-\x7E]/g, '');
  const isMp4 = /\.mp4$/i.test(name);
  const disposition =
    `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}`;

  // HEAD: used by the client to ask "is the proxy alive?" without downloading.
  // On Netlify this returns 200 + a video content-type. On Vite (no function)
  // the SPA fallback returns text/html, so the client knows to fall back.
  if (request.method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: {
        'Content-Type': isMp4 ? 'video/mp4' : 'video/webm',
        'Content-Disposition': disposition,
        'Access-Control-Allow-Origin': '*',
      },
    });
  }

  try {
    const upstream = await fetch(src, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://www.youtube.com/',
        'Origin': 'https://www.youtube.com',
      },
      redirect: 'follow',
    });

    if (!upstream.ok || !upstream.body) {
      return new Response(JSON.stringify({ error: 'Upstream fetch failed', status: upstream.status }),
        { status: 502, headers: { 'Content-Type': 'application/json' } });
    }

    // Peek the first bytes to confirm it's actually a video.
    const reader = upstream.body.getReader();
    let peek = new Uint8Array(0);
    while (peek.length < 16) {
      const { done, value } = await reader.read();
      if (done) break;
      peek = concat(peek, value);
    }

    if (!isVideoSignature(peek)) {
      const preview = new TextDecoder().decode(peek.slice(0, 160));
      return new Response(
        JSON.stringify({
          error: 'Download link returned invalid content',
          hint: 'The link may have expired. Please try again with a fresh video.',
          preview,
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Real video → stream it through (peeked bytes + the rest).
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue(peek);
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
          controller.close();
        } catch (e) {
          controller.error(e);
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': upstream.headers.get('Content-Type') || (isMp4 ? 'video/mp4' : 'video/webm'),
        'Content-Disposition': disposition,
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: 'Download proxy error', message: err.message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
};