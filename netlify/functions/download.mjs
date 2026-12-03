// Streams a video/audio part through our own origin so the browser can
// save it with the real title as the filename. On any problem we return a
// plain, friendly page (never a raw error code).

const sanitize = (s) =>
  (s || 'video.mp4')
    .replace(/[\r\n\t"\\]/g, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 150) || 'video.mp4';

const isVideoSignature = (bytes) => {
  if (!bytes || bytes.length < 4) return false;
  for (let i = 0; i < Math.min(bytes.length - 3, 16); i++) {
    if (bytes[i] === 0x66 && bytes[i+1] === 0x74 && bytes[i+2] === 0x79 && bytes[i+3] === 0x70) return true; // ftyp
  }
  return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3; // EBML
};

const concat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a, 0); o.set(b, a.length); return o; };

const friendlyPage = (message) =>
  new Response(
    `<!doctype html><html><head><meta charset="utf-8"><title>Download</title>` +
    `<style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f3f4f6;color:#1f2937}` +
    `.box{max-width:420px;padding:2rem;text-align:center;background:#fff;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.08)}` +
    `.box h2{margin:0 0 .6rem;font-size:1.2rem}.box p{margin:0;color:#4b5563;line-height:1.5}</style></head>` +
    `<body><div class="box"><h2>😕 ${message}</h2><p>Please try again in a moment, or pick a smaller size.</p></div></body></html>`,
    { status: 502, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );

export default async (request) => {
  const { searchParams } = new URL(request.url);
  const src = searchParams.get('url');
  const rawName = searchParams.get('name');

  if (!src || !/^https?:\/\//i.test(src)) {
    return friendlyPage("This download couldn't start.");
  }

  const name = sanitize(rawName);
  const asciiName = name.replace(/[^\x20-\x7E]/g, '');
  const disposition = `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}`;

  // Cheap "is the helper alive?" check used by the app.
  if (request.method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: { 'Content-Type': 'video/mp4', 'Content-Disposition': disposition, 'Access-Control-Allow-Origin': '*' },
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 24000); // stay under the function limit

  try {
    const upstream = await fetch(src, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://www.youtube.com/', 'Origin': 'https://www.youtube.com' },
      redirect: 'follow',
    });

    if (!upstream.ok || !upstream.body) return friendlyPage("This video isn't available to download right now.");

    const reader = upstream.body.getReader();
    let peek = new Uint8Array(0);
    while (peek.length < 16) {
      const { done, value } = await reader.read();
      if (done) break;
      peek = concat(peek, value);
    }
    if (!isVideoSignature(peek)) return friendlyPage("We couldn't get a clean copy of this video.");

    const stream = new ReadableStream({
      async start(c) {
        c.enqueue(peek);
        try { for (;;) { const { done, value } = await reader.read(); if (done) break; c.enqueue(value); } c.close(); }
        catch (e) { c.error(e); }
        finally { clearTimeout(timer); }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': upstream.headers.get('Content-Type') || 'video/mp4',
        'Content-Disposition': disposition,
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return friendlyPage("This download took too long. Please try a smaller size.");
  } finally {
    clearTimeout(timer);
  }
};