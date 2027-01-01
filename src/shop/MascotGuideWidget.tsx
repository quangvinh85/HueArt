import {useEffect,useRef,useState} from 'react';
import {ArrowRight,Camera,MessageCircle,Pause,Play,Send,X} from 'lucide-react';
import type {Artwork} from '../types';
import {useShopLanguage} from './language';
import {guideReply,guideWelcome,type GuideReply,type GuideContext,type GuideAction} from './mascotGuide';
import {artworkCode} from './artworkCode';
import {SALE_OPTIONS,priceCents,startingPriceCents} from './catalog';
import {ProtectedImage} from './ProtectedImage';
import Price from './Price';
import './mascot.css';

const IMAGE='/images/mascot/hueart-photographer.webp';
type Message={id:number;role:'user';text:string}|{id:number;role:'guide';reply:GuideReply};
type Props={open:boolean;hidden?:boolean;artworks:Artwork[];onOpen:()=>void;onClose:()=>void;onAction:(action:GuideAction)=>void;onSelectArtwork:(artwork:Artwork)=>void};
const labels:Record<GuideAction,string>={gallery:'Xem bộ sưu tập',submit:'Gửi tác phẩm',cart:'Mở giỏ hàng',contact:'Liên hệ người bán'};
const suggestions=['Tôi muốn mua ảnh','Gửi tác phẩm thế nào?','Tìm ảnh phù hợp','Cách thanh toán'] as const;

