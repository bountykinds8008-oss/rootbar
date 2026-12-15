// Anonymous, approximate counters. No customer data, cookie or ID is required.
// GET ?report=0 (today JST) through 7 writes totals ONLY to project logs.
// Add &qa=1 for the separate test bucket. Never use taps as bookings.
const { getCache } = require('@vercel/functions');
const origins = ['https://rootbar.vercel.app', 'https://rootbar.pages.dev'];
const schema = /^(live|qa)\|(home|day|night|form)\|(entry|view|open|quote|draft|copy|phone|instagram)\|(day|night|na)\|(instagram|google_maps|google_ads|google|line|x|jmty|rootbar_day|rootbar_night|rootbar_vercel|other)$/;
let serial = Promise.resolve();
module.exports = async function pulse(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  const end = code => { res.statusCode=code; res.end(); };
  const cache = getCache();
  const day = n => new Date(Date.now()+32400000-n*86400000).toISOString().slice(0,10);
  const key = (bucket,d) => 'rootbar-v2-'+bucket+'-'+d;
  if (req.method==='GET') {
    const {report,qa} = req.query;
    if (typeof report==='string' && /^[0-7]$/.test(report)) {
      const d=day(+report), bucket=qa==='1'?'qa':'live';
      // Separate writes for adjacent steps, such as quote and draft.
      const actions=['entry','view','open','quote','draft','copy','phone','instagram'];
      const parts=await Promise.all(actions.map(a=>cache.get(key(bucket,d)+'-'+a)));
      const data=parts.filter(Boolean).reduce((out,part)=>{
        if(!out)return part;
        if(part.first<out.first)out.first=part.first;
        Object.assign(out.counts,part.counts);
        return out;
      },null);
      console.log('RB_REPORT '+bucket+' '+d+' '+JSON.stringify(data||null));
    }
    return end(204);
  }
  const origin=req.headers.origin;
  if (!origins.includes(origin)) return end(403);
  res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Vary','Origin');
  if(req.method!=='POST') return end(405);
  if(!/^text\/plain\b/i.test(req.headers['content-type']||'') || +req.headers['content-length']>96) return end(400);
  const str=req.body;
  if(typeof str!=='string' || str.length>96 || !schema.test(str)) return end(400);
  const [bucket,page,event,slot,source]=str.split('|');
  if ((page==='form') !== (origin===origins[1])) return end(400);
  if (bucket==='live' && /bot|crawler|spider|preview|headless|lighthouse|facebookexternalhit|slurp/i.test(req.headers['user-agent']||'')) return end(204);
  const d=day(0), k=key(bucket,d)+'-'+event;
  // Serialize concurrent requests in this instance. Different workers may race.
  const increment = async () => {
    const data=(await cache.get(k)) || {first:new Date().toISOString(),counts:{}};
    const c=data.counts;
    const inc=name=>{c[name]=(c[name]||0)+1;};
    inc(page+'.'+event);
    if(slot!=='na') inc('slot.'+slot+'.'+event);
    if(source!=='other') inc('src.'+source+'.'+event);
    await cache.set(k,data,{ttl:86400*14});
    console.log('RB_EVENT '+d+' '+str);
  };
  const result=serial.then(increment);
  serial=result.catch(()=>{});
  try {await result;return end(204);}
  catch {console.warn('RB_WRITE_FAILED '+d+' '+str);return end(503);}
};
