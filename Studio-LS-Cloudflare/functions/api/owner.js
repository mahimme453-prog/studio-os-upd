import handler from '../../lib/owner.mjs';
export function onRequest({request,env}) {
  return handler(request,env);
}
