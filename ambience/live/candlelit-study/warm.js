// WR-1893: the study's shaders built without holding the page. On a fresh Windows profile the composite shader takes about 13 s
// to link; asked for in init() with the usual status check, the page had no first paint at all until the link returned. Here
// nothing is asked of the compiler until the loading state has had frames to reach the screen; then every program is started
// and, where the browser can say when it is ready (KHR_parallel_shader_compile), polled without blocking.
import { glCount } from '../shared/gl.js';

export const PAINT_FRAMES = 2;   // frames the loading state gets before the first compile call

// sources: [[vertex, fragment], ...]. Returns { programs: [{ prog, loc(name) }], step(), dispose() }. Call step() once a frame:
// false until every program is linked and checked; a failed link throws with the compiler's log.
export function buildLater(gl, sources) {
  const programs = sources.map(() => {
    const cache = new Map();
    const p = { prog: null, loc(name) { if (!cache.has(name)) cache.set(name, gl.getUniformLocation(p.prog, name)); return cache.get(name); } };
    return p;
  });
  let frames = 0, shaders = null, parallel = null, done = false, failure = null;
  const releaseShaders = () => { for (const s of (shaders || []).flat()) { gl.deleteShader(s); glCount.shaders--; } shaders = []; };
  const releaseAll = () => {
    releaseShaders();
    for (const p of programs) if (p.prog) { gl.deleteProgram(p.prog); glCount.programs--; p.prog = null; }
  };
  function start() {
    parallel = gl.getExtension('KHR_parallel_shader_compile');
    shaders = sources.map(([vs, fs], i) => {
      const pair = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([type, src]) => {
        const s = gl.createShader(type); glCount.shaders++;
        gl.shaderSource(s, src); gl.compileShader(s);
        return s;
      });
      const prog = gl.createProgram(); glCount.programs++;
      programs[i].prog = prog;
      for (const s of pair) gl.attachShader(prog, s);
      gl.bindAttribLocation(prog, 0, 'aPos');
      gl.linkProgram(prog);
      return pair;
    });
  }
  return {
    programs,
    step() {
      if (failure) throw failure;
      if (done) return true;
      if (frames < PAINT_FRAMES) { frames++; return false; }
      if (!shaders) { start(); return false; }
      if (parallel && !programs.every((p) => gl.getProgramParameter(p.prog, parallel.COMPLETION_STATUS_KHR))) return false;
      programs.forEach((p, i) => {
        if (gl.getProgramParameter(p.prog, gl.LINK_STATUS) || gl.isContextLost()) return;
        const log = [...shaders[i].map((s) => gl.getShaderInfoLog(s)), gl.getProgramInfoLog(p.prog)].filter(Boolean).join(' ');
        // The runtime stops a failed scene without calling its dispose(), so nothing else would let these go.
        releaseAll();
        failure = new Error('program link failed: ' + log);
        throw failure;
      });
      releaseShaders();
      done = true;
      return true;
    },
    dispose: releaseAll,
  };
}
