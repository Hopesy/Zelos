/** Sharing links must point at the configured public app, never a request Host. */
export function shareOrigin() {
  try {
    const url = new URL(process.env.PUBLIC_APP_URL || '');
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash
      || /^(localhost|127\.|\[|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}
