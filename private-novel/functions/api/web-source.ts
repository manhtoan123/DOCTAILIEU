import {handleWebSource} from '../../server/web-source';
import type {CloudDeviceEnv} from '../../server/cloud-device-auth';

export const onRequest: PagesFunction<CloudDeviceEnv> = context =>
  handleWebSource(context.request, context.env);
