'use strict';
/* Ringout Rumble server: static site + accounts + Elo ranks + websocket matchmaking/relay. No dependencies (Node 22+). */
const http=require('node:http'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');

const PORT=+process.env.PORT||8080;
const ROOT=path.join(__dirname,'public');
const DB_PATH=process.env.DB_PATH||path.join(__dirname,'data','rumble.db');
const TRUST_PROXY=process.env.TRUST_PROXY==='1';
const ALLOWED=(process.env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean);

/* ---------- storage: local SQLite file, or a hosted Turso database when TURSO_URL is set (survives free-host restarts) ---------- */
const SCHEMA=[
 `CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT NOT NULL,name_lc TEXT NOT NULL UNIQUE,salt TEXT NOT NULL,hash TEXT NOT NULL,rating INTEGER NOT NULL DEFAULT 1000,wins INTEGER NOT NULL DEFAULT 0,losses INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS matches(id INTEGER PRIMARY KEY,winner INTEGER,loser INTEGER,wdelta INTEGER,ldelta INTEGER,created INTEGER)`,
 `CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v TEXT)`];
const SQL={
 byName:'SELECT * FROM users WHERE name_lc=?',byId:'SELECT * FROM users WHERE id=?',
 insert:'INSERT INTO users(name,name_lc,salt,hash,created) VALUES(?,?,?,?,?)',
 upd:'UPDATE users SET rating=?,wins=wins+?,losses=losses+? WHERE id=?',
 match:'INSERT INTO matches(winner,loser,wdelta,ldelta,created) VALUES(?,?,?,?,?)',
 board:'SELECT name,rating,wins,losses FROM users WHERE wins+losses>0 ORDER BY rating DESC,wins DESC LIMIT 50',
 getMeta:'SELECT v FROM meta WHERE k=?',setMeta:'INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)'};
function localStore(){
 const {DatabaseSync}=require('node:sqlite');
 fs.mkdirSync(path.dirname(DB_PATH),{recursive:true});
 const db=new DatabaseSync(DB_PATH);db.exec('PRAGMA journal_mode=WAL');for(const t of SCHEMA)db.exec(t);
 const prep={};for(const k in SQL)prep[k]=db.prepare(SQL[k]);
 return {kind:'sqlite file',
  async all(k,a=[]){return prep[k].all(...a)},async get(k,a=[]){return prep[k].get(...a)},async run(k,a=[]){prep[k].run(...a)},
  async tx(list){db.exec('BEGIN');try{for(const [k,a] of list)prep[k].run(...a);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}}};
}
function tursoStore(){
 const base=process.env.TURSO_URL.replace(/^libsql:\/\//,'https://').replace(/\/$/,''),tok=process.env.TURSO_TOKEN||'';
 const arg=v=>v===null||v===undefined?{type:'null'}:typeof v==='number'?{type:'integer',value:String(Math.trunc(v))}:{type:'text',value:String(v)};
 const cell=c=>c.type==='null'?null:c.type==='integer'||c.type==='float'?Number(c.value):c.value;
 async function pipe(stmts){
  const body={requests:[...stmts.map(([sql,a=[]])=>({type:'execute',stmt:{sql,args:a.map(arg)}})),{type:'close'}]};
  const r=await fetch(base+'/v2/pipeline',{method:'POST',headers:{authorization:'Bearer '+tok,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw new Error('database '+r.status);
  const j=await r.json();
  return j.results.slice(0,stmts.length).map(x=>{
   if(x.type!=='ok')throw new Error(x.error?.message||'database error');
   const res=x.response.result,names=res.cols.map(c=>c.name);
   return res.rows.map(row=>Object.fromEntries(row.map((c,i)=>[names[i],cell(c)])));
  });
 }
 const one=async(sql,a)=>(await pipe([[sql,a]]))[0];
 return {kind:'Turso database',init:async()=>{await pipe(SCHEMA.map(t=>[t]))},
  async all(k,a=[]){return one(SQL[k],a)},async get(k,a=[]){return (await one(SQL[k],a))[0]},async run(k,a=[]){await one(SQL[k],a)},
  async tx(list){await pipe([['BEGIN'],...list.map(([k,a])=>[SQL[k],a]),['COMMIT']])}};
}
const db=process.env.TURSO_URL?tursoStore():localStore();
let SECRET=process.env.SECRET;

/* ---------- ranks ---------- */
const TIERS=[['Champion',1700],['Diamond',1500],['Platinum',1300],['Gold',1100],['Silver',900],['Bronze',0]];
const tierOf=r=>TIERS.find(t=>r>=t[1])[0];
const pub=u=>({name:u.name,rating:u.rating,tier:tierOf(u.rating),wins:u.wins,losses:u.losses});
const sess=u=>({id:u.id,...pub(u)});
async function applyElo(winId,loseId){
 const w=await db.get('byId',[winId]),l=await db.get('byId',[loseId]);if(!w||!l)return null;
 const ex=1/(1+10**((l.rating-w.rating)/400)),K=u=>u.wins+u.losses<20?40:24;
 const wd=Math.max(1,Math.round(K(w)*(1-ex))),ld=-Math.round(K(l)*ex),nl=Math.max(100,l.rating+ld);
 await db.tx([['upd',[w.rating+wd,1,0,w.id]],['upd',[nl,0,1,l.id]],['match',[w.id,l.id,wd,nl-l.rating,Date.now()]]]);
 return {w:{...pub({...w,rating:w.rating+wd,wins:w.wins+1}),delta:wd},l:{...pub({...l,rating:nl,losses:l.losses+1}),delta:nl-l.rating}};
}

/* ---------- accounts ---------- */
const scrypt=(pw,salt)=>new Promise((res,rej)=>crypto.scrypt(pw,salt,32,(e,k)=>e?rej(e):res(k.toString('hex'))));
const sign=s=>crypto.createHmac('sha256',SECRET).update(s).digest('hex');
const mkToken=id=>{const p=`${id}.${Date.now()+30*864e5}`;return p+'.'+sign(p)};
async function readToken(t){
 if(typeof t!=='string')return null;const [id,exp,sig]=t.split('.');if(!sig||!(+exp>Date.now()))return null;
 const want=sign(`${id}.${exp}`);if(want.length!==sig.length||!crypto.timingSafeEqual(Buffer.from(want),Buffer.from(sig)))return null;
 return (await db.get('byId',[+id]))||null;
}
const NAME_RE=/^[A-Za-z0-9_]{3,16}$/;
const hits=new Map();
function limited(ip){const n=Date.now(),h=hits.get(ip)||{c:0,t:n};if(n-h.t>6e5){h.c=0;h.t=n}h.c++;hits.set(ip,h);return h.c>25}
setInterval(()=>{const n=Date.now();for(const [k,v] of hits)if(n-v.t>6e5)hits.delete(k)},6e5).unref();
const clientIp=req=>TRUST_PROXY&&req.headers['x-forwarded-for']?String(req.headers['x-forwarded-for']).split(',')[0].trim():req.socket.remoteAddress;

/* ---------- http ---------- */
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon','.json':'application/json','.txt':'text/plain','.mp4':'video/mp4','.webp':'image/webp'};
const CORS={'access-control-allow-origin':'*','access-control-allow-headers':'content-type, authorization','access-control-allow-methods':'GET, POST, OPTIONS','access-control-max-age':'86400'};
const json=(res,code,o)=>{res.writeHead(code,{'content-type':'application/json','cache-control':'no-store',...CORS});res.end(JSON.stringify(o))};
function body(req){return new Promise((res,rej)=>{let s='';req.on('data',c=>{s+=c;if(s.length>2048){rej(new Error('big'));req.destroy()}});req.on('end',()=>{try{res(JSON.parse(s||'{}'))}catch(e){rej(e)}});req.on('error',rej)})}
const bearer=req=>readToken((req.headers.authorization||'').replace(/^Bearer /,''));
async function api(req,res,url){
 try{
  if(req.method==='POST'&&(url.pathname==='/api/register'||url.pathname==='/api/login')){
   if(limited(clientIp(req)))return json(res,429,{error:'Too many attempts. Try again in a few minutes.'});
   const b=await body(req),name=String(b.name||'').trim(),pw=String(b.password||'');
   if(url.pathname==='/api/register'){
    if(!NAME_RE.test(name))return json(res,400,{error:'Usernames are 3 to 16 letters, numbers or underscores.'});
    if(pw.length<8||pw.length>100)return json(res,400,{error:'Passwords need at least 8 characters.'});
    if(await db.get('byName',[name.toLowerCase()]))return json(res,409,{error:'That username is taken.'});
    const salt=crypto.randomBytes(16).toString('hex'),hash=await scrypt(pw,salt);
    try{await db.run('insert',[name,name.toLowerCase(),salt,hash,Date.now()])}catch(e){if(/unique/i.test(e.message))return json(res,409,{error:'That username is taken.'});throw e}
    const u=await db.get('byName',[name.toLowerCase()]);return json(res,200,{token:mkToken(u.id),user:pub(u)});
   }
   const u=await db.get('byName',[name.toLowerCase()]);
   const hash=await scrypt(pw,u?u.salt:'0'.repeat(32));
   if(!u||hash.length!==u.hash.length||!crypto.timingSafeEqual(Buffer.from(hash),Buffer.from(u.hash)))return json(res,401,{error:'Wrong username or password.'});
   return json(res,200,{token:mkToken(u.id),user:pub(u)});
  }
  if(req.method==='GET'&&url.pathname==='/api/me'){const u=await bearer(req);return u?json(res,200,{user:pub(u)}):json(res,401,{error:'Please log in again.'})}
  if(req.method==='GET'&&url.pathname==='/api/leaderboard')return json(res,200,{players:(await db.all('board')).map(r=>({...r,tier:tierOf(r.rating)}))});
  json(res,404,{error:'Not found'});
 }catch(e){console.error(e.message);json(res,e.message&&/database/i.test(e.message)?503:400,{error:e.message&&/database/i.test(e.message)?'The database is waking up. Try again in a moment.':'Bad request.'})}
}
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://x');
 if(url.pathname==='/health'){res.writeHead(200,{'content-type':'text/plain'});return res.end('ok')}
 if(url.pathname.startsWith('/api/')){if(req.method==='OPTIONS'){res.writeHead(204,CORS);return res.end()}return api(req,res,url)}
 if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);return res.end()}
 let rel=decodeURIComponent(url.pathname);if(rel.endsWith('/'))rel+='index.html';
 const file=path.normalize(path.join(ROOT,rel));
 if(!file.startsWith(ROOT+path.sep)){res.writeHead(403);return res.end()}
 fs.readFile(file,(e,data)=>{
  if(e){res.writeHead(404,{'content-type':'text/plain'});return res.end('Not found')}
  const ext=path.extname(file);
  res.writeHead(200,{'content-type':MIME[ext]||'application/octet-stream','cache-control':ext==='.html'?'no-cache':'public, max-age=3600','x-content-type-options':'nosniff'});
  res.end(req.method==='HEAD'?undefined:data);
 });
});

/* ---------- websocket (RFC 6455 subset: text frames, ping/pong, close) ---------- */
const GUID='258EAFA5-E914-47DA-95CA-C5AB0DC85B11',MAXMSG=8192;
const clients=new Set(),rooms=new Map(),queue=[];
const byUser=new Map();
function frame(op,payload){
 const len=payload.length;let h;
 if(len<126)h=Buffer.from([0x80|op,len]);else if(len<65536){h=Buffer.alloc(4);h[0]=0x80|op;h[1]=126;h.writeUInt16BE(len,2)}else{h=Buffer.alloc(10);h[0]=0x80|op;h[1]=127;h.writeBigUInt64BE(BigInt(len),2)}
 return Buffer.concat([h,payload]);
}
class Client{
 constructor(sock){this.sock=sock;this.buf=Buffer.alloc(0);this.frag=[];this.user=null;this.room=null;this.alive=true;this.n=0;this.t=Date.now();clients.add(this);
  sock.setNoDelay(true);sock.on('data',d=>this.onData(d));sock.on('close',()=>this.close());sock.on('error',()=>this.close());}
 send(o){if(this.sock.writable)this.sock.write(frame(1,Buffer.from(JSON.stringify(o))))}
 onData(d){
  this.buf=Buffer.concat([this.buf,d]);
  for(;;){
   const b=this.buf;if(b.length<2)return;
   const fin=!!(b[0]&0x80),op=b[0]&15,masked=!!(b[1]&0x80);let len=b[1]&127,off=2;
   if(!masked)return this.kill();
   if(len===126){if(b.length<4)return;len=b.readUInt16BE(2);off=4}else if(len===127){if(b.length<10)return;const big=b.readBigUInt64BE(2);if(big>BigInt(MAXMSG))return this.kill();len=Number(big);off=10}
   if(len>MAXMSG)return this.kill();
   if(b.length<off+4+len)return;
   const mask=b.subarray(off,off+4),p=Buffer.from(b.subarray(off+4,off+4+len));for(let i=0;i<len;i++)p[i]^=mask[i&3];
   this.buf=b.subarray(off+4+len);
   if(op===8){this.sock.write(frame(8,Buffer.alloc(0)));return this.kill()}
   if(op===9){this.sock.write(frame(10,p));continue}
   if(op===10){this.alive=true;continue}
   if(op===1||op===0){this.frag.push(p);if(this.frag.reduce((a,x)=>a+x.length,0)>MAXMSG)return this.kill();
    if(fin){const s=Buffer.concat(this.frag).toString();this.frag=[];this.onText(s)}}
  }
 }
 onText(s){
  const now=Date.now();if(now-this.t>1000){this.t=now;this.n=0}if(++this.n>400)return this.kill();
  let m;try{m=JSON.parse(s)}catch(e){return}
  if(m&&typeof m==='object')handle(this,m).catch(e=>console.error(e.message));
 }
 kill(){try{this.sock.destroy()}catch(e){}this.close()}
 close(){if(!clients.delete(this))return;leaveAll(this);if(this.user&&byUser.get(this.user.id)===this)byUser.delete(this.user.id)}
}
server.on('upgrade',(req,sock)=>{
 const key=req.headers['sec-websocket-key'],origin=req.headers.origin;
 let okOrigin=true;
 if(origin){try{const o=new URL(origin);okOrigin=o.host===req.headers.host||ALLOWED.includes(origin)||/(^|\.)itch\.(zone|io)$/.test(o.hostname)}catch(e){okOrigin=false}}
 if(!key||String(req.headers.upgrade).toLowerCase()!=='websocket'||!okOrigin||clients.size>2000){sock.write('HTTP/1.1 403 Forbidden\r\n\r\n');sock.destroy();return}
 const accept=crypto.createHash('sha1').update(key+GUID).digest('base64');
 sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
 new Client(sock);
});
setInterval(()=>{for(const c of clients){if(!c.alive)return c.kill();c.alive=false;if(c.sock.writable)c.sock.write(frame(9,Buffer.alloc(0)))}},25000).unref();

/* ---------- rooms, matchmaking, results ---------- */
const CODE_CHARS='ABCDEFGHJKMNPQRSTUVWXYZ';
function newCode(){for(;;){let c='';for(let i=0;i<4;i++)c+=CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];if(!rooms.has(c))return c}}
const info=c=>pub(c.user);
function mkRoom(host,ranked){const r={code:newCode(),host,guest:null,ranked,inMatch:false,res:{}};rooms.set(r.code,r);host.room=r;host.send({t:'joined',role:'host',code:r.code,ranked});return r}
function seat(room,guest){room.guest=guest;guest.room=room;guest.send({t:'joined',role:'guest',code:room.code,ranked:room.ranked});
 room.host.send({t:'peer',user:info(guest),ranked:room.ranked});guest.send({t:'peer',user:info(room.host),ranked:room.ranked})}
