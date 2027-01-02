import { nightStack } from '../kern/nachtfoto.mjs';
import { cameraCrop } from '../himmel/kamera.mjs';

const VIDEO_SAMPLE = `
  uniform sampler2D image;
  uniform vec2 crop;
  varying vec2 uv;
  vec2 videoPoint() { return vec2(0.5) + (vec2(uv.x, 1.0 - uv.y) - 0.5) * crop; }
`;
const LUMA = 'vec3(0.299, 0.587, 0.114)';
const DETECT = `
  ${VIDEO_SAMPLE}
  uniform vec2 pixel;
  uniform vec2 ring;
  float luma(vec2 p) { return dot(texture2D(image, p).rgb, ${LUMA}); }
  void main() {
    vec2 p = videoPoint();
    float peak = 0.0;
    for (int y = -1; y <= 1; y++)
      for (int x = -1; x <= 1; x++)
        peak = max(peak, luma(p + vec2(float(x), float(y)) * pixel));
    if (peak < 8.0 / 255.0) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    float background = (
      luma(p + vec2(ring.x, 0.0)) + luma(p - vec2(ring.x, 0.0)) +
      luma(p + vec2(0.0, ring.y)) + luma(p - vec2(0.0, ring.y)) +
      luma(p + ring * 0.7071) + luma(p - ring * 0.7071) +
      luma(p + vec2(ring.x, -ring.y) * 0.7071) + luma(p - vec2(ring.x, -ring.y) * 0.7071)
    ) * 0.125;
    float contrast = peak - background - 8.0 / 255.0;
    float star = contrast >= 0.0 ? min(1.0, 0.62 + contrast * 5.0) : 0.0;
    gl_FragColor = vec4(star, 0.0, 0.0, 1.0);
  }
`;
function webglVideo(canvas) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false });
  if (!gl) return null;
  const vertex = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(vertex, `
    attribute vec2 point;
    varying vec2 uv;
    void main() {
      uv = point * 0.5 + 0.5;
      gl_Position = vec4(point, 0.0, 1.0);
    }`);
  gl.compileShader(vertex);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  function program(code, names) {
    const shader = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(shader, 'precision highp float;\n' + code);
    gl.compileShader(shader);
    const handle = gl.createProgram();
    gl.attachShader(handle, vertex);
    gl.attachShader(handle, shader);
    gl.linkProgram(handle);
    gl.deleteShader(shader);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) return null;
    return {
      handle, point: gl.getAttribLocation(handle, 'point'),
      uniform: Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(handle, name)])),
    };
  }
  const detect = program(DETECT, ['crop', 'pixel', 'ring']);
  // Pack four horizontal radii in one pass so the vertical pass can approximate
  // a soft disk with the same number of texture reads as the square footprint.
  const spread = program(`
    varying vec2 uv;
    uniform sampler2D stars;
    uniform vec2 stepSize;
    void main() {
      vec4 rows = vec4(0.0);
      for (int i = -4; i <= 4; i++) {
        float distance = abs(float(i));
        float peak = texture2D(stars, uv + float(i) * stepSize).r;
        rows = max(rows, peak * clamp(vec4(4.5, 3.8, 2.8, 1.8) - distance, 0.0, 1.0));
      }
      gl_FragColor = rows;
    }
  `, ['stepSize']);
  const display = program(VIDEO_SAMPLE + `
    uniform sampler2D stars;
    uniform vec2 stepSize;
    uniform float nightGain;
    uniform bool enhance;
    float disk() {
      float peak = 0.0;
      for (int i = -4; i <= 4; i++) {
        float distance = abs(float(i));
        vec4 row = texture2D(stars, uv + float(i) * stepSize);
        float value = distance < 2.0 ? row.r : distance < 3.0 ? row.g : distance < 4.0 ? row.b : row.a;
        peak = max(peak, value * min(1.0, 4.5 - distance));
      }
      return peak;
    }
    void main() {
      vec3 rgb = texture2D(image, videoPoint()).rgb;
      float star = enhance ? disk() : 0.0;
      if (nightGain < 0.0) rgb = max(rgb, vec3(star));
      else {
        float red = max(dot(rgb, ${LUMA}) * nightGain, star * min(1.0, 0.45 + nightGain * 0.85));
        rgb = vec3(red, 0.0, 0.0);
      }
      gl_FragColor = vec4(rgb, 1.0);
    }
  `, ['crop', 'stepSize', 'stars', 'nightGain', 'enhance']);
  gl.deleteShader(vertex);
  if (!detect || !spread || !display) return null;

  function texture() {
    const handle = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, handle);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return handle;
  }
  function layer() {
    const image = texture();
    const target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, image, 0);
    return { image, target };
  }
  const videoTexture = texture();
  const peaks = layer(), expanded = layer();
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  let width = 0, height = 0;
  let previousCrop;

  function use(shader, target) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.useProgram(shader.handle);
    gl.enableVertexAttribArray(shader.point);
    gl.vertexAttribPointer(shader.point, 2, gl.FLOAT, false, 0, 0);
    return shader.uniform;
  }

  return (source, gain, upload, enhance, crop, videoWidth, videoHeight, cssWidth, cssHeight) => {
    if (gl.isContextLost()) return false;
    gl.activeTexture(gl.TEXTURE0);
    const resized = width !== canvas.width || height !== canvas.height;
    if (resized) {
      width = canvas.width;
      height = canvas.height;
      for (const { image } of [peaks, expanded]) {
        gl.bindTexture(gl.TEXTURE_2D, image);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, videoTexture);
    try {
      if (upload) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch {
      return false;
    }
    gl.viewport(0, 0, width, height);
    const cx = crop.width / videoWidth, cy = crop.height / videoHeight;
    if (enhance && (upload || resized || previousCrop?.[0] !== cx || previousCrop?.[1] !== cy)) {
      const probe = use(detect, peaks.target);
      const radius = 8 * Math.max(videoWidth, videoHeight) / 1920;
      gl.uniform2f(probe.crop, cx, cy);
      gl.uniform2f(probe.pixel, 1 / videoWidth, 1 / videoHeight);
      gl.uniform2f(probe.ring, radius / videoWidth, radius / videoHeight);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      const row = use(spread, expanded.target);
      gl.bindTexture(gl.TEXTURE_2D, peaks.image);
      gl.uniform2f(row.stepSize, .65 / cssWidth, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      previousCrop = [cx, cy];
    }

    const output = use(display, null);
    gl.bindTexture(gl.TEXTURE_2D, videoTexture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, expanded.image);
    gl.uniform1i(output.stars, 1);
    gl.uniform1i(output.enhance, enhance);
    gl.uniform1f(output.nightGain, gain);
    gl.uniform2f(output.crop, cx, cy);
    gl.uniform2f(output.stepSize, 0, .65 / cssHeight);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  };
}

function paintPixels(canvas, source, gain, crop, glow) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  const { width, height } = canvas;
  ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  if (gain < 0 && !glow) return;
  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;
  if (gain >= 0 || glow) {
    const luma = new Uint8Array(width * height);
    for (let i = 0; i < luma.length; i++) {
      const p = i * 4;
      luma[i] = .299 * data[p] + .587 * data[p + 1] + .114 * data[p + 2];
      if (gain < 0) continue;
      data[p] = gain * luma[i];
      data[p + 1] = data[p + 2] = 0;
    }
    if (glow) {
      const r = Math.max(2, Math.round(glow.sample));
      const d = Math.max(1, Math.round(r * .707));
      const offsets = [r, -r, r * width, -r * width,
        d * width + d, d * width - d, -d * width + d, -d * width - d];
      const half = Math.max(1, Math.ceil(glow.half));
      for (let y = r; y < height - r; y++) {
        for (let x = r; x < width - r; x++) {
          const i = y * width + x;
          const peak = Math.max(luma[i], luma[i-width-1], luma[i-width], luma[i-width+1],
            luma[i-1], luma[i+1], luma[i+width-1], luma[i+width], luma[i+width+1]);
          if (peak < 8) continue;
          let background = 0;
          for (const offset of offsets) background += luma[i + offset];
          const contrast = peak - background / 8 - 8;
          if (contrast < 0) continue;
          const level = Math.min(255, 158 + 5 * contrast);
          for (let dy = -half; dy <= half; dy++) {
            for (let dx = -half; dx <= half; dx++) {
              if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
              const strength = level * Math.max(0, Math.min(1, half + .3 - Math.hypot(dx, dy)));
              const p = (i + dy * width + dx) * 4;
              if (gain >= 0) data[p] = Math.max(data[p], strength * Math.min(1, .45 + gain * .85));
              else for (let c = 0; c < 3; c++) data[p+c] = Math.max(data[p+c], strength);
            }
          }
        }
      }
    }
  }
  ctx.putImageData(image, 0, 0);
}
function size(canvas, width, height) {
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    return true;
  }
  return false;
}

