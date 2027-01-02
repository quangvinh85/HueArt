import type {ArtworkPriceDraft} from './artworkPriceDraft';

// Upload defaults are separate from existing artworks and historical orders.
export function newArtworkPriceDraft():ArtworkPriceDraft{
 return {copyright:'40','high-resolution':'30','framed-print':'20'};
}
