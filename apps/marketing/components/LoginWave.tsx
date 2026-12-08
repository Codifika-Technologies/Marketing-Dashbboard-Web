'use client';

import { useEffect, useRef } from 'react';
import { createLoginWave, type LoginWaveRenderer } from '@/lib/login-wave';
import styles from './LoginWave.module.css';

const paths = Array.from({ length: 26 }, (_, row) => {
  const r = (row / 25) * 2 - 1;
  return Array.from({ length: 100 }, (_, index) => {
    const x = index / 99;
    const y =
      Math.sin(x * 5.4 + r * 0.6) * (0.18 + r * 0.055) +
      Math.sin(x * 2.8) * 0.08 +
      r * 0.19 * Math.cos(x * 3);
    return `${index ? 'L' : 'M'}${(x * 600).toFixed(2)},${(150 - y * 300).toFixed(2)}`;
  }).join(' ');
});

export default function LoginWave() {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = root.current;
    const surface = canvas.current;
    if (!element || !surface) return;
    const desktop = matchMedia('(min-width: 900px)');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const connection = (
      navigator as Navigator & {
        connection?: EventTarget & { saveData?: boolean };
      }
    ).connection;
    let renderer: LoginWaveRenderer | null = null;
    let visible = true;
    let unavailable = false;
    const dispose = () => {
      renderer?.dispose();
      renderer = null;
      element.dataset.renderer = 'fallback';
      element.dataset.active = 'false';
    };
    const sync = () => {
      if (!desktop.matches || reduced.matches || connection?.saveData) {
        dispose();
        return;
      }
      if (!renderer && !unavailable) {
        try {
          renderer = createLoginWave(surface);
        } catch {
          renderer = null;
        }
        unavailable = !renderer;
      }
      if (renderer) {
        const active = visible && !document.hidden;
        renderer.setRunning(active);
        element.dataset.renderer = 'webgl';
        element.dataset.active = String(active);
      } else {
        element.dataset.renderer = 'fallback';
        element.dataset.active = 'false';
      }
    };
    const lost = (event: Event) => {
      event.preventDefault();
      unavailable = true;
      dispose();
    };
    const restored = () => {
      unavailable = false;
      sync();
    };
    const intersection = new IntersectionObserver((entries) => {
      visible = entries[0]?.isIntersecting ?? false;
      sync();
    });
    const resize = new ResizeObserver(() => renderer?.resize());
    intersection.observe(element);
    resize.observe(element);
    desktop.addEventListener('change', sync);
    reduced.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    connection?.addEventListener('change', sync);
    surface.addEventListener('webglcontextlost', lost);
    surface.addEventListener('webglcontextrestored', restored);
    sync();
    return () => {
      intersection.disconnect();
      resize.disconnect();
      desktop.removeEventListener('change', sync);
      reduced.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
      connection?.removeEventListener('change', sync);
      surface.removeEventListener('webglcontextlost', lost);
      surface.removeEventListener('webglcontextrestored', restored);
      dispose();
    };
  }, []);

  return (
    <div className={styles.wave} ref={root} data-renderer="fallback">
      <svg
        className={styles.fallback}
        viewBox="0 0 600 300"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {paths.map((path, index) => (
          <path key={index} d={path} />
        ))}
      </svg>
      <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />
    </div>
  );
}
