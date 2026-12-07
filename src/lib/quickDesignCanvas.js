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

// Contrast is strongest in midtones. Taper it toward both endpoints
// and limit chroma expansion to the available RGB headroom.
function refinePortraitPixels(pixels, width, radius) {
  const rowLuma = new Float32Array(width);
  for (let i = 0; i < pixels.length; i += 4) {
    const x = (i / 4) % width;
    if (x === 0) {
      for (let col = 0; col < width; col++) {
        const j = i + col * 4;
        rowLuma[col] = pixels[j + 3] >= 100
          ? .2126 * pixels[j] + .7152 * pixels[j + 1] + .0722 * pixels[j + 2] : -1;
      }
    }
    if (pixels[i + 3] < 100) {
      pixels[i + 3] = 0;
      continue;
    }
    pixels[i + 3] = 255;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const luma = rowLuma[x];
    const t = luma / 255;
    const midtone = 4 * t * (1 - t);
    const adjustment = midtone * (.24 * (luma - 128) - 5);
    // Deepen existing small shadow lines in light fur without brightening
    // highlights or sampling transparent pixels along the silhouette.
    const left = rowLuma[Math.max(0, x - radius)];
    const right = rowLuma[Math.min(width - 1, x + radius)];
    const localShadow = left >= 0 && right >= 0 ? Math.max(0, (left + right) / 2 - luma) : 0;
    const lightFur = Math.max(0, Math.min(1, (luma - 105) / 55, (250 - luma) / 30));
    const tone = luma + (adjustment > 0 ? adjustment * .3 : adjustment)
      - lightFur * Math.min(9, .48 * localShadow);
    const high = Math.max(r, g, b) - luma;
    const low = luma - Math.min(r, g, b);
    const vibrance = 1 + .24 * midtone * (1 - (high + low) / 255);
    const gain = Math.min(vibrance, high > 0 ? (255 - tone) / high : vibrance,
      low > 0 ? tone / low : vibrance);
    pixels[i] = tone + gain * (r - luma);
    pixels[i + 1] = tone + gain * (g - luma);
    pixels[i + 2] = tone + gain * (b - luma);
  }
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
    refinePortraitPixels(strip.data, layer.width, Math.max(1, Math.round(2 * detailScale)));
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
  const leftEdge = new Int32Array(height);
  const rightEdge = new Int32Array(height);
  const stripHeight = 128;
  for (let y0 = 0; y0 < height; y0 += stripHeight) {
    const rows = Math.min(stripHeight, height - y0);
    const strip = bg.getImageData(0, y0, width, rows);
    const rgba = strip.data;
    for (let row = 0; row < rows; row++) {
      let left = width;
      let right = -1;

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
        rgba[i] = alpha >= 96 ? 255 : 0;
        if (rgba[i]) {
          left = Math.min(left, col);
          right = col;
        }
      }
      leftEdge[y0 + row] = left;
      rightEdge[y0 + row] = right;
    }
    bg.putImageData(strip, 0, y0);
  }
  return { leftEdge, rightEdge, width, height };
}

