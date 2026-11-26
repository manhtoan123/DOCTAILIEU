import {handleStv17Sync, type Stv17SyncEnv} from '../../../server/stv17-sync';

export const onRequest: PagesFunction<Stv17SyncEnv> = context =>
  handleStv17Sync(context.request, context.env);