export default function MascotGuide({open,hidden=false,artworks,onOpen,onClose,onAction,onSelectArtwork}:Props){
 const {language,tr}=useShopLanguage();
 const [messages,setMessages]=useState<Message[]>(()=>[{id:0,role:'guide',reply:guideWelcome(language)}]);
 const [draft,setDraft]=useState(''),[hint,setHint]=useState(false);
 const [motionPaused,setMotionPaused]=useState(()=>{try{return localStorage.getItem('hueart_mascot_paused')==='true'||window.matchMedia('(prefers-reduced-motion:reduce)').matches;}catch{return false;}});
 const context=useRef<GuideContext>({topic:'welcome',artworkIds:[]}),sequence=useRef(0);
 const launcher=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null),input=useRef<HTMLInputElement>(null),log=useRef<HTMLDivElement>(null);
 const previousLanguage=useRef(language);
 const close=()=>{onClose();requestAnimationFrame(()=>launcher.current?.focus({preventScroll:true}));};
 useEffect(()=>{
  if(previousLanguage.current===language)return;
  previousLanguage.current=language;context.current={topic:'welcome',artworkIds:[]};
  setMessages([{id:++sequence.current,role:'guide',reply:guideWelcome(language)}]);setDraft('');
 },[language]);
 useEffect(()=>{
  if(hidden||open){setHint(false);if(open){try{sessionStorage.setItem('hueart_mascot_hello_v1','1');}catch{}}return;}
  try{if(sessionStorage.getItem('hueart_mascot_hello_v1'))return;}catch{}
  const show=setTimeout(()=>{setHint(true);try{sessionStorage.setItem('hueart_mascot_hello_v1','1');}catch{}},2400);
  const hide=setTimeout(()=>setHint(false),12000);
  return()=>{clearTimeout(show);clearTimeout(hide);};
 },[hidden,open]);
 useEffect(()=>{
  if(!open||hidden)return;
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();onClose();requestAnimationFrame(()=>launcher.current?.focus({preventScroll:true}));}};
  const viewport=()=>{const v=window.visualViewport;if(!v)return;panel.current?.style.setProperty('--guide-height',v.height+'px');const keyboard=Math.max(0,window.innerHeight-v.height-v.offsetTop);panel.current?.style.setProperty('--guide-keyboard',keyboard+'px');panel.current?.setAttribute('data-keyboard',keyboard>100?'true':'false');};
  viewport();window.visualViewport?.addEventListener('resize',viewport);window.visualViewport?.addEventListener('scroll',viewport);
  document.addEventListener('keydown',key);
  if(window.matchMedia('(min-width:641px)').matches)input.current?.focus({preventScroll:true});else panel.current?.focus({preventScroll:true});
  return()=>{document.removeEventListener('keydown',key);window.visualViewport?.removeEventListener('resize',viewport);window.visualViewport?.removeEventListener('scroll',viewport);};
 },[open,hidden,onClose]);
 useEffect(()=>{if(open&&log.current)log.current.scrollTop=log.current.scrollHeight;},[messages,open]);
 function send(text:string,refocus=false){
  const value=text.trim().slice(0,400);if(!value)return;
  const reply=guideReply(value,language,artworks,context.current);context.current={topic:reply.topic,artworkIds:reply.artworkIds};
  setMessages(current=>[...current.slice(-18),{id:++sequence.current,role:'user',text:value},{id:++sequence.current,role:'guide',reply}]);setDraft('');if(refocus)input.current?.focus({preventScroll:true});
 }
 function action(value:GuideAction){onClose();onAction(value);}
 if(hidden)return null;
 return <aside className={'mascot-guide'+(motionPaused?' is-paused':'')} aria-label={tr('Trợ lý Huế Art')}>
  {!open&&hint&&<div className="mascot-hello"><button type="button" className="mascot-hello-text" onClick={onOpen}>{tr('Chào bạn! Mình giúp bạn chọn ảnh nhé?')}</button><button type="button" className="mascot-hint-close" aria-label={tr('Ẩn lời chào')} onClick={()=>setHint(false)}><X size={13}/></button></div>}
  <button ref={launcher} type="button" className={'mascot-launcher'+(open?' is-open':'')} onClick={open?close:onOpen} aria-label={tr(open?'Đóng hướng dẫn':'Trò chuyện với Ống Kính')} aria-expanded={open} aria-controls="hueart-guide-panel" aria-haspopup="dialog">
   <span className="mascot-figure"><img src={IMAGE} width="96" height="105" alt="" decoding="async"/><span className="mascot-camera-glint" aria-hidden="true"/></span><span className="mascot-launcher-label"><MessageCircle size={12} aria-hidden="true"/>{tr('Hỏi Ống Kính')}</span>
  </button>
  {!open&&<button className="mascot-motion-toggle" type="button" aria-label={tr(motionPaused?'Bật chuyển động mascot':'Tạm dừng chuyển động mascot')} title={tr(motionPaused?'Bật chuyển động mascot':'Tạm dừng chuyển động mascot')} onClick={()=>{setMotionPaused(!motionPaused);try{localStorage.setItem('hueart_mascot_paused',String(!motionPaused));}catch{}}}>{motionPaused?<Play size={10}/>:<Pause size={10}/>}</button>}
  {open&&<section ref={panel} tabIndex={-1} role="dialog" aria-labelledby="hueart-guide-title" aria-describedby="hueart-guide-mode" id="hueart-guide-panel" className="mascot-panel">
   <header className="mascot-panel-header"><span className="mascot-avatar"><img src={IMAGE} width="44" height="48" alt=""/></span><div><h2 id="hueart-guide-title">{tr('Ống Kính')}</h2><p id="hueart-guide-mode"><span aria-hidden="true"/>{tr('Hướng dẫn tự động · Huế Art Photo')}</p></div><button type="button" onClick={close} aria-label={tr('Đóng hướng dẫn')}><X size={20}/></button></header>
   <div ref={log} className="mascot-messages" role="log" aria-label={tr('Cuộc trò chuyện hướng dẫn')} aria-relevant="additions" aria-live="polite">
    {messages.map(message=>message.role==='user'?<div className="mascot-message mascot-user-message" key={message.id}><small>{tr('Bạn')}</small><p>{message.text}</p></div>:<div className="mascot-message mascot-guide-message" key={message.id}>
     <small><Camera size={12} aria-hidden="true"/>{tr('Ống Kính')}</small><p>{message.reply.text}</p>
     {message.reply.artworkIds.length>0&&<div className="mascot-artworks">{message.reply.artworkIds.map(id=>{
      const art=artworks.find(art=>art.id===id);if(!art)return <p className="mascot-unavailable" key={id}>{tr('Ảnh này không còn trong danh mục hiện tại. Hãy xem bộ sưu tập mới nhất.')}</p>;
      return <GuideArtworkCard key={id} artwork={art} showPrices={message.reply.showPrices} onSelect={()=>{onClose();onSelectArtwork(art);}}/>;
     })}</div>}
     {message.reply.actions.length>0&&<div className="mascot-actions">{message.reply.actions.map(value=><button key={value} type="button" onClick={()=>action(value)}>{tr(labels[value])}<ArrowRight size={12}/></button>)}</div>}
    </div>)}
   </div>
   <div className="mascot-suggestions" aria-label={tr('Câu hỏi gợi ý')}>{suggestions.map(source=><button key={source} type="button" onClick={()=>send(tr(source))}>{tr(source)}</button>)}</div>
   <form className="mascot-input" onSubmit={event=>{event.preventDefault();send(draft,true);}}><label className="mascot-sr-only" htmlFor="mascot-question">{tr('Câu hỏi của bạn')}</label><input ref={input} id="mascot-question" value={draft} onChange={event=>setDraft(event.target.value)} maxLength={400} placeholder={tr('Hỏi cách mua, gửi ảnh, hoặc nhập mã ảnh…')} autoComplete="off" enterKeyHint="send"/><button type="submit" disabled={!draft.trim()} aria-label={tr('Gửi câu hỏi')}><Send size={17}/></button></form>
   <p className="mascot-disclosure">{tr('Hướng dẫn theo nội dung website · Chưa kết nối AI trò chuyện.')}</p>
  </section>}
 </aside>;
}

export function GuideArtworkCard({artwork:art,showPrices,onSelect}:{artwork:Artwork;showPrices?:boolean;onSelect:()=>void}){
 const {language,tr}=useShopLanguage();
 return <article className="mascot-artwork"><button type="button" className="mascot-artwork-open" onClick={onSelect}><ProtectedImage src={art.imageUrl} alt="" view="thumb"/><span><strong>{art.titles[language]}</strong><small>{artworkCode(art.id)}</small><span className="mascot-current-price">{tr('Từ ')}<Price cents={startingPriceCents(art)}/></span></span><ArrowRight size={15}/></button>{showPrices&&<dl className="mascot-artwork-prices">{SALE_OPTIONS.map(option=><div key={option.id}><dt>{tr(option.title)}</dt><dd><Price cents={priceCents(art,option.id)}/></dd></div>)}</dl>}</article>;
}
