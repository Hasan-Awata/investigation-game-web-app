import { getFontEmbedCSS, toSvg } from 'html-to-image';
import { PAPER_HEIGHT, PAPER_WIDTH } from '@/features/evidence/presentation/templates/DocumentPaper';
import { assetUrl } from '@/utils/assetUrl';

const THUMBNAIL_WIDTH = 400;
const THUMBNAIL_HEIGHT = Math.round(THUMBNAIL_WIDTH * PAPER_HEIGHT / PAPER_WIDTH);
const MISSING_RESOURCE = 'data:image/png;base64,missing-document-preview-resource';
const PAGE = '[data-document-preview-source]';
const NOT_READY = '[data-document-pagination-pending], [data-document-media-pending]';
const artworkPaths = import.meta.glob<string>('@document-artwork/{agency-seals,fingerprints,signatures,stamps}/*.{svg,png}', {
  eager: true, import: 'default', query: '?url&no-inline',
});
const artworkUrls = new Map(Object.entries(artworkPaths).map(([path, url]) => [path.split('/').slice(-2).join('/'), url]));

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    void work.then(value => {
      signal.removeEventListener('abort', abort);
      resolve(value);
    }, error => {
      signal.removeEventListener('abort', abort);
      reject(error);
    });
  });
}

function pause(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, 64);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
  });
}

function readyPages(folder: HTMLElement) {
  const pages = Array.from(folder.querySelectorAll<HTMLElement>(PAGE));
  if (!pages.length || pages.some(page =>
    !page.querySelector('[data-document-page]') || page.querySelector(NOT_READY) ||
    getComputedStyle(page).visibility === 'hidden')) return [];
  return pages;
}

async function settledPages(folder: HTMLElement, signal: AbortSignal) {
  while (folder.isConnected) {
    if (folder.querySelector('[data-document-unavailable]')) throw new Error('Document content is unavailable');
    const pages = readyPages(folder);
    if (pages.length) {
      const images = pages.flatMap(page => Array.from(page.querySelectorAll('img')));
      // Some template assets use lazy loading even inside a preview sheet.
      images.forEach(image => { if (image.loading === 'lazy') image.loading = 'eager'; });
      await abortable(Promise.all([document.fonts.ready, ...images.map(image => image.decode())]), signal);
      await pause(signal);
      const current = readyPages(folder);
      const currentImages = current.flatMap(page => Array.from(page.querySelectorAll('img')));
      if (current.length === pages.length && current.every((page, index) => page === pages[index]) &&
        currentImages.length === images.length && currentImages.every((image, index) => image === images[index] &&
          image.complete && image.naturalWidth > 0) && document.fonts.status === 'loaded') return current;
    } else {
      await pause(signal);
    }
  }
  throw new Error('Document preview was removed');
}

async function prepareImages(source: HTMLElement, copy: HTMLElement, signal: AbortSignal) {
  const originals = Array.from(source.querySelectorAll('img'));
  const library = new URL(assetUrl('/assets/documents/'), location.href);
  await Promise.all(Array.from(copy.querySelectorAll('img'), async (image, index) => {
    const url = new URL(originals[index].currentSrc || originals[index].src, location.href);
    if (url.origin === library.origin && url.pathname.startsWith(library.pathname)) {
      // The public backend artwork can display cross-origin even when the browser cannot read its pixels.
      const local = artworkUrls.get(url.pathname.slice(library.pathname.length));
      if (local) {
        image.removeAttribute('srcset');
        image.src = local;
      }
    }
    if (url.protocol !== 'blob:') return;
    // Keep protected pixels out of the capture library's shared resource cache.
    const response = await fetch(url, { signal });
    const blob = await response.blob();
    image.removeAttribute('srcset');
    image.src = await abortable(new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    }), signal);
  }));
}

async function rasterize(svg: string, signal: AbortSignal) {
  const image = new Image();
  image.src = svg;
  await abortable(image.decode(), signal);

  const canvas = document.createElement('canvas');
  canvas.width = THUMBNAIL_WIDTH;
  canvas.height = THUMBNAIL_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  if (!context.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3]) {
    throw new Error('The browser did not render the document preview');
  }
  const blob = await abortable(new Promise<Blob | null>(resolve => canvas.toBlob(resolve)), signal);
  if (!blob) throw new Error('The browser could not encode the document preview');
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await abortable(image.decode(), signal);
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function captureDocumentPreview(folder: HTMLElement, signal: AbortSignal, isIdle: () => boolean) {
  const pages = await settledPages(folder, signal);
  while (!isIdle()) await pause(signal);
  const options = {
    width: PAPER_WIDTH,
    height: PAPER_HEIGHT,
    preferredFontFormat: 'woff2',
    imagePlaceholder: MISSING_RESOURCE,
    includeQueryParams: true,
    style: { position: 'relative', left: '0', top: '0', transform: 'none' },
  };
  const usesDocumentFont = Array.from(document.fonts).some(font =>
    font.family.replace(/["']/g, '') === 'IBM Plex Sans Arabic' && font.status === 'loaded');
  // When the stylesheet could not load, capture the same system fallback the card is displaying.
  const fontEmbedCSS = document.fonts.size ? await abortable(getFontEmbedCSS(pages[0], options), signal) : '';
  if ((usesDocumentFont && !fontEmbedCSS.includes('IBM Plex Sans Arabic')) || fontEmbedCSS.includes(MISSING_RESOURCE)) {
    throw new Error('Document fonts could not be embedded');
  }
  const blobs: Blob[] = [];
  for (const page of pages) {
    while (!isIdle()) await pause(signal);
    const copy = page.cloneNode(true) as HTMLElement;
    copy.removeAttribute('data-document-preview-source');
    const staging = document.createElement('div');
    staging.style.cssText = `position:absolute;left:-100000px;top:0;width:${PAPER_WIDTH}px;height:${PAPER_HEIGHT}px;pointer-events:none`;
    staging.append(copy);
    await prepareImages(page, copy, signal);
    while (!isIdle()) await pause(signal);
    signal.throwIfAborted();
    page.after(staging);
    try {
      const svg = await abortable(toSvg(copy, { ...options, fontEmbedCSS }), signal);
      if (decodeURIComponent(svg).includes(MISSING_RESOURCE)) throw new Error('A document asset could not be embedded');
      blobs.push(await rasterize(svg, signal));
    } finally {
      staging.remove();
    }
    await pause(signal);
  }
  const current = readyPages(folder);
  if (current.length !== pages.length || current.some((page, index) => page !== pages[index])) {
    throw new Error('The document repaginated during capture');
  }
  return blobs;
}
