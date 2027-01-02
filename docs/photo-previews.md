# Photo preview quality

The legacy browser preview was JPEG quality 72, followed by server JPEG quality 68 and nearest-neighbour downsampling. Its 160/480/960 labels describe the long edge, but the UI declared them as width descriptors. Portraits could therefore select undersized sources. Original uploads are stored separately; changing preview quality must never rewrite those originals or historical orders.

## Current delivery

- New successful contributor/admin uploads keep their original native response and legal consent flow. A Vercel wrapper additionally generates watermarked 960/1920 JPEGs from the original upload bytes, not from an existing preview. Failures defer quality generation without failing the saved upload; admins can retry.
- High-quality derivatives use Lanczos resizing, quality 90, 4:4:4 chroma, EXIF orientation normalization, sRGB output and the existing four baked-in watermark stamps. Metadata is stripped, input is bounded to 40 megapixels, and small sources are never enlarged.
- Private Blob keys are scoped to the existing backend database. Immutable writes and existence checks make retries safe. No new account or subscription is introduced. Larger previews increase stored bytes and transfer, so normal plan limits still apply.
- Public reads verify the current legacy publication/hidden/deleted state first. HEAD is allowed by the proxy only for public catalogue previews; a GET guard is used if the legacy Worker does not support HEAD. No public path fetches an original, and no-store prevents serving a withdrawn uploaded photo from the browser cache.
- Missing/unavailable quality storage falls back only to the legacy watermarked 960 preview. Static sources fall back to preview-v2. Image selection no longer advertises false width descriptors. The large-photo modal shows the full composition without cropping.

## Rebuilding published uploads

In Admin → Thư viện ảnh, choose **Tạo lại ảnh xem trước**. The tool reads published catalogue pages, skips static originals (already packaged as preview-v3), and processes uploaded photos sequentially. Keep the page open. Stop finishes the current photo. Repeating a completed item reuses its derivatives and does not read its original again. Three consecutive errors stop the batch for review. A batch is bounded to 2,400 catalogue entries.

The server requires an existing admin/sub-admin session, a completed password change and matching Origin. Revoked Thanhfab sessions remain blocked centrally and in the repair gateway. The source is fetched from the existing authenticated original-image endpoint, bounded to 8 MiB, and never returned to the browser. The JSON response contains status only. Prices, original images, publication decisions and order records are not modified.

## Static catalogue regeneration

Run `node scripts/create-quality-catalogue.mjs <authorized-private-original-directory>` offline. Every source must match `server/originals-manifest.json` SHA-256. Only the resulting watermarked preview-v3 JPEGs are committed. Build/deploy only verifies these public derivatives exist; it never needs the original source directory or Git history. Ignored source copies stay outside public assets.

Validation covers exact upload bytes/receipt preservation, auth and Origin checks, current visibility before Blob reads, retry recovery, legacy fallback, source orientation, no enlargement, stripped metadata and watermarks in all four quadrants. Native Vercel builder tests exercise loading Sharp in the packaged function.
