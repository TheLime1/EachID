import { useEffect, useRef } from "react";
import fragment from "./hero-fingerprint.frag?raw";
import distanceMap from "./fingerprint-distance.webp";

// A single full-screen triangle. All ridges share the same flat surface.
const vertex = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(2. * p - 1., 0., 1.);
}`;

function createRenderer(canvas: HTMLCanvasElement, image: HTMLImageElement) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    depth: false,
    antialias: false,
  });
  if (!gl) return;

  const program = gl.createProgram();
  if (!program) return;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) {
      gl.deleteProgram(program);
      return;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return;
  }
  const texture = gl.createTexture();
  if (!texture) {
    gl.deleteProgram(program);
    return;
  }
  gl.useProgram(program);
  // The logo's signed distance field stores two levels per pixel up to ±8px.
  // Sample it as data so display color profiles cannot alter the silhouette.
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.uniform1i(gl.getUniformLocation(program, "ridges"), 0);
  const resolution = gl.getUniformLocation(program, "resolution");
  const title = gl.getUniformLocation(program, "title");
  const time = gl.getUniformLocation(program, "time");
  const pointer = gl.getUniformLocation(program, "pointer");
  return {
    resize(heading: HTMLElement, description: HTMLElement) {
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const h = heading.getBoundingClientRect();
      const text = description.getBoundingClientRect();
      const size = Math.min(
        image.naturalWidth,
        Math.round(box.width * Math.min(devicePixelRatio, 2)),
      );
      if (canvas.width !== size || canvas.height !== size)
        canvas.width = canvas.height = size;
      gl.viewport(0, 0, size, size);
      gl.uniform2f(resolution, size, size);
      // Dim the sweep behind the actual text bounds, including after fonts load.
      gl.uniform4f(
        title,
        0,
        (h.top + text.bottom - 2 * box.top) / box.height - 1,
        Math.min(1.28, (Math.max(h.width, text.width) + 135) / box.width),
        (text.bottom - h.top + 115) / box.height,
      );
    },
    draw(seconds: number, x: number, y: number, strength: number) {
      gl.uniform1f(time, seconds);
      gl.uniform3f(pointer, x, y, strength);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.useProgram(null);
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
    },
  };
}

export function HeroFingerprint() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const artwork = canvas.parentElement!;
    const hero = canvas.closest<HTMLElement>(".home-hero")!;
    const heading = hero.querySelector("h1")!;
    const description = hero.querySelector("p")!;
    const image = new Image();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let renderer: ReturnType<typeof createRenderer>;
    let visible = false;
    let frame = 0;
    let previous = 0;
    let elapsed = 0;
    let lastMove = -Infinity;
    let needsResize = true;
    let pendingMove: PointerEvent | undefined;
    let targetX = 0,
      targetY = 0;
    let x = 0,
      y = 0,
      strength = 0;

    function move(event: PointerEvent) {
      if (event.pointerType === "touch" || reduced.matches) return;
      pendingMove = event;
      lastMove = performance.now();
    }

    function leave() {
      pendingMove = undefined;
      lastMove = -Infinity;
    }

    function animate(now: number) {
      const dt = Math.max(0, Math.min((now - previous) / 1000, 0.1));
      previous = now;
      elapsed += dt;
      // Coalesce pointer events and resizes into a single layout read per frame.
      if (pendingMove) {
        const rect = canvas.getBoundingClientRect();
        const px = (2 * (pendingMove.clientX - rect.left)) / rect.width - 1;
        const py = (2 * (pendingMove.clientY - rect.top)) / rect.height - 1;
        const scale = Math.max(1, Math.hypot(px, py) / 0.86);
        targetX = px / scale;
        targetY = py / scale;
        pendingMove = undefined;
      }
      const active = now - lastMove < 1300;
      const follow = 1 - Math.exp(-dt * 9);
      x += (targetX - x) * follow;
      y += (targetY - y) * follow;
      strength +=
        ((active ? 1 : 0) - strength) * (1 - Math.exp(-dt * (active ? 6 : 2)));
      if (renderer) {
        // Resizing clears the drawing buffer, so always draw in the same frame.
        if (needsResize) {
          renderer.resize(heading, description);
        }
        renderer.draw(elapsed, x, y, strength);
        if (needsResize) artwork.classList.add("is-ready");
        needsResize = false;
      } else {
        const sx = 0.46 * Math.sin(0.63 * elapsed + 0.9);
        const sy = -0.45 * Math.cos(0.78 * elapsed - 0.4);
        artwork.style.setProperty(
          "--angle",
          `${145 - 32 * (sx + (x - sx) * strength)}deg`,
        );
        artwork.style.setProperty(
          "--sweep",
          `${50 + 37 * (sy + (y - sy) * strength)}%`,
        );
      }
      frame = requestAnimationFrame(animate);
    }

    function update() {
      cancelAnimationFrame(frame);
      if (!visible || document.hidden || reduced.matches) return;
      previous = performance.now();
      frame = requestAnimationFrame(animate);
    }

    function setup() {
      renderer?.dispose();
      renderer = undefined;
      artwork.classList.remove("is-ready");
      artwork.style.removeProperty("--angle");
      artwork.style.removeProperty("--sweep");
      if (!reduced.matches) {
        if (!image.src) image.src = distanceMap;
        else if (image.naturalWidth) renderer = createRenderer(canvas, image);
      }
      needsResize = true;
      update();
    }

    function contextLost(event: Event) {
      event.preventDefault();
      renderer = undefined;
      artwork.classList.remove("is-ready");
    }

    const resize = new ResizeObserver(() => {
      needsResize = true;
    });
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    observer.observe(canvas);
    resize.observe(canvas);
    resize.observe(heading);
    resize.observe(description);
    image.onload = setup;
    hero.addEventListener("pointermove", move);
    hero.addEventListener("pointerleave", leave);
    window.addEventListener("blur", leave);
    canvas.addEventListener("webglcontextlost", contextLost);
    canvas.addEventListener("webglcontextrestored", setup);
    document.addEventListener("visibilitychange", update);
    reduced.addEventListener("change", setup);
    setup();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      observer.disconnect();
      image.onload = null;
      window.removeEventListener("blur", leave);
      hero.removeEventListener("pointermove", move);
      hero.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("webglcontextlost", contextLost);
      canvas.removeEventListener("webglcontextrestored", setup);
      document.removeEventListener("visibilitychange", update);
      reduced.removeEventListener("change", setup);
      renderer?.dispose();
    };
  }, []);

  return (
    <div className="hero-fingerprint" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}
