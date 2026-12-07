import { GDP_STYLE_TEMPLATES } from './customStudioStyleTemplates.js';
import { paintPremiumTextGlyph, premiumTextPreset } from './customStudioV2PremiumTextStyles.js';
import { getQuickDesignPhaseCLayout, getQuickDesignPhaseCRenderOrder } from './quickDesignPhaseCLayout.js';

export const QUICK_DESIGN_MAX_PHOTOS = 5;
export const QUICK_DESIGN_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const QUICK_DESIGN_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const QUICK_DESIGN_BACKGROUNDS = GDP_STYLE_TEMPLATES.filter((item) =>
  item.category === 'photo_bootleg' &&
  ['flame-ice', 'flame-neon', 'flame-heatwave', 'flame-inferno', 'flame-toxic', 'chrome-galaxy-cosmic-violet', 'chrome-galaxy-emerald-rush', 'cosmic-storm-neon-violet', 'cosmic-storm-toxic-green', 'cosmic-storm-firestorm', 'cosmic-storm-ice-storm', 'cosmic-storm-solar-gold'].includes(item.id)
);

// A3 portrait at 300 pixels per inch. Preview shares its aspect ratio.
const PREVIEW_W = 750;
const PREVIEW_H = 1061;
export const QUICK_DESIGN_PRINT_SIZE = Object.freeze({
  widthMm: 297, heightMm: 420,
  widthIn: 297 / 25.4, heightIn: 420 / 25.4,
  targetWidthPx: 3508, targetHeightPx: 4961,
  previewWidthPx: PREVIEW_W, previewHeightPx: PREVIEW_H,
});

/**
 * Place the customized name directly ABOVE the upper photo, not floating
 * in the old large empty area. Use the actual 1–5 image hero layout so that
 * changing the number of photos preserves a visually connected composition.
 * A curved headline's last letter strokes can sit close to the subject glow.
 */
// Owner-approved tighter gap: about 0.1 inch between the VISIBLE letter edge
// and the upper photo/keyline, rather than the earlier half-inch of empty art.
export const QUICK_DESIGN_NAME_PHOTO_GAP_IN = 0.1;
export const QUICK_DESIGN_NAME_PHOTO_GAP_PX = Math.round(PREVIEW_H * 2.54 / 420);

export function getQuickDesignHeadlineY(photoCount = 1, metrics = null) {
  const hero = getQuickDesignPhaseCLayout(photoCount)[0];
  const baseY = Math.round(PREVIEW_H * (hero.y - .047));
  const top = metrics?.photoTop;
  const bottom = metrics?.nameBottom;
  if (!Number.isFinite(top) || !Number.isFinite(bottom)) return baseY;
  // Measure the REAL curved/straight glyph edge, not an assumed baseline:
  // letter contours and font size can change considerably with each choice.
  const adjustedY = baseY + top - QUICK_DESIGN_NAME_PHOTO_GAP_PX - bottom;
  return Math.round(Math.max(90, Math.min(PREVIEW_H * .54, adjustedY)));
}
// Five distinct free OFL-licensed Google Fonts with system fallbacks.
export const QUICK_DESIGN_FONTS = Object.freeze([
  { id: 'varsity', label: 'Heavy Varsity', family: 'Alfa Slab One', css: '"Alfa Slab One", Georgia, serif', weight: '400' },
  { id: 'impact', label: 'Street Impact', family: 'Anton', css: '"Anton", Impact, sans-serif', weight: '400' },
  { id: 'black', label: 'Retro Block', family: 'Bebas Neue', css: '"Bebas Neue", Impact, sans-serif', weight: '400' },
  { id: 'serif', label: 'Vintage Varsity', family: 'Graduate', css: '"Graduate", Georgia, serif', weight: '400' },
  { id: 'rounded', label: 'Bold Retro', family: 'Bangers', css: '"Bangers", Impact, sans-serif', weight: '400' },
  { id: 'typewriter', label: 'Old School', family: 'Rye', css: '"Rye", Georgia, serif', weight: '400' },
]);

