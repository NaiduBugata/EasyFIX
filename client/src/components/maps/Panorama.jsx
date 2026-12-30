// A 360 degree street photo, looked at from its middle: drag or use the arrow keys to turn, the wheel to zoom.
import { useEffect, useImperativeHandle, useRef } from "react";

const VERTEX = "#version 300 es\nin vec2 p;out vec2 q;void main(){q=p;gl_Position=vec4(p,0.,1.);}";
// Each point of the screen is a direction; the photo holds every direction by longitude and latitude.
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 q;out vec4 c;uniform sampler2D photo;uniform vec4 look;
void main(){
  vec3 d=normalize(vec3(q.x*look.z*look.w,q.y*look.z,1.));
  float sy=sin(look.y),cy=cos(look.y),sx=sin(look.x),cx=cos(look.x);
  d=vec3(d.x,d.y*cy+d.z*sy,d.z*cy-d.y*sy);
  d=vec3(d.x*cx+d.z*sx,d.y,d.z*cx-d.x*sx);
  c=texture(photo,vec2(atan(d.x,d.z)/6.2831853+.5,.5-asin(clamp(d.y,-1.,1.))/3.1415927));
}`;
const WIDEST = 1.6, CLOSEST = 0.35, START = 1.3; // radians seen from top to bottom

export default function Panorama({ src, ref, onReady, onError }) {
  const canvas = useRef(null);
  const look = useRef({ x: 0, y: 0, fov: START });
  const draw = useRef(() => {});
  const turn = (dx, dy) => {
    const v = look.current;
    v.x += dx;
    v.y = Math.min(1.45, Math.max(-1.45, v.y + dy));
    draw.current();
  };
  const zoom = (by) => {
    const v = look.current;
    v.fov = Math.min(WIDEST, Math.max(CLOSEST, v.fov / by));
    draw.current();
  };
  useImperativeHandle(ref, () => ({ zoom, turn }));

  useEffect(() => {
    const node = canvas.current;
    const gl = node.getContext("webgl2");
    if (!gl) return onError();
    let stopped = false;
    const program = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    const uniform = gl.getUniformLocation(program, "look");
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.referrerPolicy = "no-referrer";
    image.onerror = () => stopped || onError();
    image.onload = () => {
      if (stopped) return;
      // A photo larger than the graphics card can hold is made smaller first.
      const most = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      let source = image;
      if (image.width > most) {
        source = document.createElement("canvas");
        source.width = most;
        source.height = Math.round((image.height * most) / image.width);
        source.getContext("2d").drawImage(image, 0, 0, source.width, source.height);
      }
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      draw.current = () => {
        const w = Math.round(node.clientWidth * devicePixelRatio), h = Math.round(node.clientHeight * devicePixelRatio);
        if (!w || !h) return;
        if (node.width !== w || node.height !== h) (node.width = w), (node.height = h);
        gl.viewport(0, 0, w, h);
        const v = look.current;
        gl.uniform4f(uniform, v.x, v.y, Math.tan(v.fov / 2), w / h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      draw.current();
      onReady();
    };
    image.src = src;
    const size = new ResizeObserver(() => draw.current());
    size.observe(node);
    return () => {
      stopped = true;
      draw.current = () => {};
      size.disconnect();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, []);
  return <canvas ref={canvas} />;
}
