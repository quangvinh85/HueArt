export type HomepageText={vi:string;en:string;fr:string};
export type HomepageSettings={version:number;eyebrow:HomepageText;tagline:HomepageText;backgroundArtworkId:string;backgroundBannerId?:string;backgroundBannerUrl?:string};
export type HomepageBanner={id:string;name:string;imageUrl:string;thumbnailUrl:string;width:number;height:number;createdAt:string};
export const defaultHomepageSettings:HomepageSettings={version:0,backgroundArtworkId:'meridian-gate-twilight',eyebrow:{vi:'Góc nhìn từ xứ Huế',en:'A perspective from Hue',fr:'Un regard depuis Huế'},tagline:{vi:'Mang 1 tác phẩm nghệ thuật về với bạn',en:'Bring a work of art home',fr:'Emportez une œuvre d’art chez vous'}};