/**
 * STORM-reference texture: use ONLY the selected EXISTING GDP background
 * graphic, fitted intact on a separate layer.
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
  // Fit the whole source with a small transparent print margin. The
  // silhouette comes from the selected asset, including its flame tips.
  drawContain(bg, background, 4, 4, PREVIEW_W - 8, PREVIEW_H - 8);
  const contour = cleanQuickDesignDTFStormLayer(bg, layer.width, layer.height, flamePalette(background.src));
  ctx.drawImage(layer, 0, 0, PREVIEW_W, PREVIEW_H);
  return contour;
}

// Scale the collage as a unit until every rotated slot and its outline
// fits inside the template. No clipping mask crosses a photo.
function fitPortraitGroup(template, slots, startScale = 1, lift = 0) {
  for (let step = 0; step < 96; step++) {
    const scale = startScale * (1 - step / 100);
    const dx = .5 * (1 - scale);
    const dy = .55 * (1 - scale) - lift;
    const fits = slots.every(slot => {
      const cx = dx + (slot.x + slot.w / 2) * scale;
      const cy = dy + (slot.y + slot.h / 2) * scale;
      const sin = Math.abs(Math.sin(slot.angle));
      const cos = Math.abs(Math.cos(slot.angle));
      const rx = scale * (cos * slot.w / 2 + sin * slot.h * PREVIEW_H / PREVIEW_W / 2 + 6 / PREVIEW_W);
      const ry = scale * (cos * slot.h / 2 + sin * slot.w * PREVIEW_W / PREVIEW_H / 2 + 6 / PREVIEW_H);
      const left = (cx - rx) * template.width;
      const right = (cx + rx) * template.width;
      for (let y = Math.floor((cy - ry) * template.height); y <= Math.ceil((cy + ry) * template.height); y++) {
        if (y < 0 || y >= template.height || left < template.leftEdge[y] || right > template.rightEdge[y]) return false;
      }
      return true;
    });
    if (fits) return { scale, dx, dy };
  }
  throw new Error('Choose another background to fit these photos.');
}

// Taper bright yellow flame colour around the upper part of a fitted
// portrait. Work on the backdrop before compositing any portrait or text.
function softenFlameBehindFaces(ctx, slots, images) {
  const matrix = ctx.getTransform();
  slots.forEach((slot, index) => {
    const image = images[index];
    const fit = getQuickDesignSubjectFit(image.naturalWidth, image.naturalHeight,
      slot.w * PREVIEW_W, slot.h * PREVIEW_H, trimmedAlphaBounds(image));
    const cx = matrix.e + matrix.a * (slot.x * PREVIEW_W + fit.x + fit.imageW / 2);
    const cy = matrix.f + matrix.d * (slot.y * PREVIEW_H + fit.y + fit.imageH * .3);
    const rx = fit.imageW * matrix.a * .82;
    const ry = fit.imageH * matrix.d * .46;
    const left = Math.max(0, Math.floor(cx - rx));
    const right = Math.min(ctx.canvas.width, Math.ceil(cx + rx));
    const bottom = Math.min(ctx.canvas.height, Math.ceil(cy + ry));
    if (right <= left) return;
    for (let y = Math.max(0, Math.floor(cy - ry)); y < bottom; y += 128) {
      const strip = ctx.getImageData(left, y, right - left, Math.min(128, bottom - y));
      const pixels = strip.data;
      for (let row = 0; row < strip.height; row++) {
        const v = (y + row + .5 - cy) / ry;
        for (let col = 0; col < strip.width; col++) {
          const i = 4 * (row * strip.width + col);
          const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
          if (!pixels[i + 3] || r < 185 || g < 125 || g <= b) continue;
          const u = (left + col + .5 - cx) / rx;
          const weight = Math.max(0, 1 - u * u - v * v);
          const yellow = Math.min(1, (r - 185) / 50, (g - 125) / 60, (g - b) / 65);
          const gain = 1 - .19 * weight * yellow;
          pixels[i] = r * gain;
          pixels[i + 1] = g * gain;
          pixels[i + 2] = b * gain;
        }
      }
      ctx.putImageData(strip, left, y);
    }
  });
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
  const slots = getQuickDesignPhaseCLayout(images.length);
  let placement = fitPortraitGroup(template, slots);
  const flameTemplate = /\/(?:flame-[^/]+|cosmic-storm-firestorm)\.webp$/.test(background.src);
  if (flameTemplate) {
    // Flame tips narrow the frame. Check the fitted photo rectangle inside
    // each slot so unused space around a portrait does not limit its size.
    const portraits = slots.map((slot, index) => {
      const image = images[index];
      const fit = getQuickDesignSubjectFit(image.naturalWidth, image.naturalHeight,
        slot.w * PREVIEW_W, slot.h * PREVIEW_H, trimmedAlphaBounds(image));
      return { ...slot, x: slot.x + fit.x / PREVIEW_W, y: slot.y + fit.y / PREVIEW_H,
        w: fit.imageW / PREVIEW_W, h: fit.imageH / PREVIEW_H };
    });
    const target = placement.scale * 1.12;
    for (const lift of [0, .015, .03, .045]) {
      const candidate = fitPortraitGroup(template, portraits, target, lift);
      if (candidate.scale > placement.scale) placement = candidate;
      if (placement.scale >= target) break;
    }
  }
  ctx.save();
  ctx.translate(placement.dx * PREVIEW_W, placement.dy * PREVIEW_H);
  ctx.scale(placement.scale, placement.scale);
  if (flameTemplate) softenFlameBehindFaces(ctx, slots, images);
  paintPhaseCPortraits(ctx, images, borderColor);
  ctx.restore();

  // Place the name about 0.1 inch above the ACTUAL photo cutout edge, using
  // solid letter pixels rather than the blurred shadow as the measuring edge.
  // Preserve real font curvature and final A3 source-resolution rendering.
  const headlineOptions = { fontId, curve, fontSizePercent, premiumStyle };
  const originalHeadlineY = getQuickDesignHeadlineY(images.length);
  const photoTop = placement.dy * PREVIEW_H + placement.scale * getQuickDesignVisiblePhotoTop(images);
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
