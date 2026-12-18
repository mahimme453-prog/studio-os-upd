import { createHmac, timingSafeEqual } from 'node:crypto';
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
    if (req.method==='GET') {
      if (action==='session') return respond({owner});
      if (action!=='announcement') return respond({error:'Not found.'},404);
      return respond({announcement:await getStore({name:'studio-owner',consistency:'strong'}).get('announcement',{type:'json'})});
    }
    if (req.method!=='POST') return respond({error:'Method not allowed.'},405);
    if (req.headers.get('origin')!==url.origin) return respond({error:'Invalid origin.'},403);
    const text=await req.text();
    if (text.length>4096) return respond({error:'Request too large.'},413);
    let input; try { input=JSON.parse(text); } catch { return respond({error:'Invalid request.'},400); }
    if (action==='login') {
      if (input?.username!=='admin' || typeof input.password!=='string' || !equal(input.password,password)) return respond({error:'Incorrect owner credentials.'},401);
      const until=Math.floor(Date.now()/1000)+3600;
      return respond({owner:true},200,{'Set-Cookie':`studio_owner=${until}.${sign(until)}; ${cookieOptions}; Max-Age=3600`});
    }
    if (action==='logout') return respond({owner:false},200,{'Set-Cookie':`studio_owner=; ${cookieOptions}; Max-Age=0`});
    if (!owner) return respond({error:'Owner sign-in required.'},401);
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
