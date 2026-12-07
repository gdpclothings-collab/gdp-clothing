// Pre-encoded PNG chunks: Little CMS sRGB ICC profile and 300 dpi in pixels/metre.
const printMetadata = 'AAABe2lDQ1BzUkdCIElFQzYxOTY2LTIuMQAAeJx1kb9LQlEUxz9qYZThUENEg4NFg0IUVGPZ4CIhZpDVos9fgdrjPSWkNWhpEBqiln4N/Qe1Bq0FQVAEEc2N/VpCXueqoITex3nnw/fe7+Hcc8Eeyml5s2sO8oWiEQkGPCuxVY/zHRdO7BIzcc3U58PhEB3XzyM2lR/8qlbnc21XXzJlamDrEZ7WdKMoLN0Q2irqiveEB7VsPCl8IuwzpEHhW6Un6vymOFPnL8VGNLIAdlXTk2nhRAtrWSMvPC7szedKWqMfdRNXqrC8JHlYYgSTCEECeEhQYoMcRfySCzKz9r6Jmm+RTfFo8tcpY4gjQ1a8PlFLUjUlOS16Sr4cZTX3//M001OT9equAHS/WtbnKDj3oVqxrN9Ty6qegeMFrgtN/6bMafZb9EpT8x6Dewcub5pa4gCudmHoWY8b8ZrkkLCn0/BxAf0xGLiH3rX6rBr7nD9BdFue6A4Oj2BMzrvX/wDttmgBJqtJ9QAAAAlwSFlzAAAuIwAALiMBeKU/dg==';

export async function encodeQuickDesignPrint(canvas) {
  const png = await new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('Could not encode the A3 artwork.'));
  }, 'image/png'));
  const bytes = new Uint8Array(await png.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const parts = [bytes.subarray(0, 8)];
  const replaced = new Set(['iCCP', 'sRGB', 'pHYs', 'cHRM', 'gAMA', 'cICP']);
  for (let start = 8; start < bytes.length;) {
    const end = start + 12 + view.getUint32(start);
    const type = String.fromCharCode(...bytes.subarray(start + 4, start + 8));
    if (!replaced.has(type)) parts.push(bytes.subarray(start, end));
    if (type === 'IHDR') parts.push(Uint8Array.from(atob(printMetadata), char => char.charCodeAt(0)));
    start = end;
  }
  return new Blob(parts, { type: 'image/png' });
}