export function createCameraFeed({ surface, fallback, onChange, onPhoto, onInventory }) {
  // Only painted canvases are displayed. The source video never enters the DOM.
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  let drawGl;
  let initialized = false;
  let stream;
  let revision = 0;
  let pending = false;
  let live = false;
  let frameId;
  let lastFrame = -1;
  let width = 0;
  let height = 0;
  let gain = -1;
  let constrained = false;
  let lastPaint = -Infinity;
  let lastMapFrame = 0;
  let mapDuration = 0;
  let mapFrames = 0;
  let exposure;
  let snapshot;
  let lightCapture;
  let photo;
  let message = '';
  let view = { width: 1, height: 1, ratio: 1, zoom: 1 };
  let requestedWidth = 1920;
  let applyingConstraints = false;

  let inputs;
  function describeTrack() {
    const track = stream?.getVideoTracks()[0];
    if (!track) return;
    let settings, limits;
    try { settings = track.getSettings?.(); } catch {}
    try { limits = track.getCapabilities?.(); } catch {}
    onInventory?.(inputs, limits ?? {}, settings ?? {});
  }

  async function inventory(attempt) {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (attempt !== revision) return;
      inputs = devices.filter(device => device.kind === 'videoinput');
    } catch { /* The active track may still expose its capabilities. */ }
    if (attempt === revision) describeTrack();
  }

  async function updateTrackConstraints() {
    const idealWidth = view.zoom < 2 ? 1920 : constrained ? 2560 : 4096;
    const track = stream?.getVideoTracks()[0];
    if (!track?.applyConstraints || applyingConstraints || idealWidth === requestedWidth) return;
    const attempt = revision;
    requestedWidth = idealWidth;
    applyingConstraints = true;
    try {
      await track.applyConstraints({
        width: { ideal: idealWidth }, height: { ideal: idealWidth === 1920 ? 1080 : idealWidth * .75 },
      });
    } catch {
      // If the device rejects the request, keep the current track and preview.
    } finally {
      if (attempt === revision) {
        applyingConstraints = false;
        describeTrack();
        void updateTrackConstraints();
      }
    }
  }

  function noteMapFrame(now) {
    if (!live || photo || constrained) return;
    const elapsed = now - lastMapFrame;
    lastMapFrame = now;
    // Ignore pauses in following. A continuously rendered second also measures
    // GPU contention that can be invisible in the synchronous draw call.
    if (elapsed <= 0 || elapsed > 90) {
      mapDuration = mapFrames = 0;
      return;
    }
    mapDuration += elapsed;
    mapFrames++;
    if (mapDuration < 900) return;
    constrained = mapDuration / mapFrames > 18.5;
    mapDuration = mapFrames = 0;
    if (constrained) void updateTrackConstraints();
  }

  function stop(reason = '', notify = true) {
    revision++;
    pending = live = false;
    applyingConstraints = constrained = false;
    requestedWidth = 1920;
    view = { ...view, zoom: 1 };
    mapDuration = mapFrames = lastMapFrame = 0;
    lastPaint = -Infinity;
    message = reason;
    surface.hidden = fallback.hidden = true;
    if (frameId !== undefined) {
      if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(frameId);
      else cancelAnimationFrame(frameId);
      frameId = undefined;
    }
    if (exposure) clearTimeout(exposure.timeout);
    cancelLightCapture();
    exposure = photo = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = inputs = snapshot = undefined;
    video.pause();
    video.srcObject = null;
    if (notify) onChange();
  }

  function draw(source, upload) {
    if (!initialized) {
      drawGl = webglVideo(surface);
      initialized = true;
    }
    const crop = cameraCrop(width, height, view.width, view.height, view.zoom);
    const budget = constrained ? 400000 : 1000000;
    const ratio = Math.min(view.ratio, 2, Math.sqrt(budget / (view.width * view.height)));
    size(surface, Math.max(1, Math.round(view.width * ratio)), Math.max(1, Math.round(view.height * ratio)));
    if (drawGl?.(source, gain, upload, !photo, crop, width, height, view.width, view.height)) {
      surface.hidden = false;
      fallback.hidden = true;
    } else {
      const scale = Math.min(1, 480 / Math.max(view.width, view.height));
      size(fallback, Math.max(1, Math.round(view.width * scale)), Math.max(1, Math.round(view.height * scale)));
      const sample = 8 * Math.max(width, height) / 1920 * fallback.width / crop.width;
      paintPixels(fallback, source, gain, crop, photo ? null : { sample, half: 2 * scale });
      fallback.hidden = false;
      surface.hidden = true;
    }
  }

  function addExposureFrame() {
    if (!exposure || exposure.canvas.width !== width || exposure.canvas.height !== height) return;
    exposure.ctx.globalAlpha = 1 / ++exposure.frames;
    exposure.ctx.drawImage(video, 0, 0, width, height);
  }

  function cancelLightCapture() {
    if (lightCapture) clearTimeout(lightCapture.timer);
    lightCapture = undefined;
  }

  function captureLight(onComplete, onFrame) {
    if (!live || photo || exposure || lightCapture) return false;
    const scale = Math.min(1, 1920 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    size(canvas, Math.round(width * scale), Math.round(height * scale));
    const capture = {
      canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }),
      sum: new Float32Array(canvas.width * canvas.height), count: 0,
      sourceWidth: width, sourceHeight: height, last: -Infinity, onComplete, onFrame,
    };
    lightCapture = capture;
    capture.timer = setTimeout(() => {
      cancelLightCapture();
      onComplete(capture.count >= 3 ? {
        sum: capture.sum, count: capture.count, width: canvas.width, height: canvas.height,
      } : null);
    }, 3000);
    return true;
  }

  function addLightFrame(now, metadata) {
    const capture = lightCapture;
    if (!capture || now - capture.last < 100) return;
    if (width !== capture.sourceWidth || height !== capture.sourceHeight) {
      cancelLightCapture();
      capture.onComplete(null);
      return;
    }
    capture.last = now;
    const { canvas, ctx, sum } = capture;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0, p = 0; i < sum.length; i++, p += 4) {
      sum[i] += .299 * data[p] + .587 * data[p + 1] + .114 * data[p + 2];
    }
    capture.count++;
    capture.onFrame?.(now, metadata);
  }

  // Sample the raw crop during the last part of the one-second shutter delay.
  // Never read back a dimmed or discarded WebGL display buffer for this photo.
  function addNightFrame(now) {
    if (!snapshot || now < snapshot.next) return;
    if (snapshot.view !== view || snapshot.width !== width || snapshot.height !== height) {
      const crop = cameraCrop(width, height, view.width, view.height, view.zoom);
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1920 / Math.max(crop.width, crop.height));
      size(canvas, Math.max(1, Math.round(crop.width * scale)), Math.max(1, Math.round(crop.height * scale)));
      snapshot = { view, width, height, crop, canvas, last: -1,
        ctx: canvas.getContext('2d', { willReadFrequently: true }), stack: nightStack(canvas.width, canvas.height) };
    }
    const { ctx, canvas, crop, stack } = snapshot;
    if (snapshot.last === lastFrame && !photo) return;
    ctx.drawImage(photo ?? video, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
    stack.add(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
    snapshot.last = lastFrame;
    snapshot.next = now + 100;
  }

  function copyNightFrame(context, w, h) {
    snapshot ??= {};
    addNightFrame(Infinity);
    const { canvas, ctx, stack } = snapshot;
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    stack.compose(pixels.data);
    ctx.putImageData(pixels, 0, 0);
    context.drawImage(canvas, 0, 0, w, h);
    return stack.count;
  }

  function pump(attempt, frame, metadata) {
    if (attempt !== revision || !stream) return;
    frameId = undefined;
    if (!photo && video.readyState >= 2 && video.videoWidth && video.videoHeight && frame !== lastFrame) {
      lastFrame = frame;
      const changed = video.videoWidth !== width || video.videoHeight !== height;
      width = video.videoWidth;
      height = video.videoHeight;
      const now = performance.now();
      if (changed || !constrained || now - lastPaint >= 100) {
        draw(video, true);
        lastPaint = now;
      }
      addExposureFrame();
      addLightFrame(now, metadata);
      if (snapshot && gain >= 0) addNightFrame(now);
      if (!live || changed) {
        pending = false;
        live = true;
        message = '';
        onChange();
      }
    }
    queue(attempt);
  }

  function queue(attempt) {
    if (video.requestVideoFrameCallback) {
      frameId = video.requestVideoFrameCallback((_, frame) => pump(attempt, frame.presentedFrames, frame));
    } else {
      frameId = requestAnimationFrame(() => pump(attempt,
        video.getVideoPlaybackQuality?.().totalVideoFrames || video.currentTime));
    }
  }

  async function start() {
    const attempt = ++revision;
    pending = true;
    message = 'Warte auf Kamera …';
    onChange();
    try {
      const next = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      if (revision !== attempt || document.hidden) {
        next.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = next;
      void inventory(attempt);
      for (const track of stream.getTracks()) {
        track.addEventListener('ended', () => {
          if (revision === attempt) stop('Kamera wurde beendet.');
        }, { once: true });
      }
      lastFrame = -1;
      video.srcObject = stream;
      await video.play();
      if (revision === attempt) queue(attempt);
    } catch (error) {
      if (revision !== attempt) return;
      const reason = { NotAllowedError: 'Keine Kamerafreigabe.', NotFoundError: 'Keine Kamera gefunden.',
        NotReadableError: 'Kamera ist belegt oder nicht erreichbar.' }[error.name];
      stop(reason ?? 'Kamera nicht verfügbar.');
    }
  }

  function setPalette(night, light) {
    const next = night ? .25 + (light - 38) / 80 : -1;
    if (gain === next) return;
    gain = next;
    if (live) draw(photo ?? video, false);
  }

  function setView(cssWidth, cssHeight, ratio, zoom) {
    if (!cssWidth || !cssHeight || (view.width === cssWidth && view.height === cssHeight &&
        view.ratio === ratio && view.zoom === zoom)) return;
    view = { width: cssWidth, height: cssHeight, ratio, zoom };
    if (live) {
      draw(photo ?? video, false);
      void updateTrackConstraints();
    }
  }

  function takePhoto() {
    if (!live || photo || exposure || lightCapture) return;
    const canvas = document.createElement('canvas');
    size(canvas, width, height);
    exposure = { canvas, ctx: canvas.getContext('2d', { alpha: false }), frames: 0 };
    addExposureFrame();
    exposure.timeout = setTimeout(() => {
      const average = exposure.canvas;
      exposure = undefined;
      if (average.width !== width || average.height !== height) {
        message = 'Bildformat geändert. Bitte nochmals fotografieren.';
        onChange();
        return;
      }
      photo = average;
      draw(photo, true);
      onPhoto();
    }, 1000);
    onChange();
  }

  return {
    start, stop, setPalette, setView, takePhoto, noteMapFrame, captureLight, cancelLightCapture,
    beginSnapshot() { snapshot = { next: performance.now() + 350 }; },
    endSnapshot() { snapshot = undefined; },
    copyNightFrame,
    // Redraw the uploaded frame before the browser discards the WebGL buffer.
    copyPreview(context, width, height) {
      if (!live) return;
      draw(photo ?? video, false);
      context.drawImage(surface.hidden ? fallback : surface, 0, 0, width, height);
    },
    closePhoto() {
      photo = undefined;
      lastFrame = -1;
      if (live && video.readyState >= 2 && width === video.videoWidth && height === video.videoHeight) draw(video, true);
      onChange();
    },
    paintPhoto(canvas, crop) { if (photo) paintPixels(canvas, photo, gain, crop); },
    get active() { return live; },
    get pending() { return pending; },
    get exposing() { return !!exposure; },
    get frozen() { return !!photo; },
    get width() { return width; },
    get height() { return height; },
    get message() { return message; },
  };
}
