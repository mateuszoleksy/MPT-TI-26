import { useState } from 'react';
import type { SourceOffer } from '@promo/shared';

type Props = { offer: Pick<SourceOffer, 'name' | 'imageUrl' | 'imageMatch'> };

export function OfferImage({ offer }: Props) {
  const api = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
  // our stored image first, Blix link as backup, then placeholder
  const urls = [
    offer.imageMatch?.imagePath ? api + offer.imageMatch.imagePath : null,
    offer.imageUrl,
  ].filter((url): url is string => !!url);
  const [idx, setIdx] = useState(0);

  return (
    <div className="ratio ratio-4x3 bg-body-tertiary rounded-top">
      {idx < urls.length ? (
        <img
          src={urls[idx]}
          alt={offer.name}
          loading="lazy"
          decoding="async"
          className="object-fit-contain p-2"
          onError={() => setIdx(idx + 1)}
        />
      ) : (
        <div className="d-flex flex-column align-items-center justify-content-center text-body-secondary">
          <svg
            width="40"
            height="40"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <circle cx="9" cy="10" r="2" />
            <path d="m21 16-5-5-9 9" />
          </svg>
          <small className="mt-1">Brak zdjęcia</small>
        </div>
      )}
    </div>
  );
}
