'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { signatureSrc } from '../_lib/staff';

const W = 720;
const H = 240;
const STROKE = '#5138a1'; // same ink colour as the mobile pad

// Zero-dependency signature pad using Pointer Events (mouse, touch and stylus).
// Emits a PNG data URL, the same format the officer dashboard saves; lib/kewps8Html.ts renders it.
export default function SignaturePad({
  value,
  onChange,
}: {
  value: string;
  onChange: (dataUrl: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const dirty = useRef(false);
  const [hasInk, setHasInk] = useState(!!value);

  // Paint the saved signature (PNG or SVG data URL) when the value comes from outside
  const paintValue = useCallback((v: string) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, W, H);
    if (!v) return;
    const img = new window.Image();
    img.onload = () => {
      ctx.clearRect(0, 0, W, H);
      const ratio = Math.min(W / img.width, H / img.height) || 1;
      const w = img.width * ratio;
      const h = img.height * ratio;
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    };
    img.src = signatureSrc(v);
  }, []);

  useEffect(() => {
    if (dirty.current) return; // don't overwrite strokes the user is drawing
    paintValue(value);
    setHasInk(!!value);
  }, [value, paintValue]);

  const point = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * W,
      y: ((e.clientY - rect.top) / rect.height) * H,
    };
  };

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    dirty.current = true;
    const p = point(e);
    last.current = p;
    const ctx = e.currentTarget.getContext('2d');
    if (ctx) {
      ctx.fillStyle = STROKE;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    setHasInk(true);
  };

  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const ctx = e.currentTarget.getContext('2d');
    if (!ctx) return;
    const p = point(e);
    ctx.strokeStyle = STROKE;
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
  };

  const onUp = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    const canvas = canvasRef.current;
    if (canvas) onChange(canvas.toDataURL('image/png'));
  };

  const clear = () => {
    const ctx = canvasRef.current?.getContext('2d');
    ctx?.clearRect(0, 0, W, H);
    dirty.current = true;
    setHasInk(false);
    onChange('');
  };

  return (
    <div>
      <div className="relative overflow-hidden rounded-[14px] border-2 border-dashed border-[#c4b5fd] bg-white">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onPointerLeave={onUp}
          aria-label="Ruangan lukisan tandatangan"
          className="block h-[160px] w-full cursor-crosshair touch-none select-none"
        />
        {!hasInk && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center px-4 text-center text-[13px] text-[#9ca3af]">
            Lukis tandatangan anda di sini
          </p>
        )}
      </div>
      <div className="mt-2 flex justify-end">
        <button
          type="button"
          onClick={clear}
          className="px-2.5 py-1 text-[12px] font-bold text-[#dc2626] hover:underline"
        >
          Padam Tandatangan
        </button>
      </div>
    </div>
  );
}
