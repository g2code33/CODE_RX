import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Loader2, RotateCcw, X, ZoomIn } from 'lucide-react';

/**
 * Choose the part of a photo that becomes the portrait.
 *
 * A founding seat's portrait is shown in a square card, a round-ish avatar and
 * a rectangle beside the name — so whatever a founder uploads gets cropped
 * whether we offer it or not. Offering it is the difference between "my face is
 * cut in half" and a picture they chose.
 *
 * The crop is real, not a suggestion: the square is re-drawn to a canvas at up
 * to 900×900 and exported as a JPEG, and that file is what is uploaded. Nothing
 * is stored that the founder has not seen, and the original never leaves the
 * browser.
 */

const OUTPUT = 900;

export interface PortraitCropResult {
  file: File;
  /** A local object URL for previews — revoked by the caller when done. */
  previewUrl: string;
}

export const PortraitCropper = ({
  file,
  seat,
  busy = false,
  onCancel,
  onConfirm,
  onError,
}: {
  file: File;
  seat: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (result: PortraitCropResult) => void;
  onError?: (message: string) => void;
}) => {
  const [src, setSrc] = useState('');
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState('');
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);

  // One preview per file, revoked when the file changes or the panel closes.
  // `createObjectURL` is the fast path; a data URL is the fallback for engines
  // that will not mint a blob URL for a File (some test hosts, older WebViews).
  useEffect(() => {
    let objectUrl = '';
    let cancelled = false;
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    try {
      objectUrl = URL.createObjectURL(file);
      setSrc(objectUrl);
    } catch {
      const reader = new FileReader();
      reader.onload = () => { if (!cancelled) setSrc(String(reader.result || '')); };
      reader.onerror = () => { if (!cancelled) setFailed('That file could not be read.'); };
      reader.readAsDataURL(file);
    }
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  useEffect(() => {
    if (!failed) return;
    onError?.(failed);
  }, [failed, onError]);

  const frame = 260; // on-screen crop square, in px

  /** Cover-fit size: the smaller side fills the square, then zoom multiplies. */
  const coverScale = natural.w && natural.h ? Math.max(frame / natural.w, frame / natural.h) : 1;
  const drawW = natural.w * coverScale * zoom;
  const drawH = natural.h * coverScale * zoom;

  const clamp = useCallback((next: { x: number; y: number }) => {
    const limitX = Math.max(0, (drawW - frame) / 2);
    const limitY = Math.max(0, (drawH - frame) / 2);
    return {
      x: Math.max(-limitX, Math.min(limitX, next.x)),
      y: Math.max(-limitY, Math.min(limitY, next.y)),
    };
  }, [drawW, drawH]);

  // Zooming out must not leave the picture parked outside the frame.
  useEffect(() => { setOffset((current) => clamp(current)); }, [clamp]);

  const startDrag = (clientX: number, clientY: number) => {
    dragRef.current = { x: clientX, y: clientY, ox: offset.x, oy: offset.y };
  };
  const moveDrag = (clientX: number, clientY: number) => {
    const start = dragRef.current;
    if (!start) return;
    setOffset(clamp({ x: start.ox + (clientX - start.x), y: start.oy + (clientY - start.y) }));
  };
  const endDrag = () => { dragRef.current = null; };

  const nudge = (dx: number, dy: number) => setOffset((current) => clamp({ x: current.x + dx, y: current.y + dy }));

  const confirm = () => {
    if (!natural.w || !natural.h) { setFailed('The photo is still loading. Try again in a moment.'); return; }
    setWorking(true);
    try {
      // The crop rectangle in the source image's own pixels.
      const scale = coverScale * zoom;
      const boxInSource = frame / scale;
      const centreX = natural.w / 2 - offset.x / scale;
      const centreY = natural.h / 2 - offset.y / scale;
      const sx = Math.max(0, Math.min(natural.w - boxInSource, centreX - boxInSource / 2));
      const sy = Math.max(0, Math.min(natural.h - boxInSource, centreY - boxInSource / 2));

      const image = document.querySelector(`img[data-portrait-source="${seat}"]`) as HTMLImageElement | null;
      if (!image) throw new Error('The photo could not be read.');

      const canvas = document.createElement('canvas');
      canvas.width = OUTPUT;
      canvas.height = OUTPUT;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('This browser cannot crop images.');
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, OUTPUT, OUTPUT);
      ctx.drawImage(image, sx, sy, boxInSource, boxInSource, 0, 0, OUTPUT, OUTPUT);

      const finish = (blob: Blob | null) => {
        if (!blob) { setFailed('The cropped photo could not be prepared.'); setWorking(false); return; }
        const cropped = new File([blob], `portrait-${seat}.jpg`, { type: 'image/jpeg' });
        let previewUrl = '';
        try { previewUrl = URL.createObjectURL(cropped); } catch { previewUrl = ''; }
        setWorking(false);
        onConfirm({ file: cropped, previewUrl });
      };
      if (typeof canvas.toBlob === 'function') canvas.toBlob(finish, 'image/jpeg', 0.9);
      else finish(null);
    } catch (error: any) {
      setFailed(error?.message || 'The photo could not be cropped.');
      setWorking(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] grid place-items-center bg-[#06110a]/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Crop your portrait"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-emerald-100 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-emerald-100 px-5 py-3">
          <div>
            <p className="text-[0.6rem] font-black uppercase tracking-[0.18em] text-emerald-700">Portrait</p>
            <h3 className="text-base font-black tracking-tight text-slate-900">Choose the crop</h3>
          </div>
          <button type="button" onClick={onCancel} aria-label="Cancel cropping" className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 py-4">
          <div
            ref={frameRef}
            className="relative mx-auto touch-none overflow-hidden rounded-2xl border border-slate-200 bg-slate-100"
            style={{ width: frame, height: frame, cursor: dragRef.current ? 'grabbing' : 'grab' }}
            onMouseDown={(event) => { event.preventDefault(); startDrag(event.clientX, event.clientY); }}
            onMouseMove={(event) => moveDrag(event.clientX, event.clientY)}
            onMouseUp={endDrag}
            onMouseLeave={endDrag}
            onTouchStart={(event) => { const touch = event.touches[0]; if (touch) startDrag(touch.clientX, touch.clientY); }}
            onTouchMove={(event) => { const touch = event.touches[0]; if (touch) { event.preventDefault(); moveDrag(touch.clientX, touch.clientY); } }}
            onTouchEnd={endDrag}
          >
            {src && (
              <img
                src={src}
                alt="Your photo, before cropping"
                data-portrait-source={seat}
                draggable={false}
                loading="eager"
                decoding="async"
                onLoad={(event) => {
                  const image = event.currentTarget;
                  setNatural({ w: image.naturalWidth, h: image.naturalHeight });
                }}
                onError={() => setFailed('That file could not be opened as an image.')}
                className="pointer-events-none absolute left-1/2 top-1/2 max-w-none select-none"
                style={{
                  width: drawW || undefined,
                  height: drawH || undefined,
                  transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
                }}
              />
            )}
            {/* The rule-of-thirds guides, so a face is not cropped at the eye line. */}
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute inset-x-0 top-1/3 border-t border-white/40" />
              <div className="absolute inset-x-0 top-2/3 border-t border-white/40" />
              <div className="absolute inset-y-0 left-1/3 border-l border-white/40" />
              <div className="absolute inset-y-0 left-2/3 border-l border-white/40" />
            </div>
            <div className="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-inset ring-emerald-500/70" />
          </div>

          <p className="mt-3 text-center text-[0.62rem] font-semibold text-slate-500">
            Drag to move the photo. This square is exactly what visitors see.
          </p>

          <label className="mt-4 flex items-center gap-3">
            <ZoomIn className="h-4 w-4 shrink-0 text-slate-500" />
            <input
              type="range"
              min={1}
              max={3}
              step={0.01}
              value={zoom}
              onChange={(event) => setZoom(Number(event.target.value))}
              aria-label="Zoom the photo"
              className="h-1.5 w-full accent-emerald-700"
            />
            <span className="w-10 shrink-0 text-right text-[0.62rem] font-black text-slate-500">{zoom.toFixed(1)}×</span>
          </label>

          <div className="mt-3 flex items-center justify-center gap-2">
            <button type="button" onClick={() => nudge(0, -12)} className="rounded-lg border border-slate-200 px-2.5 py-1 text-[0.62rem] font-black text-slate-600 hover:bg-slate-50" aria-label="Move photo up">↑</button>
            <button type="button" onClick={() => nudge(0, 12)} className="rounded-lg border border-slate-200 px-2.5 py-1 text-[0.62rem] font-black text-slate-600 hover:bg-slate-50" aria-label="Move photo down">↓</button>
            <button type="button" onClick={() => nudge(-12, 0)} className="rounded-lg border border-slate-200 px-2.5 py-1 text-[0.62rem] font-black text-slate-600 hover:bg-slate-50" aria-label="Move photo left">←</button>
            <button type="button" onClick={() => nudge(12, 0)} className="rounded-lg border border-slate-200 px-2.5 py-1 text-[0.62rem] font-black text-slate-600 hover:bg-slate-50" aria-label="Move photo right">→</button>
            <button
              type="button"
              onClick={() => { setZoom(1); setOffset({ x: 0, y: 0 }); }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[0.62rem] font-black text-slate-600 hover:bg-slate-50"
            >
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-emerald-100 bg-slate-50 px-5 py-3">
          <button type="button" onClick={onCancel} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-600 hover:bg-slate-100">
            Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={busy || working || !natural.w}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-black text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            {busy || working ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            {busy ? 'Uploading…' : working ? 'Cropping…' : 'Use this crop'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default PortraitCropper;
