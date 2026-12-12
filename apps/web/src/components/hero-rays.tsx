import { useEffect, useRef } from "react";
import fragment from "./hero-rays.frag?raw";
import vertex from "./hero-rays.vert?raw";

function createRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    depth: false,
    antialias: false, // The shader filters the stripe edges analytically.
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
  gl.useProgram(program);
  gl.clearColor(7 / 255, 8 / 255, 9 / 255, 1);
  const resolution = gl.getUniformLocation(program, "resolution");
  const time = gl.getUniformLocation(program, "time");
  const pointer = gl.getUniformLocation(program, "pointer");
  return {
    resize() {
      const { clientWidth, clientHeight } = canvas;
      if (!clientWidth || !clientHeight) return;
      const scale = Math.min(window.devicePixelRatio, 2, 1152 / clientHeight);
      const width = Math.round(clientWidth * scale);
      const height = Math.round(clientHeight * scale);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(resolution, canvas.width, canvas.height);
    },
    draw(seconds: number, x: number, y: number, strength: number) {
      gl.uniform1f(time, seconds);
      gl.uniform3f(pointer, x, y, strength);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 12);
    },
    dispose() {
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}

export function HeroRays() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const artwork = canvas.parentElement!;
    const hero = canvas.closest<HTMLElement>(".home-hero")!;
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
        const units = 960 / rect.height;
        targetX = (pendingMove.clientX - rect.left - rect.width / 2) * units;
        targetY = (pendingMove.clientY - rect.top - rect.height / 2) * units;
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
          renderer.resize();
          needsResize = false;
        }
        renderer.draw(elapsed, x, y, strength);
      } else {
        const drift = Math.sin(elapsed * 0.8) * 12 * (1 - strength);
        artwork.style.setProperty(
          "--light",
          `${(x * strength) / 24}% ${(y * strength) / 19.2 + drift}%`,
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
      renderer = reduced.matches ? undefined : createRenderer(canvas);
      artwork.style.removeProperty("--light");
      artwork.classList.toggle("is-fallback", !renderer);
      needsResize = true;
      update();
    }

    function contextLost(event: Event) {
      event.preventDefault();
      renderer = undefined;
      artwork.classList.add("is-fallback");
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
    hero.addEventListener("pointermove", move);
    hero.addEventListener("pointerleave", leave);
    canvas.addEventListener("webglcontextlost", contextLost);
    canvas.addEventListener("webglcontextrestored", setup);
    document.addEventListener("visibilitychange", update);
    reduced.addEventListener("change", setup);
    setup();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      observer.disconnect();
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
    <div className="hero-rays" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}
