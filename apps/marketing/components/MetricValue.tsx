'use client';
import { useEffect, useRef } from 'react';
export default function MetricValue({ value }: { value: string }) {
  const text = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = text.current;
    if (!node || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const target = Number(value.replace(/[^0-9]/g, ''));
    if (!Number.isFinite(target) || target === 0) return;
    const start = performance.now();
    let frame = 0;
    const draw = (time: number) => {
      const progress = Math.min(1, (time - start) / 750);
      const amount = Math.round(target * (1 - (1 - progress) ** 3));
      node.textContent =
        progress === 1
          ? value
          : `${value.trim().startsWith('$') ? '$' : ''}${new Intl.NumberFormat('es-MX').format(amount)}`;
      if (progress < 1) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      node.textContent = value;
    };
  }, [value]);
  return (
    <strong>
      <span className="sr-only">{value}</span>
      <span ref={text} aria-hidden="true">
        {value}
      </span>
    </strong>
  );
}
