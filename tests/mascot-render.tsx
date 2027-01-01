import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import assert from 'node:assert/strict';
import {LanguageProvider} from '../src/context/LanguageContext';
import MascotGuide,{GuideArtworkCard} from '../src/shop/MascotGuideWidget';
import {RateContext} from '../src/shop/Price';
import {ARTWORKS} from '../src/data/artworks';
let language='vi';Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>language}});
const no=()=>{};
for(const [lang,title,disclosure]of [['vi','Ống Kính','Chưa kết nối AI'],['en','Lens','AI chat is not connected'],['fr','Objectif','IA conversationnelle non connectée']]){
 language=lang;
 const html=renderToStaticMarkup(<LanguageProvider><MascotGuide open artworks={[]} onOpen={no} onClose={no} onAction={no} onSelectArtwork={no}/></LanguageProvider>);
 assert.ok(html.includes(title));assert.ok(html.includes(disclosure));assert.ok(html.includes('role="dialog"'));assert.ok(html.includes('role="log"'));assert.match(html,/maxlength="400"/i);
}
language='vi';
const card=(prices:Record<string,number>)=>renderToStaticMarkup(<LanguageProvider><RateContext.Provider value={26000}><GuideArtworkCard artwork={{...ARTWORKS[0],photographer:'PRIVATE AUTHOR MUST NOT APPEAR',pricesCents:prices}} showPrices onSelect={no}/></RateContext.Provider></LanguageProvider>);
const first=card({copyright:10000,'high-resolution':5000,'framed-print':3000});for(const price of ['100 USD','50 USD','30 USD'])assert.ok(first.includes(price));assert.ok(!first.includes('PRIVATE AUTHOR MUST NOT APPEAR'));
const updated=card({copyright:12000,'high-resolution':6000,'framed-print':4000});for(const price of ['120 USD','60 USD','40 USD'])assert.ok(updated.includes(price));assert.ok(!updated.includes('100 USD'));
console.log('Mascot UI: three languages, honest guide disclosure, current catalogue prices and hidden author credit passed.');
