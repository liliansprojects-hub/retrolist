// resize helper, used ONLY for the cloud backup copy of a photo (the original stays on the device at full quality, see
// mediaStore.js). the cloud server accepts ~6 MB per request, so the uploaded copy is capped to MAX_EDGE px on the
// longest side and re-encoded as JPEG (~200-400 KB).
export const MAX_EDGE = 1600;
export const QUALITY = 0.82;
const SMALL_ENOUGH = 350000; // characters; a photo already under this and within MAX_EDGE is left alone
const HUGE = 500000;         // stored photos bigger than this get shrunk by the one-time cleanup

export function compressImage(src, maxEdge = MAX_EDGE, quality = QUALITY) {
  return new Promise((resolve) => {
    if (typeof src !== 'string' || !/^data:image\/(jpeg|jpg|png|webp)/i.test(src)) return resolve(src);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) return resolve(src);
        const k = Math.min(1, maxEdge / Math.max(w, h));
        if (k === 1 && src.length < SMALL_ENOUGH) return resolve(src);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w * k));
        c.height = Math.max(1, Math.round(h * k));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; // transparent PNGs become white instead of black when saved as JPEG
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const out = c.toDataURL('image/jpeg', quality);
        resolve(out && out.length < src.length ? out : src);
      } catch (e) { resolve(src); }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}
