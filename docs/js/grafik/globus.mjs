const BODIES = ['jupiter', 'io', 'europa', 'ganymed', 'kallisto'];

const VERTEX = `
attribute vec2 vertex;
varying vec2 viewPlane;
void main() {
  viewPlane = vertex;
  gl_Position = vec4(vertex, 0.0, 1.0);
}`;

const FRAGMENT = `
precision highp float;
varying vec2 viewPlane;
uniform sampler2D surface;
uniform vec3 pole;
uniform vec3 sun;
uniform float polarRatio;
uniform float meridian;
uniform float mirror;
uniform float nightExposure;
uniform bool moonSymbol;
const float PI = 3.14159265359;

void main() {
  vec2 plane = vec2(viewPlane.x * mirror, viewPlane.y);
  vec3 ray = vec3(plane, 0.0);
  float flattening = 1.0 / (polarRatio * polarRatio) - 1.0;
  float axial = dot(ray, pole);
  float a = 1.0 + flattening * pole.z * pole.z;
  float b = flattening * axial * pole.z;
  float c = dot(ray, ray) + flattening * axial * axial - 1.0;
  float discriminant = b*b - a*c;
  if (discriminant <= 0.0) discard;

  vec3 point = vec3(plane, (-b + sqrt(discriminant)) / a);
  vec3 normal = normalize(point + flattening * dot(point, pole) * pole);
  vec3 reference = normalize(vec3(0.0, 0.0, 1.0) - pole.z * pole);
  vec3 east = cross(pole, reference);
  float longitude = atan(dot(point, east), dot(point, reference));
  float latitude = asin(clamp(dot(normalize(point), pole), -1.0, 1.0));
  vec2 uv = vec2(fract(0.5 + (longitude - meridian) / (2.0 * PI)), 0.5 - latitude / PI);
  vec3 albedo = texture2D(surface, uv).rgb;
  float incidence = max(0.0, dot(normal, sun));
  vec3 lit = albedo * (0.10 + 0.90 * incidence);
  if (moonSymbol) {
    // At overview size the moons are symbols. Lift the maps but retain their texture.
    lit = mix(vec3(0.86), albedo, 0.25) * (0.72 + 0.28 * incidence);
  }
  if (nightExposure >= 0.0) {
    float luminance = dot(lit, vec3(0.2126, 0.7152, 0.0722));
    float exposure = nightExposure * (moonSymbol ? 0.80 : 1.0);
    float intensity = 1.0 - exp(-luminance * exposure);
    lit = vec3(intensity, intensity * 0.10, intensity * 0.08);
  }
  gl_FragColor = vec4(lit, smoothstep(0.0, 0.015, discriminant));
}`;

export function createGlobeRenderer(onChange) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 512;
  const gl = sprite.getContext('webgl', { depth: false, antialias: false, premultipliedAlpha: false });
  if (!gl) return null;

  const shaders = [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]].map(([type, source]) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  });
  const program = gl.createProgram();
  shaders.forEach((shader) => gl.attachShader(program, shader));
  gl.linkProgram(program);
  shaders.forEach((shader) => gl.deleteShader(shader));
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const vertex = gl.getAttribLocation(program, 'vertex');
  gl.enableVertexAttribArray(vertex);
  gl.vertexAttribPointer(vertex, 2, gl.FLOAT, false, 0, 0);
  const uniforms = Object.fromEntries(
    ['pole', 'sun', 'polarRatio', 'meridian', 'mirror', 'nightExposure', 'moonSymbol'].map(
      (name) => [name, gl.getUniformLocation(program, name)],
    ),
  );
  const textures = new Map();
  const rendered = new Map();
  sprite.addEventListener('webglcontextlost', onChange);

  for (const body of BODIES) {
    const image = new Image();
    image.addEventListener('load', () => {
      if (gl.isContextLost()) return;
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      if (gl.getError() === gl.NO_ERROR) {
        textures.set(body, texture);
        onChange();
      } else {
        gl.deleteTexture(texture);
      }
    });
    image.src = new URL('../../daten/mission-v1/' + body + '.jpg', import.meta.url).href;
  }

  function renderSprite(id, pixels, state, system, texture) {
    const jupiter = id === 'jupiter';
    // Keep the 512px buffer fixed: resizing before a copy can cache an empty frame in Firefox.
    gl.viewport(0, 0, pixels, pixels);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const pole = system.poleDirection;
    const sun = system.sunDirection;
    gl.uniform3f(uniforms.pole, pole.right, pole.up, pole.toward);
    gl.uniform3f(uniforms.sun, sun.right, sun.up, sun.toward);
    gl.uniform1f(uniforms.polarRatio, jupiter ? system.bodyPolarRatio : 1);
    gl.uniform1f(uniforms.meridian, jupiter ? system.centralMeridian.longitudeDegreesWest * Math.PI / 180 : 0);
    gl.uniform1f(uniforms.mirror, state.mirrored ? -1 : 1);
    const brightness = (state.light - 38) / 40;
    const exposure = 1.18 + brightness * (2.50 - 0.45 * brightness);
    gl.uniform1f(uniforms.nightExposure, state.night ? exposure : -1);
    gl.uniform1i(uniforms.moonSymbol, jupiter ? 0 : 1);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return function draw(ctx, id, x, y, radius, state, system) {
    const texture = textures.get(id);
    if (!texture || radius < 2 || gl.isContextLost()) return false;

    const { a, b } = ctx.getTransform();
    const diameter = radius * 2 * Math.hypot(a, b);
    const pixels = Math.min(512, 2 ** Math.ceil(Math.log2(Math.max(16, diameter))));
    const { night, light, mirrored } = state;
    let entry = rendered.get(id);
    if (entry?.pixels !== pixels || entry.night !== night || entry.light !== light ||
        entry.mirrored !== mirrored || entry.system !== system) {
      const surface = entry?.surface ?? document.createElement('canvas').getContext('2d');
      if (!surface) return false;
      renderSprite(id, pixels, state, system, texture);
      if (gl.isContextLost()) return false;

      const canvas = surface.canvas;
      if (canvas.width !== pixels || canvas.height !== pixels) canvas.width = canvas.height = pixels;
      // Firefox may return the previous WebGL frame via drawImage, which would then stay cached.
      const image = surface.createImageData(pixels, pixels);
      const rows = new Uint8Array(image.data.length);
      const stride = pixels * 4;
      gl.readPixels(0, 0, pixels, pixels, gl.RGBA, gl.UNSIGNED_BYTE, rows);
      for (let row = 0; row < pixels; row++) {
        image.data.set(rows.subarray((pixels - 1 - row) * stride, (pixels - row) * stride), row * stride);
      }
      surface.putImageData(image, 0, 0);
      if (gl.isContextLost()) return false;
      entry = { surface, pixels, night, light, mirrored, system };
      rendered.set(id, entry);
    }

    ctx.drawImage(entry.surface.canvas, x - radius, y - radius, 2 * radius, 2 * radius);
    return true;
  };
}
