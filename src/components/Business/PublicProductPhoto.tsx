import { useEffect, useState } from 'react';
import { Boxes, ImageOff } from 'lucide-react';
import type { PublicPhoto } from '../../lib/business/api';

/** A safe public photo with an explicit fallback if the asset is missing/offline. */
export const PublicProductPhoto = ({
  name,
  photo,
  href,
  loading = 'lazy',
  mediaUnavailable = false,
  showNote = true,
}: {
  name: string;
  photo?: PublicPhoto;
  href?: string;
  loading?: 'eager' | 'lazy';
  mediaUnavailable?: boolean;
  showNote?: boolean;
}) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [photo?.url]);

  const content = photo && !failed ? (
    <>
      <img
        src={photo.url}
        alt={photo.altText || name}
        loading={loading}
        decoding="async"
        onError={() => setFailed(true)}
      />
    </>
  ) : (
    <>
      <span className="biz-product-plate-grid" aria-hidden="true" />
      <Boxes className="biz-product-plate-glyph" aria-hidden="true" />
      {showNote && <span className="biz-product-plate-note">
        <ImageOff className="h-3 w-3" aria-hidden="true" />
        {failed ? 'Photograph unavailable' : mediaUnavailable ? 'Published media unavailable' : 'No published photograph'}
      </span>}
    </>
  );

  return href ? (
    <a
      href={href}
      className={`biz-product-plate${photo && !failed ? ' biz-product-plate--photo' : ''}`}
      aria-label={`View ${name}`}
    >
      {content}
    </a>
  ) : (
    <div
      className={`biz-product-plate${photo && !failed ? ' biz-product-plate--photo' : ''}`}
      role="img"
      aria-label={photo && !failed ? `Photograph of ${name}` : mediaUnavailable ? `Published photograph information unavailable for ${name}` : `No published photograph for ${name}`}
    >
      {content}
    </div>
  );
};
