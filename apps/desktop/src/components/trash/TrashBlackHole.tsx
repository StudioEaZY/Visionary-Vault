import React, { useEffect, useRef, useState } from 'react';

export type TrashHoleState = 'idle' | 'hover' | 'consuming' | 'suspense' | 'rejected';

interface TrashBlackHoleProps {
  state: TrashHoleState;
}

const VERTEX_SHADER = `
    attribute vec2 position;
    varying vec2 vUv;
    void main() {
        vUv = position * 0.5 + 0.5;
        gl_Position = vec4(position, 0.0, 1.0);
    }
`;

const FRAGMENT_SHADER = `
    precision mediump float;
    uniform float uTime;
    uniform float uHover;
    uniform float uState;
    uniform vec2 uResolution;
    varying vec2 vUv;

    float hash(vec2 p) {
        return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    void main() {
        vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution.xy) / min(uResolution.y, uResolution.x);
        float len = length(uv);
        float angle = atan(uv.y, uv.x);

        float speed = 1.0 + (uHover * 4.0);
        float spiralTightness = 1.0;
        float noiseScale = 10.0;

        if (uState > 1.5 && uState < 2.5) {
            speed = 6.0;
            len += sin(uTime * 15.0) * 0.03;
            noiseScale = 15.0;
        }
        if (uState > 2.5) {
            speed = -8.0;
            spiralTightness = 0.2;
        }
        if (uState > 0.5 && uState < 1.5) {
            speed = 25.0;
            spiralTightness = 4.0;
            noiseScale = 20.0;
        }

        float spiral = angle + (spiralTightness / (len + 0.05)) * (uTime * speed * 0.2);
        float n = noise(vec2(len * noiseScale - (uTime * speed * 0.2), spiral * 3.0));

        float disk = smoothstep(0.1, 0.6, n);
        disk *= smoothstep(0.6, 0.1, len);
        disk *= smoothstep(0.15, 0.18, len);

        vec3 color = vec3(0.0);
        if (uState > 2.5) {
            vec3 safeColor = vec3(0.0, 1.0, 1.0);
            color = safeColor * disk * 2.0;
            float ring = smoothstep(0.05, 0.0, abs(len - 0.45 + sin(uTime * 5.0) * 0.2));
            color += vec3(1.0) * ring * 0.8;
        } else if (uState > 1.5) {
            vec3 suspenseColor = vec3(0.6, 0.0, 0.8) * disk * 1.5;
            color = suspenseColor;
            color += vec3(0.9, 0.2, 1.0) * (sin(uTime * 20.0) * 0.5 + 0.5) * disk * smoothstep(0.4, 0.2, len);
        } else {
            vec3 idleColor = vec3(0.1, 0.4, 1.0) * disk;
            vec3 consumeColor = vec3(1.0, 0.2, 0.0) * disk * 3.0;
            float mixVal = max(uHover, (uState > 0.5 && uState < 1.5) ? 1.0 : 0.0);
            color = mix(idleColor, consumeColor, mixVal);
            if (uState > 0.5 && uState < 1.5) {
                color += vec3(1.0, 0.8, 0.5) * smoothstep(0.3, 0.18, len);
            }
        }

        if (len < 0.14) {
            if (uState > 2.5) color = vec3(1.0);
            else color = vec3(0.0);
        }
        gl_FragColor = vec4(color, disk);
    }
`;

export const TrashBlackHole: React.FC<TrashBlackHoleProps> = ({ state }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);
  const startTimeRef = useRef<number>(Date.now());
  const hoverValRef = useRef(0);
  const stateRef = useRef(state);
  const wakeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    stateRef.current = state;
    wakeRef.current?.();
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl');
    if (!gl) {
      setFallback(true);
      return;
    }
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };
    const vertex = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vertex || !fragment) {
      setFallback(true);
      return;
    }
    const program = gl.createProgram();
    if (!program) {
      setFallback(true);
      return;
    }
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      setFallback(true);
      return;
    }
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const posLoc = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    const uTime = gl.getUniformLocation(program, 'uTime');
    const uResolution = gl.getUniformLocation(program, 'uResolution');
    const uHover = gl.getUniformLocation(program, 'uHover');
    const uState = gl.getUniformLocation(program, 'uState');

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0;
    let lastDraw = 0;
    let windowFocused = document.hasFocus();
    const isActive = () =>
      document.visibilityState === 'visible' && windowFocused && !reducedMotion.matches;

    const drawFrame = () => {
      const width = Math.max(1, canvas.clientWidth);
      const height = Math.max(1, canvas.clientHeight);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      }
      const curState = stateRef.current;
      const targetHover = curState === 'hover' ? 1.0 : 0.0;
      hoverValRef.current += (targetHover - hoverValRef.current) * 0.1;
      const time = (Date.now() - startTimeRef.current) * 0.001;
      let stateVal = 0.0;
      if (curState === 'consuming') stateVal = 1.0;
      if (curState === 'suspense') stateVal = 2.0;
      if (curState === 'rejected') stateVal = 3.0;
      gl.uniform1f(uTime, time);
      gl.uniform2f(uResolution, canvas.width, canvas.height);
      gl.uniform1f(uHover, hoverValRef.current);
      gl.uniform1f(uState, stateVal);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    const render = (now: number) => {
      raf = 0;
      if (!isActive()) return;
      const minInterval = stateRef.current === 'idle' ? 50 : 16; // ~20fps when calm idle
      if (now - lastDraw >= minInterval) {
        lastDraw = now;
        drawFrame();
      }
      raf = requestAnimationFrame(render);
    };

    const syncLoop = () => {
      if (isActive()) {
        if (!raf) raf = requestAnimationFrame(render);
      } else {
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
        drawFrame();
      }
    };

    const onFocus = () => {
      windowFocused = true;
      syncLoop();
    };
    const onBlur = () => {
      windowFocused = false;
      syncLoop();
    };

    wakeRef.current = syncLoop;
    document.addEventListener('visibilitychange', syncLoop);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    reducedMotion.addEventListener?.('change', syncLoop);
    drawFrame();
    if (isActive()) raf = requestAnimationFrame(render);

    return () => {
      wakeRef.current = null;
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', syncLoop);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      reducedMotion.removeEventListener?.('change', syncLoop);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, []);

  if (fallback) {
    return (
      <span
        aria-hidden="true"
        style={{
          display: 'block',
          width: '100%',
          height: '100%',
          transform: 'scale(1.5)',
          borderRadius: '999px',
          background:
            state === 'rejected'
              ? 'radial-gradient(circle, #000 18%, #67e8f9 55%, transparent 72%)'
              : state === 'suspense'
                ? 'radial-gradient(circle, #000 20%, #a855f7 50%, transparent 72%)'
                : 'radial-gradient(circle, #000 18%, #3b82f6 48%, #ef4444 60%, transparent 72%)',
        }}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: '100%',
        height: '100%',
        display: 'block',
        transform: 'scale(1.5)',
        pointerEvents: 'none',
      }}
    />
  );
};