export function validateQuickDesignFile(file) {
  if (!file || !QUICK_DESIGN_MIME_TYPES.has(file.type)) return 'Choose a JPG, PNG or WebP image.';
  if (!file.size || file.size > QUICK_DESIGN_MAX_FILE_BYTES) return 'Each photo must be no larger than 10 MB.';
  return '';
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('One of the images could not be opened. Please use JPG, PNG or WebP.'));
    image.src = src;
  });
}

function roundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawContain(ctx, img, x, y, w, h) {
  const sw = img.naturalWidth || img.width;
  const sh = img.naturalHeight || img.height;
  const ratio = Math.min(w / sw, h / sh);
  ctx.drawImage(img, x + (w - sw * ratio) / 2, y + (h - sh * ratio) / 2, sw * ratio, sh * ratio);
}

/**
 * Fit a complete source photograph into its allotted subject slot without
 * cropping. For true transparent cutouts, first trim empty alpha padding.
 * This prevents clipped faces from cover-style scaling on tall/wide photos.
 * Face recognition is not implied: review is still necessary.
 */
export function getQuickDesignSubjectFit(sourceWidth, sourceHeight, targetWidth, targetHeight, bounds = null) {
  const sourceW = Math.max(1, Number(sourceWidth) || 1);
  const sourceH = Math.max(1, Number(sourceHeight) || 1);
  const width = Math.max(1, Number(targetWidth) || 1);
  const height = Math.max(1, Number(targetHeight) || 1);
  const crop = bounds || { x: 0, y: 0, w: sourceW, h: sourceH };
  const scale = Math.min(width * .98 / Math.max(1, crop.w), height * .98 / Math.max(1, crop.h));
  const imageW = crop.w * scale;
  const imageH = crop.h * scale;
  return { crop, imageW, imageH, x: (width - imageW) / 2, y: (height - imageH) / 2 };
}

// Subject-first Phase E painter. Both opaque photos and transparent cutouts
// preserve their complete visible anatomy; only empty alpha margins are trimmed.

