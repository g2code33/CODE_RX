import { useMemo, useState } from 'react';
import { Check, Copy, Download, Link2, Loader2, ScanLine, Share2 } from 'lucide-react';
import { encodeQr } from '../lib/qr';

/**
 * A founding seat's own address, as a link and as a QR code a phone can scan.
 *
 * Two audiences, one component, because they must never disagree:
 *
 *   • a visitor can scan it, copy it, and hand it on — this is how someone
 *     reaches a founding leader directly instead of through the general
 *     contact page;
 *   ·  the founder sees the same thing and can download it for a printed card
 *     or a story post.
 *
 * The QR is not an image of a QR code: `src/lib/qr.ts` builds the real matrix
 * (byte mode, level M, verified against a reference implementation), and the
 * SVG draws that matrix. A camera decodes it. The PNG download rasterises the
 * same matrix, so the file someone saves is the same code they scanned.
 */

export const founderShareUrl = (seat: string): string => {
  const path = `/#founders/${encodeURIComponent(seat)}`;
  if (typeof window === 'undefined') return path;
  return `${window.location.origin}${path}`;
};

export const FounderShare = ({
  seat,
  label,
  compact = false,
}: {
  seat: string;
  /** The seat's name, used for the caption and the downloaded file. */
  label: string;
  /** A single row, for use inside the roster cards. */
  compact?: boolean;
}) => {
  const url = useMemo(() => founderShareUrl(seat), [seat]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const qr = useMemo(() => {
    try { return encodeQr(url); } catch { return null; }
  }, [url]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setNote('Link copied');
    } catch {
      // Clipboard access is blocked in some browsers and in any insecure
      // context; fall back to a selected text field rather than failing.
      try {
        const area = document.createElement('textarea');
        area.value = url;
        area.setAttribute('readonly', 'true');
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        setNote(ok ? 'Link copied' : 'Press and hold the link to copy it');
      } catch {
        setNote('Press and hold the link to copy it');
      }
    }
    window.setTimeout(() => setNote(''), 2600);
  };

  const share = async () => {
    const data = { title: `${label} — CODE Rx Society`, text: `${label} on CODE Rx Society`, url };
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try { await navigator.share(data); return; } catch { /* the user cancelled, or the browser refused */ }
    }
    await copy();
  };

  const download = () => {
    if (!qr) { setNote('The QR code could not be built for this link.'); return; }
    setBusy(true);
    try {
      const quiet = 4;
      const scale = 10;
      const dim = (qr.size + quiet * 2) * scale;
      const header = 74;
      const footer = 46;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) { setNote('This browser cannot export an image — screenshot the code instead.'); return; }
      canvas.width = dim;
      canvas.height = dim + header + footer;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
      ctx.fillText(label, canvas.width / 2, header / 2, canvas.width - 24);

      ctx.fillStyle = '#000000';
      for (let row = 0; row < qr.size; row += 1) {
        for (let col = 0; col < qr.size; col += 1) {
          if (qr.dark[row][col]) ctx.fillRect((col + quiet) * scale, header + (row + quiet) * scale, scale, scale);
        }
      }

      ctx.fillStyle = '#15803d';
      ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
      ctx.fillText('Scan to open this founding page', canvas.width / 2, canvas.height - footer / 2, canvas.width - 24);

      canvas.toBlob((blob) => {
        if (!blob) { setNote('The image could not be exported.'); return; }
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `code-rx-${seat}-qr.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 2000);
      }, 'image/png');
    } finally {
      setBusy(false);
    }
  };

  if (!qr) {
    return (
      <p className="text-[0.62rem] font-semibold text-[#64748b]">
        The QR code could not be built. The link still works:{' '}
        <a href={url} className="font-black text-[#15803d] hover:underline">{url}</a>
      </p>
    );
  }

  const quiet = 4;
  const dim = qr.size + quiet * 2;

  if (compact) {
    return (
      <div className="flex items-center gap-3">
        <svg
          viewBox={`0 0 ${dim} ${dim}`}
          className="h-16 w-16 shrink-0 rounded-lg bg-white p-1"
          shapeRendering="crispEdges"
          role="img"
          aria-label={`QR code that opens ${label}'s founding page`}
        >
          <rect width={dim} height={dim} fill="#ffffff" />
          {qr.dark.flatMap((rowCells, row) => rowCells.map((cell, col) => (cell ? (
            <rect key={`${row}-${col}`} x={quiet + col} y={quiet + row} width={1} height={1} fill="#000000" />
          ) : null)))}
        </svg>
        <div className="min-w-0">
          <p className="text-[0.58rem] font-black uppercase tracking-[0.16em] text-[#15803d]">Scan to reach this seat</p>
          <p className="mt-0.5 truncate text-[0.62rem] font-semibold text-[#475569]">/#founders/{seat}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="brand-card min-w-0 p-5 sm:p-7" data-founder-share={seat}>
      <div className="flex items-center gap-2">
        <ScanLine className="h-3.5 w-3.5 text-[#15803d]" />
        <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">This page, as a link &amp; QR</span>
      </div>

      <svg
        viewBox={`0 0 ${dim} ${dim}`}
        className="mx-auto mt-5 block aspect-square h-auto w-full max-w-[10rem] rounded-xl border border-[#16a34a]/20 bg-white p-2"
        shapeRendering="crispEdges"
        role="img"
        aria-label={`QR code that opens ${label}'s founding page`}
      >
        <rect width={dim} height={dim} fill="#ffffff" />
        {qr.dark.flatMap((rowCells, row) => rowCells.map((cell, col) => (cell ? (
          <rect key={`${row}-${col}`} x={quiet + col} y={quiet + row} width={1} height={1} fill="#000000" />
        ) : null)))}
      </svg>

      <p className="mt-3 text-center text-[0.62rem] font-semibold leading-5 text-[#475569]">
        Point a phone camera at it. It opens this page directly — no searching.
      </p>

      <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#16a34a]/25 bg-[#f8fafc] px-3 py-2">
        <Link2 className="h-3.5 w-3.5 shrink-0 text-[#15803d]" />
        {/* A real link, so it can also be long-pressed and copied by hand. */}
        <a href={url} className="min-w-0 flex-1 truncate text-[0.68rem] font-semibold text-[#0f172a] hover:underline">{url}</a>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => void copy()} className="brand-button brand-button--ghost brand-button--small justify-center">
          {note === 'Link copied' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {note === 'Link copied' ? 'Copied' : 'Copy link'}
        </button>
        <button type="button" onClick={() => void share()} className="brand-button brand-button--ghost brand-button--small justify-center">
          <Share2 className="h-3.5 w-3.5" /> Share
        </button>
        <button
          type="button"
          onClick={download}
          disabled={busy}
          className="brand-button brand-button--ghost brand-button--small col-span-2 justify-center disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          Download the QR image
        </button>
      </div>

      {note && note !== 'Link copied' && (
        <p className="mt-2 text-center text-[0.62rem] font-semibold text-[#92400e]">{note}</p>
      )}
    </div>
  );
};

export default FounderShare;
