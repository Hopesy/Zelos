const {setTimeout: delay} = require('node:timers/promises');

// Electron 44 CopyFromSurface errors: retry only observations of an unavailable
// compositor image. Permission, navigation and other failures retain their cause.
const transient = new Set(['UnknownVizError', 'VizSentEmptyBitmap', 'Current display surface not available for capture']);
const attemptsLimit = 5;
async function captureImage(target, read, {signal, timeoutMs = 5000, label = '网页截图'} = {}) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const current = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  let attempts = 0, lastError, abort;
  const failure = (code, reason) => Object.assign(Error(`${label}：${reason}（${attempts} 次捕获${lastError ? '，' + lastError.message : ''}）`, {cause: lastError}), {code});
  const destroyed = () => controller.abort(failure('CAPTURE_TARGET_DESTROYED', '页面已关闭'));
  const check = () => { current.throwIfAborted(); if (target.isDestroyed()) { destroyed(); current.throwIfAborted(); } };
  const timer = setTimeout(() => controller.abort(failure('CAPTURE_TIMEOUT', '等待图像超时')), timeoutMs);
  target.once('destroyed', destroyed);
  const cancelled = new Promise((_, reject) => { abort = () => reject(current.reason); current.addEventListener('abort', abort, {once: true}); });
  try {
    return await Promise.race([cancelled, (async () => {
      for (attempts = 1; attempts <= attemptsLimit; attempts++) {
        check();
        let image, captureError;
        try { image = await read(); }
        catch (error) {
          check();
          if (!transient.has(error?.message)) throw error;
          captureError = error;
        }
        check();
        if (image && !image.isEmpty()) return image;
        lastError = captureError || Error('empty or missing native image');
        if (attempts === attemptsLimit) throw failure('CAPTURE_NOT_READY', '图像仍未就绪');
        target.invalidate();
        await delay(100 * attempts, undefined, {signal: current});
      }
    })()]);
  } finally {
    clearTimeout(timer); target.off('destroyed', destroyed); current.removeEventListener('abort', abort);
    // A timed-out native call can settle later; it must never start a late retry.
    controller.abort();
  }
}

function capturePage(contents, options) {
  return captureImage(contents, () => contents.capturePage(undefined, {stayHidden: true, stayAwake: true}), options);
}

function captureWindow(window, desktopCapturer, options) {
  const id = window.getMediaSourceId();
  return captureImage(window.webContents, async () => {
    const sources = await desktopCapturer.getSources({types: ['window'], thumbnailSize: {width: 1800, height: 1400}});
    return sources.find(source => source.id === id)?.thumbnail;
  }, {...options, label: 'Native window capture'});
}

module.exports = {capturePage, captureWindow};
