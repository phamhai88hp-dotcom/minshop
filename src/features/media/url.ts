/**
 * Public URL for a stored object. The single place that knows how a media key
 * becomes a URL, so products, pages, and branding cannot drift apart.
 *
 * With `baseUrl` set (config.images.baseUrl, from IMAGE_BASE_URL — e.g. an R2
 * custom domain) it returns an absolute URL that bypasses the Worker's /images
 * route; otherwise a root-relative `/images/...` path.
 */
// Fixed allowlist: only the six demo keys can resolve to external reference photos.
const DEMO_PHOTOS: Readonly<Record<string, string>> = {
  "demo-ceramics/binh-men-lam.svg": "https://commons.wikimedia.org/wiki/Special:FilePath/Vase%2C_white_glaze_ceramic_with_cobalt_blue_patterns_-_Early_Le_dynasty%2C_15th_century_AD_-_Vietnam_National_Museum_of_Fine_Arts_-_Hanoi%2C_Vietnam_-_DSC05375.JPG?width=640",
  "demo-ceramics/am-tra-men-ngoc.svg": "https://commons.wikimedia.org/wiki/Special:FilePath/Teapot%2C_celadon_glaze_ceramic_-_L%C3%BD_dynasty%2C_11th-12th_century_AD_-_Vietnam_National_Museum_of_Fine_Arts_-_Hanoi%2C_Vietnam_-_DSC05386.JPG?width=640",
  "demo-ceramics/bat-men-kem.svg": "https://commons.wikimedia.org/wiki/Special:FilePath/Big_bowl%2C_ivory_white_glaze_ceramic_-_L%C3%BD_dynasty%2C_11th-12th_century_AD_-_Vietnam_National_Museum_of_Fine_Arts_-_Hanoi%2C_Vietnam_-_DSC05382.JPG?width=640",
  "demo-ceramics/coc-gom-nau.svg": "https://commons.wikimedia.org/wiki/Special:FilePath/Mug%2C_David_%26_John_Philip_Elers%2C_Staffordshire%2C_England%2C_1693-1698%2C_unglazed_red_stoneware%2C_HD_96.032_-_Flynt_Center_of_Early_New_England_Life_-_Deerfield%2C_Massachusetts_-_DSC04694_(cropped).jpg?width=640",
  "demo-ceramics/dia-men-lam.svg": "https://commons.wikimedia.org/wiki/Special:FilePath/Plate_with_Vegetal_Design.jpg?width=640",
  "demo-ceramics/lo-hoa-men-trang.svg": "https://commons.wikimedia.org/wiki/Special:FilePath/Yuan_White_Glaze_Porcelain_Vase.jpg?width=640"
};

export function mediaUrl(imageKey: string, baseUrl = ''): string {
  // Owner-provided and AI demo assets bundled in public/; never route through R2.
  if (/^demo-nguyet-thu\/(?:d01|d02|d03|h21|h18)-[1-3]\.webp$/.test(imageKey)) return `/${imageKey}`;
  if (Object.prototype.hasOwnProperty.call(DEMO_PHOTOS, imageKey)) return DEMO_PHOTOS[imageKey];
  return baseUrl ? `${baseUrl}/${imageKey}` : `/images/${imageKey}`;
}
