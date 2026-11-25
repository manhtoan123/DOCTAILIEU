import type {DictionaryStats} from './dictionary-reader';

export const BUNDLED_DICTIONARY_PATH='/assets/dictionaries/';
export const STOCK_DICTIONARY_KINDS=['vp','names','hanviet','chapter','number','pronouns','blacklist'] as const;
export interface BundledDictionaryEntry {
  kind:typeof STOCK_DICTIONARY_KINDS[number];
  name:string;
  bytes:number;
  sha256:string;
  packed?:{bytes:number;sha256:string;stats:DictionaryStats};
}
export interface BundledDictionaryManifest { version:1; dictionaries:BundledDictionaryEntry[] }
