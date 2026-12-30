import React, { useEffect, useRef, useState } from 'react';

interface SalvageReleaseProps {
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
        float speed = 2.0;
        float yFlow = p.y - uTime * speed;
        float n = snoise(vec2(p.x * 4.0, yFlow));
        float n2 = snoise(vec2(p.x * 8.0 + uTime, yFlow * 1.5));
        float wisp = n * 0.7 + n2 * 0.3;
        float spread = 0.2 + (uv.y * 0.3);
        float mask = smoothstep(spread, 0.0, abs(p.x) - wisp * 0.1);
        float verticalFade = smoothstep(0.0, 0.2, uv.y) * (1.0 - smoothstep(0.7, 1.0, uv.y));
        float lifeFade = smoothstep(1.0, 0.7, uProgress);
        vec3 yardColor = mix(uColor1, uColor2, uv.y);
        vec3 finalColor = mix(yardColor, vec3(1.0), wisp * 0.8 + 0.2);
        float alpha = mask * verticalFade * lifeFade;
        float sparkle = step(0.98, snoise(vec2(p.x * 20.0, p.y * 20.0 - uTime * 5.0)));
        finalColor += vec3(1.0) * sparkle * alpha;
        gl_FragColor = vec4(finalColor, alpha);
    }
`;

export const SalvageRelease: React.FC<SalvageReleaseProps> = ({ colors }) => {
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
    const activeColors = colors.length >= 2 ? colors : ['#ffffff', '#a855f7'];
    let raf = 0;
    const render = () => {
      gl.viewport(0, 0, canvas.width, canvas.height);
      const elapsed = (Date.now() - startTimeRef.current) * 0.001;
      const progress = Math.min(elapsed / 3.0, 1.0);
      const c1 = hexToRgb(activeColors[0]) ?? { r: 255, g: 255, b: 255 };
      const c2 = hexToRgb(activeColors[1]) ?? { r: 200, g: 200, b: 255 };
      gl.uniform1f(uTime, elapsed);
      gl.uniform1f(uProgress, progress);
      gl.uniform2f(uResolution, canvas.width, canvas.height);
      gl.uniform3f(uColor1, c1.r / 255, c1.g / 255, c1.b / 255);
      gl.uniform3f(uColor2, c2.r / 255, c2.g / 255, c2.b / 255);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      if (progress < 1.0) {
        raf = requestAnimationFrame(render);
      } else {
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
    };
    render();
    return () => {
      cancelAnimationFrame(raf);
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
          height: '200%',
          position: 'absolute',
          top: '-50%',
          background: 'linear-gradient(to top, transparent, #ffffff, #a855f7, transparent)',
          opacity: 0.45,
          transform: 'scale(1.5)',
          filter: 'blur(3px)',
        }}
      />
    );
  }
  return (
    <canvas
      ref={canvasRef}
      width={64}
      height={128}
      style={{
        width: '100%',
        height: '200%',
        position: 'absolute',
        top: '-50%',
        objectFit: 'contain',
        transform: 'scale(1.5)',
        pointerEvents: 'none',
        opacity: 0.9,
      }}
    />
  );
};
