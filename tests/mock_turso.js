// Minimal stand-in for Turso's HTTP API (/v2/pipeline), backed by a local SQLite file. For tests only.
const http=require('http'),{DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(process.env.MOCK_DB||':memory:');let calls=0;
const val=a=>a.type==='null'?null:a.type==='integer'?Number(a.value):a.value;
const enc=v=>v===null?{type:'null'}:typeof v==='number'?{type:'integer',value:String(v)}:{type:'text',value:String(v)};
http.createServer((q,r)=>{
 let b='';q.on('data',c=>b+=c);q.on('end',()=>{
  if(q.headers.authorization!=='Bearer secret-token'){r.writeHead(401);return r.end('{}')}
  const req=JSON.parse(b),results=[];calls++;
  for(const x of req.requests){
   if(x.type==='close'){results.push({type:'ok',response:{type:'close'}});continue}
   try{
    const st=db.prepare(x.stmt.sql),args=(x.stmt.args||[]).map(val),isSel=/^\s*(SELECT)/i.test(x.stmt.sql);
    if(isSel){const rows=st.all(...args),cols=rows[0]?Object.keys(rows[0]):(st.columns?.()||[]).map(c=>c.name);
     results.push({type:'ok',response:{type:'execute',result:{cols:cols.map(name=>({name,decltype:null})),rows:rows.map(o=>cols.map(c=>enc(o[c]))),affected_row_count:0,last_insert_rowid:null}}})}
    else{const i=st.run(...args);results.push({type:'ok',response:{type:'execute',result:{cols:[],rows:[],affected_row_count:Number(i.changes),last_insert_rowid:String(i.lastInsertRowid)}}})}
   }catch(e){results.push({type:'error',error:{message:e.message,code:'SQLITE_ERROR'}})}
  }
  r.writeHead(200,{'content-type':'application/json'});r.end(JSON.stringify({baton:null,base_url:null,results}));
 });
}).listen(9099,()=>console.log('mock turso on 9099'));
