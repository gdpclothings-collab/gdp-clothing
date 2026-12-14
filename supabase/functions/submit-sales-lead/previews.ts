import jpeg from "npm:jpeg-js@0.4.4";

export async function readQuote(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new Error();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0,
    text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 850000) {
      await reader.cancel();
      throw new Error();
    }
    text += decoder.decode(value, { stream: true });
  }
  const body = JSON.parse(text + decoder.decode());
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new Error();
  return body;
}

export function sanitizePreviews(
  body: Record<string, unknown>,
  enabled: boolean,
) {
  const images = body.previews;
  if (images === undefined) return [];
  if (
    !enabled ||
    body.photoConsent !== true ||
    body.source !== "quick_design_page" ||
    !Array.isArray(images) ||
    images.length < 2 ||
    images.length > 6
  )
    throw new Error();
  let total = 0;
  return images.map((raw) => {
    if (
      typeof raw !== "string" ||
      raw.length > 200000 ||
      !raw.startsWith("/9j/") ||
      (total += raw.length) > 800000
    )
      throw new Error();
    const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
    if (bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw new Error();
    const frame = jpeg.decode(bytes, {
      useTArray: true,
      tolerantDecoding: false,
      maxResolutionInMP: 0.3,
      maxMemoryUsageInMB: 16,
    });
    if (
      !frame.width ||
      !frame.height ||
      Math.max(frame.width, frame.height) > 512
    )
      throw new Error();
    // Strip EXIF, comments and embedded data before review.
    const data = jpeg.encode(
      { width: frame.width, height: frame.height, data: frame.data },
      75,
    ).data;
    if (data.length > 150000) throw new Error();
    return data.toString("base64");
  });
}
