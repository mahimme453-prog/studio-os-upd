import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { storeFor } from './d1-store.mjs';
const respond = (body,status=200,headers={}) => Response.json(body,{status,headers:{'Cache-Control':'no-store',...headers}});
const equal = (a,b) => { const x=Buffer.from(a),y=Buffer.from(b); return x.length===y.length && timingSafeEqual(x,y); };
const cookieOptions='Path=/api/owner; HttpOnly; Secure; SameSite=Strict';
const statApps = ['edge','messages','photos','paint','notepad','explorer','youtube','weather','settings','calc','calendar','camera','clock','excel','games','instagram','mail','maps','powerpoint','snip','store','terminal','word'];
async function statsUpdate(store,key,merge) {
  for (let attempt=0;attempt<6;attempt++) {
    const old=await store.getWithMetadata(key,{type:'json'});
    const next=merge(old?.data || {});
    const result=await store.setJSON(key,next,old?{onlyIfMatch:old.etag}:{onlyIfNew:true});
    if (result.modified) return;
  }
  throw Error('Statistics busy');
}
export default async function handler(req, env) {
  const getStore=options=>storeFor(env.STUDIO_DB, typeof options==='string'?options:options.name);
  const secret=env.STUDIO_OWNER_SECRET, password=env.STUDIO_OWNER_PASSWORD;
  if (!secret || secret.length<32 || !password || password.length<16) return respond({error:'Owner services are not configured.'},503);
  const url=new URL(req.url);
  const action=url.searchParams.get('action');
  const token=(req.headers.get('cookie')||'').match(/(?:^|;\s*)studio_owner=([^;]+)/)?.[1] || '';
  const sign = expiry => createHmac('sha256',secret).update(`owner:${expiry}`).digest('hex');
  const [expiry,sig]=token.split('.');
  const owner=!!sig && /^\d{10}$/.test(expiry) && Number(expiry)>Date.now()/1000 && equal(sig,sign(expiry));
  const lobbyToken=(req.headers.get('cookie')||'').match(/(?:^|;\s*)studio_lobby=([^;]+)/)?.[1] || '';
  const [lobbyId,lobbySig]=lobbyToken.split('.');
  const lobbySign=id=>createHmac('sha256',secret).update(`lobby:${id}`).digest('hex');
  const member=/^[0-9a-f-]{36}$/.test(lobbyId) && lobbySig && equal(lobbySig,lobbySign(lobbyId)) ? lobbyId : null;
  const lobbyStore=()=>getStore({name:'studio-lobby',consistency:'strong'});
  const lobbyView=(state,id)=>({messages:state?.messages||[],self:id,banned:!!(id&&state?.banned?.[id])});
  try {
    if (req.method==='GET' && (action==='lobby' || action==='lobby-moderation')) {
      if (action==='lobby-moderation' && !owner) return respond({error:'Owner sign-in required.'},401);
      const state=await lobbyStore().get('room',{type:'json'});
      if(action==='lobby-moderation') return respond({messages:state?.messages||[],banned:state?.banned||{}});
      return respond(lobbyView(state,member));
    }
    if (action==='stats'  && req.method==='GET') {
      if (!owner) return respond({error:'Owner sign-in required.'},401);
      const store=getStore({name:'studio-stats',consistency:'strong'});
      const now=Date.now(), minute=Math.floor(now/60000), day=new Date(now).toISOString().slice(0,10);
      const [a,b,c,apps]=await Promise.all([minute,minute-1,minute-2].map(m=>store.get('presence/'+(m%5),{type:'json'})).concat(store.get('apps/'+day,{type:'json'})));
      const active=new Set();
      for(const bucket of [a,b,c]) for(const [id,seen] of Object.entries(bucket||{})) if(seen>=now-120000) active.add(id);
      let signups=0;
      for await(const page of getStore('studio-signups').list({paginate:true})) signups+=page.blobs.length;
      return respond({online:active.size,signups,apps:apps||{},day});
    }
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
    if (action==='lobby-join') {
      const id=member||randomUUID();
      const cookie=`studio_lobby=${id}.${lobbySign(id)}; ${cookieOptions}; Max-Age=31536000`;
      return respond(lobbyView(await lobbyStore().get('room',{type:'json'}),id),200,member?{}:{'Set-Cookie':cookie});
    }
    if (action==='lobby-send') {
      if (!member) return respond({error:'Reopen the lobby to start your chat session.'},401);
      const text=typeof input?.text==='string'?input.text.trim():'';
      const name=typeof input?.name==='string'?input.name.trim().replace(/[\p{Cc}\p{Cf}]/gu,'').trim():'';
      if (!text || text.length>500 || !name || name.length>20) return respond({error:'Enter a message up to 500 characters.'},400);
      const now=Date.now();
      try {
        await statsUpdate(lobbyStore(),'room',state=>{
          if(state.banned?.[member]) throw Error('lobby-banned');
          const messages=state.messages||[];
          if(messages.some(m=>m.member===member&&now-m.time<2500)) throw Error('lobby-rate');
          state.messages=[...messages,{id:randomUUID(),member,name,text,time:now}].slice(-60);
          return state;
        });
      } catch(e) {
        if(e.message==='lobby-banned') return respond({error:'This browser identity is banned from the lobby.'},403);
        if(e.message==='lobby-rate') return respond({error:'Give it a moment before sending again.'},429);
        throw e;
      }
      return respond(lobbyView(await lobbyStore().get('room',{type:'json'}),member));
    }
    if (action==='lobby-moderation') {
      if(!owner) return respond({error:'Owner sign-in required.'},401);
      const {id,operation}=input||{};
      if(typeof id!=='string'||!(/^[0-9a-f-]{36}$/.test(id))||!['ban','unban'].includes(operation)) return respond({error:'Invalid moderation request.'},400);
      try {
        await statsUpdate(lobbyStore(),'room',state=>{
          state.banned=state.banned||{};
          if(operation==='unban') delete state.banned[id];
          else {
            const message=(state.messages||[]).find(m=>m.member===id);
            if(!message||id===member||Object.keys(state.banned).length>=500) throw Error('lobby-invalid-ban');
            state.banned[id]=message.name;
            state.messages=state.messages.filter(m=>m.member!==id);
          }
          return state;
        });
      } catch(e) {
        if(e.message==='lobby-invalid-ban') return respond({error:'This sender is unavailable for banning, or the ban list is full.'},409);
        throw e;
      }
      return respond({updated:true});
    }
    if (action==='stats-pulse') {
      if(typeof input?.id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.id)) return respond({error:'Invalid session ID.'},400);
      const store=getStore({name:'studio-stats',consistency:'strong'});
      const now=Date.now(), minute=Math.floor(now/60000);
      const apps=Object.entries(input.apps||{}).filter(([id,n])=>statApps.includes(id)&&Number.isInteger(n)&&n>0&&n<=100);
      // Rotate presence keys so older activity is overwritten, not kept as a session history.
      await statsUpdate(store,'presence/'+(minute%5),old=>Object.fromEntries([...Object.entries(old).filter(([,t])=>t>=minute*60000),[input.id,now]]));
      if(apps.length) await statsUpdate(store,'apps/'+new Date(now).toISOString().slice(0,10),old=>{
        for(const [id,n] of apps) old[id]=(old[id]||0)+n;
        return old;
      });
      return respond({recorded:true});
    }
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