function trimmedAlphaBounds(image) {
  const sw = image.naturalWidth || image.width || 1;
  const sh = image.naturalHeight || image.height || 1;
  const preview = document.createElement('canvas');
  preview.width = 160;
  preview.height = 160;
  const sample = preview.getContext('2d', { willReadFrequently: true });
  if (!sample) return null;
  sample.drawImage(image, 0, 0, preview.width, preview.height);
  const pixels = sample.getImageData(0, 0, preview.width, preview.height).data;
  let minX = preview.width, minY = preview.height, maxX = -1, maxY = -1;
  let transparent = 0, visible = 0;
  for (let y = 0; y < preview.height; y += 2) {
    for (let x = 0; x < preview.width; x += 2) {
      const alpha = pixels[(y * preview.width + x) * 4 + 3];
      if (alpha < 24) { transparent += 1; continue; }
      visible += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  // Opaque JPEGs and mostly-solid PNGs must not receive a rectangular
  // silhouette outline. A cutout needs a meaningful visible shape.
  if (transparent < 180 || visible < 16 || maxX < minX || maxY < minY) return null;
  const gutter = 3;
  const x0 = Math.max(0, minX - gutter) / preview.width * sw;
  const y0 = Math.max(0, minY - gutter) / preview.height * sh;
  const x1 = Math.min(preview.width, maxX + gutter + 2) / preview.width * sw;
  const y1 = Math.min(preview.height, maxY + gutter + 2) / preview.height * sh;
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

function paintPortrait(ctx, image, slot, borderColor) {
  const x = slot.x * PREVIEW_W;
  const y = slot.y * PREVIEW_H;
  const w = slot.w * PREVIEW_W;
  const h = slot.h * PREVIEW_H;
  // High-resolution A3 output must rasterize the original photo directly at
  // export resolution, not upscale a tiny intermediate 750px preview layer.
  const detailScale = Math.max(1, ctx.getTransform().a);
  const layer = document.createElement('canvas');
  layer.width = Math.max(1, Math.ceil(w * detailScale));
  layer.height = Math.max(1, Math.ceil(h * detailScale));
  const layerCtx = layer.getContext('2d', { alpha: true, willReadFrequently: true });
  if (!layerCtx) return;
  layerCtx.scale(detailScale, detailScale);
  const sw = image.naturalWidth || image.width || 1;
  const sh = image.naturalHeight || image.height || 1;
  const cutoutBounds = trimmedAlphaBounds(image);
  const crop = cutoutBounds || { x: 0, y: 0, w: sw, h: sh };

  // Preserve FULL face/subject framing even for opaque portrait images.
  // Never use cover/crop for pet or human source photos.
  const fitted = getQuickDesignSubjectFit(sw, sh, w, h, crop);
  layerCtx.drawImage(image, fitted.crop.x, fitted.crop.y, fitted.crop.w, fitted.crop.h,
    fitted.x, fitted.y, fitted.imageW, fitted.imageH);

  // Preserve fur colour and texture while cutting away the translucent matte.
  const stripHeight = 128;
  for (let top = 0; top < layer.height; top += stripHeight) {
    const strip = layerCtx.getImageData(0, top, layer.width, Math.min(stripHeight, layer.height - top));
    const pixels = strip.data;
    for (let i = 0; i < pixels.length; i += 4) {
      if (!pixels[i + 3]) continue;
      pixels[i + 3] = pixels[i + 3] < 100 ? 0 : 255;
      const luma = .2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2];
      for (let c = 0; c < 3; c++) pixels[i + c] = luma + (pixels[i + c] - luma) * 1.08;
    }
    layerCtx.putImageData(strip, 0, top);
  }

  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(slot.angle);
  // Offset a flat silhouette to follow the actual fur, ears and clothing.
  // An opaque original gets a clean photo frame around its fitted bounds.
  const mask = document.createElement('canvas');
  mask.width = layer.width;
  mask.height = layer.height;
  const maskCtx = mask.getContext('2d');
  maskCtx.drawImage(layer, 0, 0);
  maskCtx.globalCompositeOperation = 'source-in';
  for (const [color, radius] of [['#291329', 4.5], [borderColor, 2.8]]) {
    maskCtx.fillStyle = color;
    maskCtx.fillRect(0, 0, mask.width, mask.height);
    for (let step = 0; step < 12; step++) {
      const angle = step * Math.PI / 6;
      ctx.drawImage(mask, -w / 2 + radius * Math.cos(angle), -h / 2 + radius * Math.sin(angle), w, h);
    }
  }
  ctx.drawImage(layer, -w / 2, -h / 2, w, h);
  ctx.restore();
}

/**
 * Phase K: preserve the FULL original storm bitmap and compress ONLY its
 * upper sides toward the artwork center. We use a continuously changing
 * horizontal scale, never a rectangular mask or destructive source crop.
 * The entire previously visible bitmap region is mapped into each stripe.
 * Above the pets the storm is about 28% narrower, smoothly returning to
 * its original full width below them. Pets and typography are unaffected.
 */
export function getQuickDesignStormTopScale(normalizedY) {
  const y = Math.max(0, Math.min(1, Number(normalizedY) || 0));
  const t = Math.max(0, Math.min(1, (y - .32) / .36));
  const smooth = t * t * (3 - 2 * t);
  return .90 + .10 * smooth;
}

/**
 * Phase K visual correction: retain the selected GDP storm/flame background,
 * but give it an ORGANIC PRINT-SHAPED silhouette behind the subject collage.
 * The previous fully opaque central poster produced a conspicuous rectangular
 * block above the pets. Here the upper contour follows a rounded shoulder,
 * both sides feather out and the lower tail tapers without a hard edge.
 *
 * Only the background layer is affected. Original photos, name lettering,
 * keylines, print positions and requested A3 dimensions remain untouched.
 */
export function getQuickDesignDTFStormAlpha(alpha, normalizedX, normalizedY) {
  const a = Math.max(0, Math.min(255, Number(alpha) || 0));
  if (a <= 12) return 0;
  const x = Math.max(0, Math.min(1, Number(normalizedX) || 0));
  const y = Math.max(0, Math.min(1, Number(normalizedY) || 0));
  const smoothstep = (low, high, value) => {
    const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
    return t * t * (3 - 2 * t);
  };
  // Rounded organic upper shoulders, never the straight top of a rectangle.
  // Preserve the selected background's flame/energy behind the upper dog.
  const shoulders = Math.pow(Math.abs(x * 2 - 1), 1.45);
  const irregularity = .012 * Math.sin(12 * x + 1.2) + .008 * Math.sin(23 * x);
  const top = smoothstep(.005 + .11 * shoulders + irregularity,
    .065 + .12 * shoulders + irregularity, y);
  // Side contours fade gradually into the garment: no inked rectangular edge.
  const sides = smoothstep(.015, .12, x) *
    (1 - smoothstep(.88, .985, x));
  // Bottom fade removes the visible rectangular foot and excess ink coverage.
  const bottom = 1 - smoothstep(.89, .995, y);
  // Phase L: show most of the original selected backdrop behind the pets,
  // while rounded contours prevent a flat poster rectangle at the perimeter.
  const masked = a * top * sides * bottom;
  return masked >= 95 ? 255 : 0;
}

/**
 * Draw every source horizontal stripe into a narrower DESTINATION near the
 * top, while retaining all the previously visible source pixels. A3 uses
 * small, native-resolution stripes and no bitmap enlargement from previews.
 */
function drawQuickDesignCompressedStorm(bg, background, sourceWidth, sourceHeight, coverScale) {
  const sourceX = Math.max(0, (sourceWidth * coverScale - PREVIEW_W) / (2 * coverScale));
  const sourceW = PREVIEW_W / coverScale;
  const sourceY0 = PREVIEW_H - sourceHeight * coverScale;
  const stripe = 2;
  for (let y = 0; y < PREVIEW_H; y += stripe) {
    const h = Math.min(stripe, PREVIEW_H - y);
    const srcY = (y - sourceY0) / coverScale;
    const srcH = h / coverScale;
    const ratio = getQuickDesignStormTopScale((y + h / 2) / PREVIEW_H);
    const w = PREVIEW_W * ratio;
    const x = (PREVIEW_W - w) / 2;
    bg.drawImage(background, sourceX, srcY, sourceW, srcH, x, y, w, h);
  }
}

// Map only the flame texture. Customer photo pixels never enter this pass.
function flamePalette(source) {
  let stops;
  if (source.endsWith('/flame-ice.webp')) {
    stops = [[32, 6, 77], [112, 16, 236], [58, 25, 206], [0, 134, 241], [0, 246, 214], [213, 255, 48], [243, 255, 241]];
  } else if (source.endsWith('/flame-inferno.webp')) {
    stops = [[58, 0, 19], [139, 0, 36], [218, 13, 28], [249, 69, 5], [255, 158, 4], [255, 219, 36], [255, 248, 181]];
  } else {
    return null;
  }
  return Array.from({ length: 256 }, (_, light) => {
    const position = light / 255 * (stops.length - 1);
    const left = Math.min(Math.floor(position), stops.length - 2);
    return stops[left].map((channel, i) => channel + (stops[left + 1][i] - channel) * (position - left));
  });
}

function cleanQuickDesignDTFStormLayer(bg, width, height, palette) {
  // Small row strips avoid a single 70MB+ getImageData allocation during A3.
  // Pixel-coordinate masks have the SAME proportions on preview and A3.
  const contour = new Path2D();
  const stripHeight = 128;
  for (let y0 = 0; y0 < height; y0 += stripHeight) {
    const rows = Math.min(stripHeight, height - y0);
    const strip = bg.getImageData(0, y0, width, rows);
    const rgba = strip.data;
    for (let row = 0; row < rows; row++) {
      let left = width;
      let right = -1;
      const ny = (y0 + row + 0.5) / height;
      for (let col = 0; col < width; col++) {
        const i = (row * width + col) * 4 + 3;
        const alpha = rgba[i];
        if (!alpha) continue;
        if (palette) {
          const light = Math.round(.30 * rgba[i - 3] + .56 * rgba[i - 2] + .14 * rgba[i - 1]);
          const color = palette[light];
          rgba[i - 3] = color[0];
          rgba[i - 2] = color[1];
          rgba[i - 1] = color[2];
        } else {
          const luma = .2126 * rgba[i - 3] + .7152 * rgba[i - 2] + .0722 * rgba[i - 1];
          for (let c = i - 3; c < i; c++) rgba[c] = luma + (rgba[c] - luma) * 1.25;
        }
        rgba[i] = getQuickDesignDTFStormAlpha(alpha, (col + .5) / width, ny);
        if (rgba[i]) {
          left = Math.min(left, col);
          right = col;
        }
      }
      // Span the outer edges so transparent gaps inside the flames can
      // still be covered by a solid portrait.
      if (right >= left) contour.rect(left, y0 + row, right - left + 1, 1);
    }
    bg.putImageData(strip, 0, y0);
  }
  return contour;
}

/**
 * STORM-reference texture: use ONLY the selected EXISTING GDP background
 * graphic, contained in a separate layer and feathered at its top/side edges.
 * No baked-in customer faces, no opaque rectangular backdrop and no external
 * art generation. Actual names are always ABOVE the pets.
 */
function paintStormBottom(ctx, background) {
  const detailScale = Math.max(1, ctx.getTransform().a);
  const layer = document.createElement('canvas');
  layer.width = Math.ceil(PREVIEW_W * detailScale);
  layer.height = Math.ceil(PREVIEW_H * detailScale);
  const bg = layer.getContext('2d', { alpha: true });
  if (!bg) throw new Error('The design background could not be rendered.');
  bg.scale(detailScale, detailScale);
  // Preserve the original GDP bitmap colours and vertical position. Only
  // compress the top background sides; do not crop lightning or warp dogs.
  const sw = background.naturalWidth || background.width;
  const sh = background.naturalHeight || background.height;
  const coverScale = Math.max(PREVIEW_W / sw, PREVIEW_H / sh);
  bg.imageSmoothingEnabled = true;
  bg.imageSmoothingQuality = 'high';
  drawQuickDesignCompressedStorm(bg, background, sw, sh, coverScale);

  bg.globalCompositeOperation = 'destination-in';
  const horizontal = bg.createLinearGradient(0, 0, PREVIEW_W, 0);
  horizontal.addColorStop(0, 'rgba(255,255,255,0)');
  horizontal.addColorStop(.025, 'rgba(255,255,255,1)');
  horizontal.addColorStop(.975, 'rgba(255,255,255,1)');
  horizontal.addColorStop(1, 'rgba(255,255,255,0)');
  bg.fillStyle = horizontal;
  bg.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
  bg.globalCompositeOperation = 'source-over';
  // Organic upper and side feather softens the background behind the dogs,
  // without reworking a single customer photo or the personalized headline.
  // A physical DTF white-underbase test remains required before production.
  const contour = cleanQuickDesignDTFStormLayer(bg, layer.width, layer.height, flamePalette(background.src));
  ctx.drawImage(layer, 0, 0, PREVIEW_W, PREVIEW_H);
  return { contour, width: layer.width, height: layer.height };
}

function paintPhaseCPortraits(ctx, images, borderColor) {
  getQuickDesignPhaseCRenderOrder(images.length).forEach((slot) => {
    const image = images[slot.photoIndex];
    if (image) paintPortrait(ctx, image, slot, borderColor);
  });
}

export function quickDesignLayoutCount() {
  return getQuickDesignPhaseCLayout(QUICK_DESIGN_MAX_PHOTOS).length;
}

export function quickDesignFont(fontId) {
  return QUICK_DESIGN_FONTS.find((item) => item.id === fontId) || QUICK_DESIGN_FONTS[0];
}

function paintHeadline(ctx, content, y, maxWidth, initialSize, color, {
  fontId = 'impact',
  curve = 'straight',
  fontSizePercent = 100,
  premiumStyle = 'solid',
} = {}) {
  const value = String(content || '').trim().slice(0, 36).toUpperCase();
  if (!value) return;
  const font = quickDesignFont(fontId);
  const safeScale = Math.min(160, Math.max(60, Number(fontSizePercent) || 100)) / 100;
  const fittedWidth = maxWidth * (curve === 'straight' ? 1 : .97);
  let fontSize = initialSize * safeScale;
  const trackingRatio = .018;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  // Fit-to-width protects the entire curved or straight name from clipping
  // even if the customer chooses the 160% control on a small canvas.
  for (let attempts = 0; attempts < 160; attempts += 1) {
    ctx.font = font.weight + ' ' + fontSize + 'px ' + font.css;
    const width = ctx.measureText(value).width +
      (curve === 'straight' ? 0 : Math.max(0, [...value].length - 1) * fontSize * trackingRatio);
    if (width <= fittedWidth || fontSize <= 10) break;
    fontSize -= 1.5;
  }

  const premium = premiumStyle !== 'solid' ? premiumTextPreset(premiumStyle) : null;
  const drawText = (content, x, centerY) => {
    if (premiumStyle === 'varsity') {
      ctx.save();
      ctx.translate(x, centerY);
      ctx.scale(1, 1.55);
      ctx.lineWidth = Math.max(3, fontSize * .11);
      ctx.strokeStyle = '#22131b';
      ctx.strokeText(content, 0, fontSize * .04);
      ctx.strokeText(content, 0, 0);
      ctx.fillStyle = color;
      ctx.fillText(content, 0, 0);
      ctx.restore();
    } else if (premium) {
      paintPremiumTextGlyph(ctx, content, x, centerY, fontSize, {
        premiumTextPresetId: premium.id,
        // Name color remains useful as the tint of the featured gradient band.
        premiumAccentColor: color,
        premiumDepthScale: 100,
      });
    } else {
      ctx.lineWidth = Math.max(4, fontSize / 8);
      ctx.strokeStyle = '#07070b';
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.fillStyle = color;
      ctx.strokeText(content, x, centerY);
      ctx.fillText(content, x, centerY);
      ctx.shadowBlur = 0;
    }
  };

  if (curve === 'up' || curve === 'down') {
    const letters = [...value];
    const metrics = letters.map((letter) => ctx.measureText(letter).width);
    const gap = fontSize * trackingRatio;
    const finalWidth = metrics.reduce((sum, width) => sum + width, 0) +
      gap * Math.max(0, letters.length - 1);
    const sign = curve === 'up' ? -1 : 1;
    const arch = Math.min(70, finalWidth * 0.13);
    let x = -finalWidth / 2;
    letters.forEach((letter, index) => {
      const centerX = x + metrics[index] / 2;
      const u = finalWidth ? 2 * centerX / finalWidth : 0;
      const curveY = sign * arch * (1 - u * u);
      const slope = sign * -4 * arch * u / Math.max(1, finalWidth);
      ctx.save();
      ctx.translate(PREVIEW_W / 2 + centerX, y + curveY);
      ctx.rotate(Math.atan(slope));
      drawText(letter, 0, 0);
      ctx.restore();
      x += metrics[index] + gap;
    });
  } else {
    drawText(value, PREVIEW_W / 2, y);
  }
  ctx.restore();
}

/**
 * Locate the top of the actual photo content, not the photo slot's top.
 * A square dog image fits centered inside a tall portrait slot, leaving
 * additional transparent space. A fixed text Y misses that difference.
 */
function getQuickDesignVisiblePhotoTop(images) {
  const slots = getQuickDesignPhaseCLayout(images.length);
  const tops = images.map((image, index) => {
    const slot = slots[index];
    if (!slot) return PREVIEW_H;
    const width = (image.naturalWidth || image.width || 1);
    const height = (image.naturalHeight || image.height || 1);
    const bounds = trimmedAlphaBounds(image);
    const fit = getQuickDesignSubjectFit(width, height, slot.w * PREVIEW_W,
      slot.h * PREVIEW_H, bounds || null);
    return slot.y * PREVIEW_H + fit.y;
  });
  return Math.max(0, Math.min(...tops));
}

/**
 * Renders the exact selected font and curve to a small temporary alpha layer
 * and reads the last meaningful name pixel. This compensates for different
 * font ascenders, downward arches, outlines and chrome gradients.
 */
function measureQuickDesignHeadlineBottom(headline, baselineY, accent, options) {
  const sample = document.createElement('canvas');
  sample.width = PREVIEW_W;
  sample.height = Math.ceil(PREVIEW_H * .7);
  const context = sample.getContext('2d', { alpha: true, willReadFrequently: true });
  if (!context) return baselineY + 56;
  paintHeadline(context, headline, baselineY, PREVIEW_W * .935, 112, accent, options);
  const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
  for (let y = sample.height - 1; y >= 0; y--) {
    for (let x = 0; x < sample.width; x++) {
      if (pixels[(y * sample.width + x) * 4 + 3] >= 128) return y + 1;
    }
  }
  return baselineY + 56;
}

/**
 * Small font preview rendered with the EXACT same paintHeadline() algorithm
 * used for the customer artwork (curvature, glyph rotation, size, and finishes).
 */
export async function renderQuickDesignNamePreview({
  headline = 'YOUR NAME',
  fontId = 'varsity',
  curve = 'up',
  fontSizePercent = 100,
  accent = '#f9c846',
  premiumStyle = 'varsity',
} = {}) {
  const font = quickDesignFont(fontId);
  if (typeof document !== 'undefined' && document.fonts?.load) {
    try { await document.fonts.load(font.weight + ' 88px "' + font.family + '"'); }
    catch { /* Use the same fallback family as final artwork. */ }
  }
  const canvas = document.createElement('canvas');
  canvas.width = PREVIEW_W;
  canvas.height = 390;
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) throw new Error('Font preview is unavailable on this device.');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  paintHeadline(ctx, headline || 'YOUR NAME', 195, PREVIEW_W * .935, 112, accent,
    { fontId, curve, fontSizePercent, premiumStyle });
  return canvas;
}


export async function renderQuickDesignArtwork({ photos, backgroundUrl, headline, subline, borderColor = '#ff39a6', accent = '#f9c846', fontId = 'varsity', curve = 'up', fontSizePercent = 100, premiumStyle = 'varsity', outputSize = 'preview' }) {
  if (!Array.isArray(photos) || photos.length === 0) throw new Error('Please upload a photo first.');
  const chosenFont = quickDesignFont(fontId);
  if (typeof document !== 'undefined' && document.fonts?.load) {
    try { await document.fonts.load(chosenFont.weight + ' 88px "' + chosenFont.family + '"'); }
    catch { /* Offline or blocked fonts use the system fallback. */ }
  }
  const [background, ...images] = await Promise.all([
    loadImage(backgroundUrl),
    ...photos.slice(0, QUICK_DESIGN_MAX_PHOTOS).map((item) => loadImage(item.url)),
  ]);
  // Default remains a lightweight customer preview. A3 uses actual
  // 3508 × 4961 canvas pixels and renders layers at native output resolution,
  // NOT a resized screenshot or a garment photograph. It is opt-in only.
  const a3 = outputSize === 'a3';
  const canvas = document.createElement('canvas');
  canvas.width = a3 ? QUICK_DESIGN_PRINT_SIZE.targetWidthPx : PREVIEW_W;
  canvas.height = a3 ? QUICK_DESIGN_PRINT_SIZE.targetHeightPx : PREVIEW_H;
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) throw new Error('Your browser does not support artwork previews.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (a3) ctx.scale(canvas.width / PREVIEW_W, canvas.height / PREVIEW_H);

  // Transparent garment-ready preview: no opaque poster rectangle. The
  // Selected flames frame the headline and connect the overlapping portraits.
  const template = paintStormBottom(ctx, background);
  ctx.save();
  ctx.scale(PREVIEW_W / template.width, PREVIEW_H / template.height);
  ctx.clip(template.contour);
  ctx.scale(template.width / PREVIEW_W, template.height / PREVIEW_H);
  paintPhaseCPortraits(ctx, images, borderColor);
  ctx.restore();

  // Place the name about 0.1 inch above the ACTUAL photo cutout edge, using
  // solid letter pixels rather than the blurred shadow as the measuring edge.
  // Preserve real font curvature and final A3 source-resolution rendering.
  const headlineOptions = { fontId, curve, fontSizePercent, premiumStyle };
  const originalHeadlineY = getQuickDesignHeadlineY(images.length);
  const photoTop = getQuickDesignVisiblePhotoTop(images);
  const measuredNameBottom = measureQuickDesignHeadlineBottom(headline,
    originalHeadlineY, accent, headlineOptions);
  const alignedHeadlineY = getQuickDesignHeadlineY(images.length, {
    photoTop, nameBottom: measuredNameBottom,
  });
  paintHeadline(ctx, headline, alignedHeadlineY, PREVIEW_W * .935, 112,
    accent, headlineOptions);
  if (subline?.trim()) {
    paintHeadline(ctx, subline, PREVIEW_H * .915, PREVIEW_W * .84, 43, '#ffffff',
      { fontId: 'black', premiumStyle: 'solid' });
  }
  // Rotation and text rasterization can reintroduce partial edge pixels.
  // Finish the artwork before it is downloaded or placed on the garment.
  for (let y = 0; y < canvas.height; y += 128) {
    const strip = ctx.getImageData(0, y, canvas.width, Math.min(128, canvas.height - y));
    for (let i = 3; i < strip.data.length; i += 4) strip.data[i] = strip.data[i] >= 128 ? 255 : 0;
    ctx.putImageData(strip, 0, y);
  }
  return canvas;
}

export function renderQuickDesignMockup(artwork) {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 720;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Your browser does not support T-shirt previews.');

  const backdrop = ctx.createRadialGradient(290, 230, 35, 300, 350, 680);
  backdrop.addColorStop(0, '#46464b');
  backdrop.addColorStop(0.5, '#222329');
  backdrop.addColorStop(1, '#0b0b0f');
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, 600, 720);
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(0, 0, 600, 1);

  const outline = new Path2D('M188 76 L243 43 Q300 87 357 43 L412 76 Q487 101 554 173 L477 327 L425 301 L421 658 Q302 681 179 658 L175 301 L123 327 L46 173 Q110 102 188 76 Z');
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 20;
  const fabric = ctx.createLinearGradient(48, 250, 550, 340);
  fabric.addColorStop(0, '#111114');
  fabric.addColorStop(0.15, '#26262a');
  fabric.addColorStop(0.37, '#09090b');
  fabric.addColorStop(0.62, '#17171b');
  fabric.addColorStop(0.84, '#101014');
  fabric.addColorStop(1, '#303036');
  ctx.fillStyle = fabric;
  ctx.fill(outline);
  ctx.restore();
  ctx.save();
  ctx.clip(outline);

  // Subtle fabric lighting, sleeve fall and hem folds for a better visual mockup.
  const fold = ctx.createLinearGradient(175, 180, 425, 610);
  fold.addColorStop(0, 'rgba(255,255,255,0.045)');
  fold.addColorStop(0.44, 'rgba(255,255,255,0)');
  fold.addColorStop(0.65, 'rgba(0,0,0,0.19)');
  fold.addColorStop(1, 'rgba(255,255,255,0.045)');
  ctx.fillStyle = fold;
  ctx.fillRect(170, 140, 260, 550);
  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  ctx.lineWidth = 4;
  for (const [a, b, c, d] of [
    [175, 309, 211, 438], [425, 302, 387, 450],
    [180, 562, 237, 662], [417, 550, 375, 661],
    [121, 141, 160, 258], [478, 148, 445, 264],
  ]) {
    ctx.beginPath();
    ctx.moveTo(a, b);
    ctx.quadraticCurveTo((a + c) / 2 + 8, (b + d) / 2, c, d);
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = 'rgba(240,240,245,0.12)';
  ctx.lineWidth = 2;
  ctx.stroke(outline);
  // Collar ring and stitching; the neckline does not overlap the artwork.
  ctx.beginPath();
  ctx.ellipse(300, 69, 55, 31, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#2c2c32';
  ctx.fill();
  ctx.strokeStyle = '#55545b';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(300, 64, 44, 22, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#111115';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(185, 641);
  ctx.quadraticCurveTo(301, 656, 417, 641);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(126, 309);
  ctx.lineTo(51, 175);
  ctx.moveTo(474, 309);
  ctx.lineTo(548, 175);
  ctx.stroke();

  // Approximate chest A3 placement, not a production placement guarantee.
  drawContain(ctx, artwork, 184, 179, 232, 310);
  ctx.font = '700 14px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.fillText('BLACK UNISEX TEE • ILLUSTRATIVE MOCKUP', 300, 700);
  return canvas;
}
