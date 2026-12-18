import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { getStore } from '@netlify/blobs';
const respond = (body,status=200,headers={}) => Response.json(body,{status,headers:{'Cache-Control':'no-store',...headers}});
const equal = (a,b) => { const x=Buffer.from(a),y=Buffer.from(b); return x.length===y.length && timingSafeEqual(x,y); };
const cookieOptions='Path=/.netlify/functions/owner; HttpOnly; Secure; SameSite=Strict';
export default async function handler(req) {
  const secret=process.env.STUDIO_OWNER_SECRET, password=process.env.STUDIO_OWNER_PASSWORD;
  if (!secret || secret.length<32 || !password || password.length<16) return respond({error:'Owner services are not configured.'},503);
  const url=new URL(req.url);
  const action=url.searchParams.get('action');
  const token=(req.headers.get('cookie')||'').match(/(?:^|;\s*)studio_owner=([^;]+)/)?.[1] || '';
  const sign = expiry => createHmac('sha256',secret).update(`owner:${expiry}`).digest('hex');
  const [expiry,sig]=token.split('.');
  const owner=!!sig && /^\d{10}$/.test(expiry) && Number(expiry)>Date.now()/1000 && equal(sig,sign(expiry));
  try {
    if (action==='signup-count' && req.method==='GET') {
      const store=getStore('studio-signups');
      let count=0;
      for await (const page of store.list({paginate:true})) count+=page.blobs.length;
      return respond({count});
    }
    if (req.method==='GET') {
      if (action==='session') return respond({owner});
      if (action==='wallpaper') {
        const store=getStore({name:'studio-owner',consistency:'strong'});
        const result=await store.getWithMetadata('wallpaper',{type:'json'});
        const wallpaper=result?.data ?? null;
        return respond(wallpaper && wallpaper.version===url.searchParams.get('version') ? {unchanged:true} : {wallpaper});
      }
      if (action!=='announcement') return respond({error:'Not found.'},404);
      return respond({announcement:await getStore({name:'studio-owner',consistency:'strong'}).get('announcement',{type:'json'})});
    }
    if (req.method!=='POST') return respond({error:'Method not allowed.'},405);
    if (req.headers.get('origin')!==url.origin) return respond({error:'Invalid origin.'},403);
    if (action==='wallpaper' && !owner) return respond({error:'Owner sign-in required.'},401);
    const limit=action==='wallpaper'?1050000:4096;
    if (Number(req.headers.get('content-length'))>limit) return respond({error:'Request too large.'},413);
    const text=await req.text();
    if (text.length>limit) return respond({error:'Request too large.'},413);
    let input; try { input=JSON.parse(text); } catch { return respond({error:'Invalid request.'},400); }
    if (action==='signup-count') {
      if (typeof input?.id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.id)) return respond({error:'Invalid signup ID.'},400);
      await getStore('studio-signups').set(input.id,'1',{onlyIfNew:true});
      return respond({recorded:true});
    }
    if (action==='login') {
      if (input?.username!=='admin' || typeof input.password!=='string' || !equal(input.password,password)) return respond({error:'Incorrect owner credentials.'},401);
      const until=Math.floor(Date.now()/1000)+3600;
      return respond({owner:true},200,{'Set-Cookie':`studio_owner=${until}.${sign(until)}; ${cookieOptions}; Max-Age=3600`});
    }
    if (action==='logout') return respond({owner:false},200,{'Set-Cookie':`studio_owner=; ${cookieOptions}; Max-Age=0`});
    if (!owner) return respond({error:'Owner sign-in required.'},401);
    if (action==='wallpaper') {
      const store=getStore({name:'studio-owner',consistency:'strong'});
      if (input?.image===null) { await store.delete('wallpaper'); return respond({wallpaper:null}); }
      if (typeof input?.image!=='string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(input.image) || !Buffer.from(input.image.slice(23),'base64').subarray(0,3).equals(Buffer.from([255,216,255]))) return respond({error:'Choose a valid JPEG image.'},400);
      const wallpaper={image:input.image,version:randomUUID()};
      await store.setJSON('wallpaper',wallpaper);
      return respond({wallpaper});
    }
    if (action==='announcement') {
      const message=typeof input?.message==='string'?input.message.trim():null;
      if (message===null || message.length>500) return respond({error:'Use up to 500 characters.'},400);
      const store=getStore({name:'studio-owner',consistency:'strong'});
      if (!message) { await store.delete('announcement'); return respond({announcement:null}); }
      const announcement={message,updatedAt:new Date().toISOString()};
      await store.setJSON('announcement',announcement);
      return respond({announcement});
    }
    return respond({error:'Not found.'},404);
  } catch { return respond({error:'Owner service temporarily unavailable.'},503); }
}
