export const ARTWORK_COLLECTIONS = [
  ['imperial-echoes', 'Di sản Huế'],
  ['perfume-river', 'Sông nước'],
  ['living-traditions', 'Đời sống'],
  ['poetic-monochrome', 'Ảnh đen trắng'],
  ['landscapes', 'Ảnh phong cảnh'],
] as const;
export type ArtworkCollection = typeof ARTWORK_COLLECTIONS[number][0];
export const isArtworkCollection = (value: unknown): value is ArtworkCollection =>
  ARTWORK_COLLECTIONS.some(([id]) => id === value);
