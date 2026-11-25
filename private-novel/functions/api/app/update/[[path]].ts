import {handleAppRelease, type AppReleaseEnv} from '../../../../server/app-release';

export const onRequest: PagesFunction<AppReleaseEnv> = context =>
  handleAppRelease(context.request, context.env, promise => context.waitUntil(promise));
