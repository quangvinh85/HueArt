import type {ArtworkPriceDraft} from './artworkPriceDraft';

// Upload defaults are separate from existing artworks and historical orders.
export function newArtworkPriceDraft():ArtworkPriceDraft{
 return {copyright:'100','high-resolution':'50','framed-print':'30'};
}
