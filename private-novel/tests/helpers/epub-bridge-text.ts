import type {Plugin} from 'esbuild';
import {readFile} from 'node:fs/promises';

export const epubBridgeTextPlugin: Plugin = {
 name: 'epub-bridge-text',
 setup(build) {
  build.onLoad({filter:/epub-bridge-v2\.js$/}, async args => {
   if(args.suffix === '?raw')return {contents:await readFile(args.path,'utf8'),loader:'text'};
  });
 },
};
