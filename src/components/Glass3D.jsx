import { useEffect, useRef, useState } from 'react';

/**
 * Interactive 3D Liquid-Glass Geometric Core rendered on HTML5 Canvas.
 * Supports pointer-drag rotation, hover parallax, depth-sorted translucent facets,
 * and glowing orbital nodes.
 */
export function WorkspaceCore3D({ className = '', size = 220 }) {
  const canvasRef = useRef(null);
  const pointerRef = useRef({ down: false, lastX: 0, lastY: 0, rotX: 0.42, rotY: 0.65, vx: 0.004, vy: 0.008 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let rafId = 0;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    // Build icosahedron vertices & faces
    const t = (1 + Math.sqrt(5)) / 2;
    const rawVerts = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ].map(([x, y, z]) => {
      const len = Math.hypot(x, y, z);
      return [x / len, y / len, z / len];
    });

    const faces = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];

    const orbitNodes = Array.from({ length: 6 }, (_, i) => ({
      angle: (i * Math.PI * 2) / 6,
      tilt: (i % 2 === 0 ? 1 : -1) * 0.55,
      radius: size * 0.36 + (i % 3) * 8,
      speed: 0.012 + i * 0.002,
      color: i % 2 === 0 ? '#22d3a5' : '#60a5fa',
    }));

    const project = ([x, y, z], rx, ry, scale) => {
      const cy = Math.cos(ry);
      const sy = Math.sin(ry);
      const x1 = x * cy - z * sy;
      const z1 = x * sy + z * cy;

      const cx = Math.cos(rx);
      const sx = Math.sin(rx);
      const y2 = y * cx - z1 * sx;
      const z2 = y * sx + z1 * cx;

      const persp = 3.2 / (3.2 - z2);
      return {
        x: size / 2 + x1 * scale * persp,
        y: size / 2 + y2 * scale * persp,
        z: z2,
      };
    };

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const render = () => {
      const p = pointerRef.current;
      if (!p.down && !reducedMotion) {
        p.rotY += p.vy;
        p.rotX += p.vx * 0.35;
      }

      ctx.clearRect(0, 0, size, size);

      // Ambient glow core
      const glow = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size * 0.45);
      glow.addColorStop(0, 'rgba(34, 211, 165, 0.28)');
      glow.addColorStop(0.55, 'rgba(59, 130, 246, 0.14)');
      glow.addColorStop(1, 'rgba(15, 23, 42, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, size, size);

      const radius = size * 0.24;
      const projVerts = rawVerts.map((v) => project(v, p.rotX, p.rotY, radius));

      // Depth-sort faces
      const sortedFaces = faces
        .map((f) => {
          const v0 = projVerts[f[0]];
          const v1 = projVerts[f[1]];
          const v2 = projVerts[f[2]];
          const avgZ = (v0.z + v1.z + v2.z) / 3;
          return { f, v0, v1, v2, avgZ };
        })
        .sort((a, b) => a.avgZ - b.avgZ);

      for (const item of sortedFaces) {
        const { v0, v1, v2, avgZ } = item;
        const light = Math.max(0.18, Math.min(0.92, (avgZ + 1) * 0.48));
        ctx.beginPath();
        ctx.moveTo(v0.x, v0.y);
        ctx.lineTo(v1.x, v1.y);
        ctx.lineTo(v2.x, v2.y);
        ctx.closePath();

        ctx.fillStyle = `rgba(34, 211, 165, ${(0.08 + light * 0.18).toFixed(3)})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(186, 245, 230, ${(0.2 + light * 0.45).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Orbit rings & nodes
      orbitNodes.forEach((node) => {
        if (!reducedMotion) node.angle += node.speed;
        const ox = Math.cos(node.angle) * node.radius;
        const oy = Math.sin(node.angle) * Math.sin(node.tilt) * node.radius * 0.55;
        const oz = Math.sin(node.angle) * Math.cos(node.tilt);
        const px = size / 2 + ox;
        const py = size / 2 + oy;

        ctx.beginPath();
        ctx.arc(px, py, oz > 0 ? 4.2 : 2.6, 0, Math.PI * 2);
        ctx.fillStyle = node.color;
        ctx.shadowColor = node.color;
        ctx.shadowBlur = 10;
        ctx.fill();
        ctx.shadowBlur = 0;
      });

      rafId = requestAnimationFrame(render);
    };

    render();
    return () => cancelAnimationFrame(rafId);
  }, [size]);

  const onPointerDown = (e) => {
    pointerRef.current.down = true;
    pointerRef.current.lastX = e.clientX;
    pointerRef.current.lastY = e.clientY;
  };
  const onPointerMove = (e) => {
    if (!pointerRef.current.down) return;
    const dx = e.clientX - pointerRef.current.lastX;
    const dy = e.clientY - pointerRef.current.lastY;
    pointerRef.current.rotY += dx * 0.012;
    pointerRef.current.rotX += dy * 0.012;
    pointerRef.current.lastX = e.clientX;
    pointerRef.current.lastY = e.clientY;
  };
  const onPointerUp = () => {
    pointerRef.current.down = false;
  };

  return (
    <div
      className={`relative select-none flex flex-col items-center justify-center ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerUp}
      title="Drag to rotate workspace core"
    >
      <canvas
        ref={canvasRef}
        style={{ width: size, height: size }}
        className="cursor-grab active:cursor-grabbing"
      />
    </div>
  );
}

/**
 * Interactive 3D Perspective Tilt Glass Card with cursor-following specular sheen.
 */
export function TiltGlassCard({ children, className = '', onClick, maxTilt = 5 }) {
  const cardRef = useRef(null);
  const [style, setStyle] = useState({});
  const [sheen, setSheen] = useState({ x: 50, y: 50, opacity: 0 });

  const handleMove = (e) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const tiltY = (px - 0.5) * maxTilt * 2;
    const tiltX = (0.5 - py) * maxTilt * 2;
    setStyle({
      transform: `perspective(950px) rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg) translateZ(4px)`,
    });
    setSheen({ x: px * 100, y: py * 100, opacity: 1 });
  };

  const handleLeave = () => {
    setStyle({
      transform: 'perspective(950px) rotateX(0deg) rotateY(0deg) translateZ(0px)',
    });
    setSheen((s) => ({ ...s, opacity: 0 }));
  };

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      onClick={onClick}
      style={style}
      className={`relative glass-surface glass-tilt-card overflow-hidden ${className}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-300"
        style={{
          opacity: sheen.opacity,
          background: `radial-gradient(280px circle at ${sheen.x}% ${sheen.y}%, rgba(255,255,255,0.22), transparent 60%)`,
        }}
      />
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}
