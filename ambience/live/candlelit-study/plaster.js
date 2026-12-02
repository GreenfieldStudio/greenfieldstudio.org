// The study wall's photographic plaster map (WR-1552): one CC0 photograph set from Poly Haven (LICENSES.md), packed by
// tools/plaster_map.py into textures/plaster_wall.jpg (R, G = surface normal x, y; B = tone detail). The file is not in
// git. Without it, with a file of the wrong size, or on a device with too few texture units, the wall is drawn
// procedurally, exactly as before.
export const PLASTER_URL = 'textures/plaster_wall.jpg';
export const PLASTER_UNIT = 8;   // composite units 0-7 hold the exterior, the drop heights and the six prop sprites

export const plasterSupported = (gl) => gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) > PLASTER_UNIT;

// The composite shader with or without the map's sampler (a ninth sampler would not link on an 8-unit device).
export const withPlaster = (fsSrc, on) => (on ? '#define PLASTER_MAP\n' + fsSrc : fsSrc);

const isPot = (n) => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;

// Runs fn once the page has loaded, so the map is not part of the page weight at load (the website's 300 KB rule).
export function afterLoad(fn, doc = globalThis.document, win = globalThis) {
  if (!doc || doc.readyState === 'complete') fn();
  else win.addEventListener('load', fn, { once: true });
}

// Returns { tex, ready, error } at once; ready turns true when the image is on the GPU. Until then, and after any
// failure, the caller draws without the map.
export function loadPlaster(gl, url, { Img = globalThis.Image, defer = afterLoad } = {}) {
  const state = { tex: gl.createTexture(), ready: false, error: null, disposed: false };
  gl.bindTexture(gl.TEXTURE_2D, state.tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
  const img = new Img();
  img.onload = () => {
    // After a context loss the scene is rebuilt without dispose(): this texture is dead, binding it fails, and the upload
    // would land on whichever texture is bound now.
    if (state.disposed || !gl.isTexture(state.tex)) return;
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    // WebGL1 repeats and mipmaps power-of-two textures only; anything else would sample black.
    if (!isPot(w) || !isPot(h)) { state.error = `${url}: ${w}x${h} is not a power of two`; return; }
    gl.bindTexture(gl.TEXTURE_2D, state.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);   // data, not a picture
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    state.ready = true;
  };
  img.onerror = () => { state.error = `${url}: not loaded`; };
  defer(() => { if (!state.disposed) img.src = url; });
  return state;
}
