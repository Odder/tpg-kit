/**
 * Annotated-photo export: burns the numbered landmark pins and the solved
 * camera position into a PNG so the evidence can be shared as a single image.
 * Optionally stacks a capture of the map view (cones, rays, wedge — with the
 * DOM markers re-drawn, since they don't live on the WebGL canvas) beneath.
 */

export interface AnnotatePin {
  x: number;
  y: number;
  color: string;
  label: string;
  name?: string;
}

export interface AnnotateMapView {
  /** PNG capture of the map canvas. */
  dataUrl: string;
  /** Markers to re-draw, in pixels of that capture. */
  pins: AnnotatePin[];
}

export interface AnnotateOptions {
  imageUrl: string;
  pins: AnnotatePin[];
  /** Vertical alignment columns (image-x + color) from the solved bearings. */
  verticals?: { x: number; color: string }[];
  /** Map view to stack under the photo. */
  map?: AnnotateMapView;
  /** Footer line, e.g. "Camera at 55.6761, 12.5683 (±28 m) · heading 40° true". */
  footer?: string;
  /** Cap on output width, defaults to 2000px. */
  maxWidth?: number;
}

export async function renderAnnotatedPhoto(options: AnnotateOptions): Promise<Blob> {
  const img = await loadImage(options.imageUrl);
  const mapImg = options.map ? await loadImage(options.map.dataUrl) : null;
  const scale = Math.min(1, (options.maxWidth ?? 2000) / img.naturalWidth);
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const mapScale = mapImg ? w / mapImg.naturalWidth : 0;
  const mapH = mapImg ? Math.round(mapImg.naturalHeight * mapScale) : 0;
  const gap = mapImg ? Math.max(3, Math.round(w * 0.003)) : 0;
  const footerH = options.footer ? Math.max(36, Math.round(w * 0.025)) : 0;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h + gap + mapH + footerH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');

  ctx.drawImage(img, 0, 0, w, h);

  // Alignment columns go under the pins.
  for (const line of options.verticals ?? []) {
    ctx.strokeStyle = line.color;
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = Math.max(1, w * 0.0008);
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(line.x * scale, 0);
    ctx.lineTo(line.x * scale, h);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  const r = Math.max(9, Math.round(w * 0.008));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const pin of options.pins) {
    const x = pin.x * scale;
    const y = pin.y * scale;
    // Crosshair so the exact clicked pixel stays visible under the badge.
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = Math.max(1, r * 0.12);
    ctx.beginPath();
    ctx.moveTo(x - r * 2, y);
    ctx.lineTo(x + r * 2, y);
    ctx.moveTo(x, y - r * 2);
    ctx.lineTo(x, y + r * 2);
    ctx.stroke();
    // Badge offset above the point
    const by = y - r * 2.2;
    ctx.beginPath();
    ctx.arc(x, by, r, 0, 2 * Math.PI);
    ctx.fillStyle = pin.color;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1.5, r * 0.18);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.round(r * 1.15)}px Inter, system-ui, sans-serif`;
    ctx.fillText(pin.label, x, by + r * 0.05);
    if (pin.name) {
      ctx.font = `${Math.round(r * 1.05)}px Inter, system-ui, sans-serif`;
      const tw = ctx.measureText(pin.name).width;
      ctx.fillStyle = 'rgba(15,15,26,0.75)';
      ctx.fillRect(x + r * 1.4, by - r * 0.8, tw + r, r * 1.6);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.fillText(pin.name, x + r * 1.9, by + r * 0.05);
      ctx.textAlign = 'center';
    }
  }

  // Map view stacked beneath the photo, markers re-drawn on top.
  if (mapImg && options.map) {
    ctx.fillStyle = '#0f0f1a';
    ctx.fillRect(0, h, w, gap);
    const mapY = h + gap;
    ctx.drawImage(mapImg, 0, mapY, w, mapH);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const pin of options.map.pins) {
      const x = pin.x * mapScale;
      const y = mapY + pin.y * mapScale;
      if (y < mapY || y > mapY + mapH || x < 0 || x > w) continue;
      const badgeR = pin.label === '📷' ? r * 1.25 : r;
      ctx.beginPath();
      ctx.arc(x, y, badgeR, 0, 2 * Math.PI);
      ctx.fillStyle = pin.color;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.5, badgeR * 0.18);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${Math.round(badgeR * 1.1)}px Inter, system-ui, sans-serif`;
      ctx.fillText(pin.label, x, y + badgeR * 0.05);
    }
  }

  if (options.footer) {
    const footerY = h + gap + mapH;
    ctx.fillStyle = '#0f0f1a';
    ctx.fillRect(0, footerY, w, footerH);
    ctx.fillStyle = '#f1f5f9';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `${Math.round(footerH * 0.42)}px Inter, system-ui, sans-serif`;
    ctx.fillText(options.footer, Math.round(footerH * 0.4), footerY + footerH / 2, w - footerH * 0.8);
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG export failed'))), 'image/png');
  });
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load the photo'));
    img.src = url;
  });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
