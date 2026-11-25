import {validateSharedImage,type SharedImage} from '../../sync-cloud/services/shared-image-schema';

export interface AlbumAvatar {userId:string;image:SharedImage}
export const MAX_ALBUM_LINKS=8;
export const MAX_ALBUM_LINK_LENGTH=2048;

export function validateAlbumLinks(value:unknown):string[]{
  if(!Array.isArray(value)||value.length>MAX_ALBUM_LINKS)throw Error(`Mỗi Album lưu tối đa ${MAX_ALBUM_LINKS} link.`);
  const links=value.map(link=>{
    if(typeof link!=='string'||link.length>MAX_ALBUM_LINK_LENGTH||!/^https:\/\/[^/]/i.test(link)||/[\\\s\u0000-\u001f\u007f]/u.test(link)){
      throw Error('Mỗi link phải là địa chỉ HTTPS hợp lệ.');
    }
    const url=URL.canParse(link)?new URL(link):undefined;
    if(!url||url.protocol!=='https:'||url.username||url.password)throw Error('Mỗi link phải là địa chỉ HTTPS hợp lệ.');
    return link;
  });
  return [...new Set(links)];
}

const defaults=new Map<string,string[]>([
  ['AXMI 逸',[
    'https://sxsy33.com/search.php?mod=forum&searchid=68988&orderby=dateline&ascdesc=desc&searchsubmit=yes&kw=%E9%80%B8',
    'https://www.pixiv.net/en/users/102669724/novels',
  ]],
  ['Coco不当人啦',[
    'https://sxsy33.com/search.php?mod=forum&searchid=71156&orderby=dateline&ascdesc=desc&searchsubmit=yes&kw=coco',
    'https://www.pixiv.net/en/users/43420481',
  ]],
  ['Đêm không thể say giấc',[
    'https://sxsy33.com/search.php?mod=forum&searchid=72581&orderby=dateline&ascdesc=desc&searchsubmit=yes&kw=%E5%A4%9C%E4%B8%8D%E8%83%BD%E5%AF%90',
    'https://www.pixiv.net/en/users/110507113',
  ]],
  ['DeathFish',[
    'https://sxsy33.com/search.php?mod=forum&searchid=75385&orderby=lastpost&ascdesc=desc&searchsubmit=yes&kw=DeathFish',
    'https://www.pixiv.net/en/users/120468883',
  ]],
  ['正义人',['https://www.pixiv.net/en/users/14036389']],
  ['花奇妙',['https://www.pixiv.net/en/users/101659742']],
  ['你的性癖手册',['https://www.pixiv.net/en/users/77841520']],
  ['黑月何时嚎叫？',['https://www.pixiv.net/en/users/51854218']],
]);

export const albumLinks=(path:string,links?:string[])=>links??defaults.get(path)??[];

const pixivAvatars=new Map([
  ['102669724','axmi-profile.png'],
  ['43420481','coco-profile.png'],
  ['16388356','copness-profile.png'],
  ['110507113','night-profile.jpg'],
  ['120468883','deathfish-profile.png'],
  ['14036389','pixiv-14036389.jpg'],
  ['101659742','pixiv-101659742.png'],
  ['77841520','pixiv-77841520.png'],
  ['51854218','pixiv-51854218.jpg'],
  ['58525327','pixiv-58525327.png'],
]);

export function albumAvatarSource(links:string[]){
  for(const href of links){
    const {hostname,pathname}=new URL(href);
    if(hostname!=='www.pixiv.net'&&hostname!=='pixiv.net')continue;
    const id=pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?users\/([1-9]\d{0,14})(?:\/|$)/i)?.[1];
    if(id)return {id,local:pixivAvatars.get(id)};
  }
}

export function validateAlbumAvatar(value:unknown,links:string[]):AlbumAvatar{
  const avatar=value as AlbumAvatar;
  if(!avatar||typeof avatar.userId!=='string'||albumAvatarSource(links)?.id!==avatar.userId)throw Error('Ảnh Pixiv không khớp link của Album.');
  return {userId:avatar.userId,image:validateSharedImage(avatar.image)};
}

export function albumLinkSite(href:string){
  const {hostname}=new URL(href);
  if(hostname==='www.pixiv.net'||hostname==='pixiv.net')return {name:'Pixiv',icon:'pixiv.ico'};
  if(hostname==='sxsy33.com'||hostname==='www.sxsy33.com')return {name:'SXSY',icon:'sxsy.ico'};
  return {name:hostname};
}
