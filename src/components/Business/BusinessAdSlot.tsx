import { useEffect, useMemo, useState } from 'react';
import type { MediaAsset } from '../../data/editorSchema';

export type BusinessAdPlacement = 'home' | 'discover' | 'products' | 'quotations';
type AdIndex = 1 | 2;
const MAX_IMAGES_PER_AD = 5;
const adKey = (placement: BusinessAdPlacement, index: AdIndex) => `businessAds.${placement}-${index}`;
const safeAdvertiserUrl = (value: string | undefined): string | null => {
  const href = value?.trim() || '';
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'https:' && parsed.hostname && !parsed.username && !parsed.password
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
};
const scheduleIsActive = (copy: Record<string, string> | undefined, key: string, now: number) => {
  const startsAt = copy?.[`${key}.startsAt`]?.trim();
  const endsAt = copy?.[`${key}.endsAt`]?.trim();
  if (startsAt) {
    const start = Date.parse(startsAt);
    if (!Number.isFinite(start) || now < start) return false;
  }
  if (endsAt) {
    const end = Date.parse(endsAt);
    if (!Number.isFinite(end) || now >= end) return false;
  }
  return true;
};

const BusinessAdCreative = ({
  placement, index, media, copy, now,
}: {
  placement: BusinessAdPlacement;
  index: AdIndex;
  media?: Record<string, MediaAsset>;
  copy?: Record<string, string>;
  now: number;
}) => {
  const key = adKey(placement, index);
  const count = Math.min(MAX_IMAGES_PER_AD, Math.max(0, Number.parseInt(copy?.[`${key}.imageCount`] || '0', 10) || 0));
  const images = useMemo(() => Array.from({ length: count }, (_, imageIndex) => media?.[`${key}.image-${imageIndex}`])
    .filter((image): image is MediaAsset => Boolean(image?.src)), [count, key, media]);
  const [imageIndex, setImageIndex] = useState(0);
  const [closed, setClosed] = useState(false);
  const isEnabled = copy?.[`${key}.enabled`] === 'true';
  const isScheduled = scheduleIsActive(copy, key, now);
  const url = safeAdvertiserUrl(copy?.[`${key}.website`]);
  const title = copy?.[`${key}.title`]?.trim() || 'A message from our partners';
  const advertiser = copy?.[`${key}.advertiser`]?.trim() || 'Featured business';
  const body = copy?.[`${key}.body`]?.trim();
  const action = copy?.[`${key}.action`]?.trim() || 'Visit advertiser website';
  const rotationSeconds = Math.min(120, Math.max(3, Number.parseInt(copy?.[`${key}.rotationSeconds`] || '8', 10) || 8));

  useEffect(() => { setImageIndex(0); }, [key, images.length]);
  useEffect(() => {
    if (images.length < 2 || !isEnabled || !isScheduled) return;
    const timer = window.setInterval(() => setImageIndex((current) => (current + 1) % images.length), rotationSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [images.length, isEnabled, isScheduled, rotationSeconds]);

  if (!isEnabled || !isScheduled || images.length === 0) return null;
  const image = images[imageIndex % images.length];
  const advertiserLogo = media?.[`${key}.logo`]?.src || image.src;
  const collapsed = closed ? (
    <a className="biz-ad-collapsed" href={url || undefined} target={url ? '_blank' : undefined} rel={url ? 'noopener noreferrer' : undefined} aria-label={`Visit ${advertiser}${url ? ' website' : ''}`} title={url ? `Visit ${advertiser}` : 'Advertiser website not set'}>
      <img src={advertiserLogo} alt="" />
      <span>{advertiser}</span><span aria-hidden="true">↗</span>
    </a>
  ) : null;
  if (closed) return collapsed;

  return (
    <article className={`biz-ad-slot biz-ad-slot--${placement}`} aria-label={`Advertisement from ${advertiser}`}>
      <img className="biz-ad-slot-image" src={image.src} alt={image.alt || `${advertiser}: ${title}`} loading="lazy" decoding="async" />
      <div className="biz-ad-slot-copy">
        <span className="biz-ad-slot-kicker">Advertisement · {advertiser}</span>
        <strong>{title}</strong>
        {body && <span className="biz-ad-slot-description">{body}</span>}
        {url ? (
          <a className="biz-ad-slot-action" href={url} target="_blank" rel="noopener noreferrer">
            {action}<span aria-hidden="true">↗</span>
          </a>
        ) : (
          <button className="biz-ad-slot-action is-pending" type="button" disabled title="PHANTOM must add the advertiser website before this link can be enabled.">
            Visit advertiser website <span aria-hidden="true">↗</span>
          </button>
        )}
      </div>
      {images.length > 1 && <span className="biz-ad-slot-image-count" aria-label={`Image ${imageIndex + 1} of ${images.length}`}>{imageIndex + 1} / {images.length}</span>}
      <span className="biz-ad-slot-disclosure">Advertisement</span>
      <button type="button" className="biz-ad-slot-close" aria-label={`Close advertisement from ${advertiser}`} onClick={() => setClosed(true)}>×</button>
    </article>
  );
};

/** Two PHANTOM-managed advertiser cards per page; each supports a scheduled, rotating image gallery. */
export const BusinessAdSlot = ({
  placement,
  media,
  copy,
  position = 'upper',
}: {
  placement: BusinessAdPlacement;
  media?: Record<string, MediaAsset>;
  copy?: Record<string, string>;
  position?: 'upper' | 'lower';
}) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const activeAds = ([1, 2] as const).filter((index) => {
    const key = adKey(placement, index);
    const count = Number.parseInt(copy?.[`${key}.imageCount`] || '0', 10) || 0;
    const configuredPosition = copy?.[`${key}.position`] || (index === 1 ? 'upper' : 'lower');
    return configuredPosition === position && copy?.[`${key}.enabled`] === 'true' && count > 0 && scheduleIsActive(copy, key, now);
  });
  if (!activeAds.length) return null;

  return (
    <section className="biz-ad-slots" aria-label="Sponsored business features">
      {activeAds.map((index) => (
        <BusinessAdCreative key={`${placement}-${index}`} placement={placement} index={index} media={media} copy={copy} now={now} />
      ))}
    </section>
  );
};
