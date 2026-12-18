import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { afterEach, expect, test, vi } from 'vitest';
import { OfferImage } from '../src/components/OfferImage.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('falls back from the stored image to the source image and then to a placeholder', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('navigator', dom.window.navigator);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  try {
    await act(async () => {
      root.render(
        createElement(OfferImage, {
          offer: {
            name: 'Mleko Łaciate',
            imageUrl: 'https://imgproxy.blix.pl/mleko.jpg',
            imageMatch: {
              status: 'matched',
              method: 'name_brand',
              score: 0.95,
              imageUrl: 'https://imgproxy.blix.pl/mleko.jpg',
              imagePath: '/api/offers/mleko/image',
            },
          },
        }),
      );
    });

    expect(container.querySelector('img')?.getAttribute('src')).toBe('/api/offers/mleko/image');

    await act(async () => {
      container.querySelector('img')!.dispatchEvent(new dom.window.Event('error'));
    });
    expect(container.querySelector('img')?.getAttribute('src')).toBe(
      'https://imgproxy.blix.pl/mleko.jpg',
    );

    await act(async () => {
      container.querySelector('img')!.dispatchEvent(new dom.window.Event('error'));
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('Brak zdjęcia');
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
