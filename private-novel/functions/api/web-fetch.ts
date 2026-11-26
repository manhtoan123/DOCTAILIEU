import {handleWebFetch} from '../../server/web-fetch';
import type {CloudDeviceEnv} from '../../server/cloud-device-auth';

export const onRequest: PagesFunction<CloudDeviceEnv> = context =>
  handleWebFetch(context.request, context.env);
