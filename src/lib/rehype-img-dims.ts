/**
 * Rehype plugin: stamp intrinsic width/height onto site-local images
 * (`/images/…`, `/docs/…`). Content images bypass the asset pipeline
 * (the format rule, no WebP/AVIF, serves originals from public/),
 * so the dimensions that reserve layout space (CLS 0) are read from the
 * files at build time; `img { height: auto }` then preserves the ratio
 * at every width. A file that cannot be read fails the build.
 */
import { join } from 'node:path';
import sharp from 'sharp';
import type { Element, Root, RootContent } from 'hast';

type Parent = Root | Element;

const cache = new Map<string, { width: number; height: number }>();

async function dimensions(src: string): Promise<{ width: number; height: number }> {
  let dims = cache.get(src);
  if (dims === undefined) {
    try {
      // the file the address names: no query or fragment, escapes decoded
      const file = decodeURIComponent(src.replace(/[?#].*$/, ''));
      const { width, height } = await sharp(join(process.cwd(), 'public', file)).metadata();
      dims = { width, height };
    } catch (cause) {
      throw new Error(`rehype-img-dims: cannot read the image public${src}`, { cause });
    }
    cache.set(src, dims);
  }
  return dims;
}

export default function rehypeImgDims() {
  return async (tree: Root): Promise<void> => {
    const jobs: Promise<void>[] = [];
    const walk = (node: Parent): void => {
      for (const child of node.children as RootContent[]) {
        if (child.type !== 'element') continue;
        if (
          child.tagName === 'img' &&
          typeof child.properties?.src === 'string' &&
          /^\/(?!\/)/.test(child.properties.src) &&
          child.properties.width === undefined
        ) {
          const el = child;
          const src = child.properties.src;
          jobs.push(
            dimensions(src).then((dims) => {
              el.properties.width = dims.width;
              el.properties.height = dims.height;
            }),
          );
        }
        walk(child);
      }
    };
    walk(tree);
    await Promise.all(jobs);
  };
}
