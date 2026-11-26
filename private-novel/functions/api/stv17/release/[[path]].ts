import {handleStv17Release, type Stv17ReleaseEnv} from '../../../../server/stv17-release';

export const onRequest: PagesFunction<Stv17ReleaseEnv> = context =>
  handleStv17Release(context.request, context.env, promise => context.waitUntil(promise));
