import type {PagesFunction} from '@cloudflare/workers-types';
import {handlePixivImage} from '../../server/pixiv-image';

export const onRequestGet: PagesFunction = ({request}) => handlePixivImage(request);
export const onRequestHead: PagesFunction = ({request}) => handlePixivImage(request);
