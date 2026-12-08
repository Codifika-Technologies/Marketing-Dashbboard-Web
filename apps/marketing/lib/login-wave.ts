// Original procedural point field. Kept independent from authentication and other scenes.
export type LoginWaveRenderer = {
  resize: () => void;
  setRunning: (running: boolean) => void;
  dispose: () => void;
};

export function createLoginWave(canvas: HTMLCanvasElement): LoginWaveRenderer | null {
  const gl = canvas.getContext('webgl', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    powerPreference: 'low-power',
  });
  if (!gl) return null;
  const shaders: WebGLShader[] = [];
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  let frame = 0;
  let running = false;
  let disposed = false;
  let previous = 0;
  let elapsed = 0;
  const release = () => {
    cancelAnimationFrame(frame);
    running = false;
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    shaders.forEach((shader) => gl.deleteShader(shader));
  };
  try {
    if (!program || !buffer) throw new Error('Wave unavailable');
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('Wave unavailable');
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Wave unavailable');
      gl.attachShader(program, shader);
    };
    compile(
      gl.VERTEX_SHADER,
      `
      attribute vec2 aPoint;
      uniform float uTime;
      uniform float uDensity;
      varying float vAlpha;
      void main() {
        float x = aPoint.x;
        float r = aPoint.y;
        float y = sin(x * 5.4 + uTime + r * 0.6) * (0.18 + r * 0.055)
          + sin(x * 2.8 - uTime * 0.6) * 0.08
          + r * 0.19 * cos(x * 3.0 + uTime * 0.35);
        gl_Position = vec4(x * 2.0 - 1.0, y * 2.0, 0.0, 1.0);
        gl_PointSize = (1.55 + 0.3 * (r + 1.0)) * uDensity;
        vAlpha = 0.6 + 0.35 * (1.0 - abs(r));
      }
    `,
    );
    compile(
      gl.FRAGMENT_SHADER,
      `
      precision mediump float;
      varying float vAlpha;
      void main() {
        float edge = 1.0 - smoothstep(0.16, 0.5, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(0.70, 0.86, 0.94, edge * vAlpha);
      }
    `,
    );
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Wave unavailable');
    gl.useProgram(program);
    const rows = 26;
    const columns = 320;
    const points = new Float32Array(rows * columns * 2);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const index = (row * columns + column) * 2;
        points[index] = column / (columns - 1);
        points[index + 1] = (row / (rows - 1)) * 2 - 1;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
    const attribute = gl.getAttribLocation(program, 'aPoint');
    gl.enableVertexAttribArray(attribute);
    gl.vertexAttribPointer(attribute, 2, gl.FLOAT, false, 0, 0);
    const time = gl.getUniformLocation(program, 'uTime');
    const density = gl.getUniformLocation(program, 'uDensity');
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    const draw = () => {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(time, elapsed * 0.00014);
      gl.drawArrays(gl.POINTS, 0, rows * columns);
    };
    const resize = () => {
      if (disposed) return;
      const width = Math.max(1, canvas.clientWidth);
      const height = Math.max(1, canvas.clientHeight);
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        1.5,
        Math.sqrt(700000 / (width * height)),
      );
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(density, ratio);
      draw();
    };
    const tick = (now: number) => {
      if (!running || disposed) return;
      frame = requestAnimationFrame(tick);
      if (previous && now - previous < 1000 / 30) return;
      elapsed += previous ? Math.min(now - previous, 100) : 0;
      previous = now;
      draw();
    };
    resize();
    return {
      resize,
      setRunning(next) {
        if (disposed || running === next) return;
        running = next;
        previous = 0;
        if (running) frame = requestAnimationFrame(tick);
        else cancelAnimationFrame(frame);
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        release();
      },
    };
  } catch {
    release();
    return null;
  }
}
