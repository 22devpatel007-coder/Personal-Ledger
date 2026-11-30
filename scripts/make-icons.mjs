import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const root = process.cwd();
const iconSvgPath = path.join(root, 'public', 'icon.svg');
const outDir = path.join(root, 'public', 'icons');

const maskableSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" fill="#12263f"/>
  <g fill="none" stroke="#ffffff" stroke-width="28" stroke-linecap="round" stroke-linejoin="round">
    <line x1="184" y1="162" x2="328" y2="162"/>
    <line x1="184" y1="214" x2="328" y2="214"/>
    <path d="M220 162 h36 c42 0 64 20 64 52 c0 34 -22 56 -68 56 h-38 l94 94"/>
  </g>
</svg>`;

const appleSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" fill="#12263f"/>
  <g fill="none" stroke="#ffffff" stroke-width="34" stroke-linecap="round" stroke-linejoin="round">
    <line x1="164" y1="140" x2="348" y2="140"/>
    <line x1="164" y1="204" x2="348" y2="204"/>
    <path d="M208 140 h44 c52 0 78 24 78 64 c0 42 -28 68 -84 68 h-46 l116 116"/>
  </g>
</svg>`;

await fs.mkdir(outDir, { recursive: true });
const svgBuf = await fs.readFile(iconSvgPath);

await sharp(svgBuf)
  .resize(192, 192)
  .png()
  .toFile(path.join(outDir, 'icon-192.png'));

await sharp(svgBuf)
  .resize(512, 512)
  .png()
  .toFile(path.join(outDir, 'icon-512.png'));

await sharp(Buffer.from(maskableSvg))
  .resize(512, 512)
  .flatten({ background: '#12263f' })
  .png()
  .toFile(path.join(outDir, 'icon-maskable-512.png'));

await sharp(Buffer.from(appleSvg))
  .resize(180, 180)
  .flatten({ background: '#12263f' })
  .png()
  .toFile(path.join(outDir, 'apple-touch-icon.png'));

console.log('Generated icons in public/icons/');