function finish(room,winIdx){ // winIdx 0 host, 1 guest, -1 none
 if(!room.inMatch)return;room.inMatch=false;room.res={};
 if(!room.ranked||winIdx<0||!room.host||!room.guest){return}
 const w=winIdx===0?room.host:room.guest,l=winIdx===0?room.guest:room.host;
 applyElo(w.user.id,l.user.id).then(r=>{if(!r)return;Object.assign(w.user,r.w);Object.assign(l.user,r.l);w.send({t:'rated',won:true,...r.w});l.send({t:'rated',won:false,...r.l})}).catch(e=>console.error('rating failed',e.message));
}
function forfeit(room,leaver){ // a player left mid ranked match: trust the remaining player's report if they made one, else the leaver loses
 if(!room.inMatch)return;
 const idx=leaver===room.host?0:1,other=1-idx,rep=room.res[other];
 finish(room,rep!==undefined&&rep>=0?rep:other);
}
function leaveAll(c){
 const i=queue.findIndex(e=>e.c===c);if(i>=0)queue.splice(i,1);
 const r=c.room;if(!r)return;c.room=null;
 if(r.host===c){ // host leaves: room closes
  if(r.guest){forfeitRoom(r,c);r.guest.room=null;r.guest.send({t:'peerleft',closed:true})}
  rooms.delete(r.code);
 }else if(r.guest===c){forfeitRoom(r,c);r.guest=null;r.inMatch=false;r.res={};if(r.host)r.host.send({t:'peerleft'})}
}
function forfeitRoom(r,c){if(r.inMatch&&r.guest&&r.host)forfeit(r,c)}
function tryPair(){
 const now=Date.now();
 for(let i=0;i<queue.length;i++)for(let j=i+1;j<queue.length;j++){
  const a=queue[i],b=queue[j],win=150+Math.max(now-a.since,now-b.since)/1000*30;
  if(Math.abs(a.r-b.r)<=win){queue.splice(j,1);queue.splice(i,1);const room=mkRoom(a.c,true);seat(room,b.c);return tryPair()}
 }
}
setInterval(tryPair,1000).unref();
async function handle(c,m){
 if(m.t==='hb')return;
 if(m.t==='auth'){
  let u;try{u=await readToken(m.token)}catch(e){c.send({t:'err',m:'The database is waking up. Try again in a moment.'});return}if(!u){c.send({t:'err',m:'Please log in again.',auth:true});return}
  const old=byUser.get(u.id);if(old&&old!==c){old.send({t:'err',m:'You signed in somewhere else.',auth:true});old.kill()}
  c.user=sess(u);byUser.set(u.id,c);c.send({t:'authed',user:pub(u)});return;
 }
 if(!c.user){c.send({t:'err',m:'Please log in first.',auth:true});return}
 switch(m.t){
  case 'create':leaveAll(c);mkRoom(c,false);break;
  case 'join':{leaveAll(c);const r=rooms.get(String(m.code||'').toUpperCase());
   if(!r)c.send({t:'err',m:'Room not found.'});else if(r.guest||r.host===c)c.send({t:'err',m:'That room is full.'});else seat(r,c);break}
  case 'quick':{leaveAll(c);queue.push({c,r:c.user.rating,since:Date.now()});c.send({t:'queued'});tryPair();break}
  case 'leave':leaveAll(c);break;
  case 'result':{const r=c.room;if(!r||!r.inMatch||!r.ranked||!r.guest)break;const w=m.w===0||m.w===1?m.w:-1,idx=r.host===c?0:1;
   r.res[idx]=w;if(r.res[0]!==undefined&&r.res[1]!==undefined){if(r.res[0]===r.res[1])finish(r,r.res[0]);else{r.inMatch=false;r.res={};r.host.send({t:'rated',void:true});r.guest.send({t:'rated',void:true})}}break}
  case 'm':{const r=c.room;if(!r)break;const to=r.host===c?r.guest:r.host,d=m.d;if(!d||typeof d!=='object')break;
   if(d.k==='start'&&c===r.host&&r.guest){r.inMatch=true;r.res={}}
   if(d.k==='leavematch'&&r.inMatch)forfeit(r,c);
   if(to)to.send({t:'m',d});break}
 }
}
(async()=>{
 if(db.init)await db.init();
 if(!SECRET){SECRET=(await db.get('getMeta',['secret']))?.v;if(!SECRET){SECRET=crypto.randomBytes(32).toString('hex');await db.run('setMeta',['secret',SECRET])}}
 server.listen(PORT,()=>console.log(`Ringout Rumble server on :${PORT} (${db.kind})`));
})().catch(e=>{console.error('Startup failed:',e.message);process.exit(1)});
