/** One independently PHANTOM-editable image slot for an animated Discover slide. */
export interface DiscoverImage {
  src: string;
  alt: string;
  mediaKey: string;
  position?: string;
}

export interface DiscoverDestination {
  id: 'businesses' | 'solutions' | 'services';
  title: string;
  eyebrow: string;
  published: boolean;
}

export const discoverDestinations: DiscoverDestination[] = [
  { id: 'businesses', title: 'Businesses', eyebrow: 'Who we serve', published: true },
  { id: 'solutions', title: 'Solutions', eyebrow: 'PHANTOM products', published: true },
  { id: 'services', title: 'Services', eyebrow: 'What we do', published: true },
];

export const getPublishedDiscoverDestinations = (items = discoverDestinations): DiscoverDestination[] =>
  items.filter((item) => item.published && item.title.trim());

/** Existing Site Content media entries override the slide's local/product photo. */
export const resolveDiscoverImage = (
  imageAsset: DiscoverImage,
  media?: Record<string, { src: string; alt: string }>,
): DiscoverImage => {
  const managed = media?.[imageAsset.mediaKey];
  return {
    ...imageAsset,
    src: managed?.src?.trim() || imageAsset.src,
    alt: managed?.alt?.trim() || imageAsset.alt,
  };
};
