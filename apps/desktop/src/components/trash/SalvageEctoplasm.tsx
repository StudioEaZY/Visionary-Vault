import React, { useEffect, useRef, useState } from 'react';

interface SalvageEctoplasmProps {
  colors: string[];
}

function hexToRgb(value: string): { r: number; g: number; b: number } | null {
  const match = value.trim().match(/^#?([0-9a-f]{6})$/i);
  if (!match) return null;
  const numeric = parseInt(match[1], 16);
  return { r: (numeric >> 16) & 255, g: (numeric >> 8) & 255, b: numeric & 255 };
}

const VERTEX_SHADER = `
    attribute vec2 position;
    varying vec2 vUv;
    void main() {
        vUv = position * 0.5 + 0.5;
        gl_Position = vec4(position, 0.0, 1.0);
    }
`;

// Simplex noise implementation by Ashima Arts / Ian McEwan (Stefan Gustavson), MIT.
const FRAGMENT_SHADER = `
    precision mediump float;
    uniform float uTime;
    uniform float uProgress;
    uniform vec3 uColor1;
    uniform vec3 uColor2;
    uniform vec2 uResolution;

    vec3 permute(vec3 x) { return mod(((x*34.0)+1.0)*x, 289.0); }
    float snoise(vec2 v){
        const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
        vec2 i  = floor(v + dot(v, C.yy));
        vec2 x0 = v - i + dot(i, C.xx);
        vec2 i1;
        i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
        vec4 x12 = x0.xyxy + C.xxzz;
        x12.xy -= i1;
        i = mod(i, 289.0);
        vec3 p = permute( permute( i.y + vec3(0.0, i1.y, 1.0 )) + i.x + vec3(0.0, i1.x, 1.0 ));
        vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy), dot(x12.zw,x12.zw)), 0.0);
        m = m*m;
        m = m*m;
        vec3 x = 2.0 * fract(p * C.www) - 1.0;
        vec3 h = abs(x) - 0.5;
        vec3 ox = floor(x + 0.5);
        vec3 a0 = x - ox;
        m *= 1.79284291400159 - 0.85373472095314 * ( a0*a0 + h*h );
        vec3 g;
        g.x = a0.x * x0.x + h.x * x0.y;
        g.yz = a0.yz * x12.xz + h.yz * x12.yw;
        return 130.0 * dot(m, g);
    }

    void main() {
        vec2 uv = gl_FragCoord.xy / uResolution.xy;
        vec2 p = uv - 0.5;
        float currentBaseRadius = mix(0.45, 0.15, smoothstep(0.0, 1.0, uProgress));
        float n = snoise(p * 3.0 - uTime * 0.5);
        float n2 = snoise(p * 6.0 + uTime * 0.8);
        float r = length(p);
        float edgeSoftness = 0.05 + n * 0.1;
        float ghost = smoothstep(currentBaseRadius + edgeSoftness, currentBaseRadius - 0.05 + n * 0.05, r);
        float inner = smoothstep(0.2, 0.6, n2);
        vec3 mixColor = mix(uColor1, uColor2, n * 0.5 + 0.5);
        vec3 color = mixColor;
        color += vec3(1.0) * inner * 0.8;
        color += mixColor * 0.5 * (1.0 - inner);
        float alpha = ghost * 0.95;
        float eyeScale = mix(1.0, 0.5, uProgress);
        vec2 eyeOffset = vec2(0.15, 0.05) * eyeScale;
        vec2 eyeL = p - vec2(-eyeOffset.x, eyeOffset.y + n*0.05*eyeScale);
        vec2 eyeR = p - vec2(eyeOffset.x, eyeOffset.y + n*0.05*eyeScale);
        float eyeSize = 0.06 * eyeScale;
        float eyes = smoothstep(eyeSize, eyeSize - 0.02, length(eyeL)) + smoothstep(eyeSize, eyeSize - 0.02, length(eyeR));
        color = mix(color, vec3(0.0), eyes * 0.9);
        alpha = max(alpha, eyes);
        gl_FragColor = vec4(color, alpha);
    }
`;

export const SalvageEctoplasm: React.FC<SalvageEctoplasmProps> = ({ colors }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);
  const startTimeRef = useRef(Date.now());
  const colorKey = colors.join('|');

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false });
    if (!gl) {
      setFallback(true);
      return;
    }
    startTimeRef.current = Date.now();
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
    const uProgress = gl.getUniformLocation(program, 'uProgress');
    const uResolution = gl.getUniformLocation(program, 'uResolution');
    const uColor1 = gl.getUniformLocation(program, 'uColor1');
    const uColor2 = gl.getUniformLocation(program, 'uColor2');
    const activeColors = colors.length >= 2 ? colors : [...colors, '#10b981', '#3b82f6'].slice(0, 2);
    const c1 = hexToRgb(activeColors[0]) ?? { r: 0, g: 255, b: 200 };
    const c2 = hexToRgb(activeColors[1]) ?? { r: 0, g: 100, b: 255 };
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let windowFocused = document.hasFocus();
    let raf = 0;
    const isActive = () =>
      document.visibilityState === 'visible' && windowFocused && !reducedMotion.matches;
    const drawFrame = () => {
      gl.viewport(0, 0, canvas.width, canvas.height);
      const elapsed = (Date.now() - startTimeRef.current) * 0.001;
      const progress = Math.min(elapsed / 4.0, 1.0);
      gl.uniform1f(uTime, elapsed);
      gl.uniform1f(uProgress, progress);
      gl.uniform2f(uResolution, canvas.width, canvas.height);
      gl.uniform3f(uColor1, c1.r / 255, c1.g / 255, c1.b / 255);
      gl.uniform3f(uColor2, c2.r / 255, c2.g / 255, c2.b / 255);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };
    let lastDraw = 0;
    const render = (now: number) => {
      raf = 0;
      if (!isActive()) return;
      if (now - lastDraw >= 33) {
        lastDraw = now;
        drawFrame();
      }
      raf = requestAnimationFrame(render);
    };
    const syncLoop = () => {
      if (isActive()) {
        if (!raf) raf = requestAnimationFrame(render);
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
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
    document.addEventListener('visibilitychange', syncLoop);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    reducedMotion.addEventListener?.('change', syncLoop);
    drawFrame();
    if (isActive()) raf = requestAnimationFrame(render);
    return () => {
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
  }, [colorKey]);

  if (fallback) {
    return (
      <span
        aria-hidden="true"
        style={{
          display: 'block',
          width: '100%',
          height: '100%',
          borderRadius: '999px',
          background:
            'radial-gradient(circle at 38% 38%, #ffffff 0 6%, #10b981 28%, #3b82f6 62%, transparent 72%)',
          transform: 'scale(1.5)',
        }}
      />
    );
  }
  return (
    <canvas
      ref={canvasRef}
      width={64}
      height={64}
      style={{ width: '100%', height: '100%', objectFit: 'contain', transform: 'scale(1.5)', opacity: 0.9 }}
    />
  );
};
