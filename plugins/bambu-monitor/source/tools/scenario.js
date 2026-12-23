// One scenario: runs the built plugin against a fake Stream Dock, Bambu cloud and MQTT broker.
// Started by test.js; run one alone with: node tools/scenario.js wake
const sc=process.argv[2],P=require('path').join(__dirname,'..'),dirIn=P+'/dist/com.clarkyau.bambumonitor.sdPlugin/plugin',req=require;
const http=require('http'),net=require('net'),fs=require('fs'),os=require('os'),path=require('path'),{spawn}=require('child_process');
const {WebSocketServer}=req('ws'),Aedes=req('aedes');const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const listen=(s,p=0)=>new Promise(r=>s.listen(p,'127.0.0.1',()=>r(s.address().port)));
(async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'bm-'));fs.cpSync(dirIn,root+'/plugin',{recursive:true});fs.mkdirSync(root+'/prof');
let good='OK',refreshes=0,refreshMode={refresh503:503,expired:400}[sc]||200,slow=0,cmds=[],img=0,saves=[];
let store={region:'global',refreshToken:'R',token:['refresh503','expired','stale','brokerdeny'].includes(sc)?'OLD':'OK'};if(['stale','brokerdeny'].includes(sc))store.token='HTTPONLY';
const api=http.createServer((q,s)=>{q.resume();q.on('end',async()=>{const j=(c,o)=>{s.writeHead(c,{'content-type':'application/json'});s.end(JSON.stringify(o))};
 if(slow)await sleep(slow);
 if(sc.startsWith('cf')&&(sc==='cfall'||/bambu_network|Orca/i.test(JSON.stringify(q.headers)))){s.writeHead(403,{'content-type':'text/html'});return s.end('Attention Required! | Cloudflare')}
 if(q.url.endsWith('refreshtoken')){refreshes++;return refreshMode===200?j(200,{accessToken:'OK',refreshToken:'R'+refreshes}):j(refreshMode,{})}
 const ok=['Bearer OK','Bearer HTTPONLY'].includes(q.headers.authorization);if(q.url.endsWith('preference'))return ok?j(200,{uid:1}):j(401,{});
 return ok?j(200,{devices:[{dev_id:'A',name:'Alpha',online:true},{dev_id:'B',name:'Beta',online:true}]}):j(401,{})})});
if(sc==='logout')slow=700;
const ap=await listen(api);if(sc==='offline')await new Promise(r=>api.close(r));
let denyCode=sc==='busybroker'?3:0;
const broker=await Aedes.createBroker({authenticate:(c,u,p,cb)=>{const deny=n=>cb(Object.assign(new Error('no'),{returnCode:n}),false);if(denyCode)return deny(denyCode);if(sc==='brokerdeny'||String(p)!==good)return deny(5);cb(null,true)}});
const rep=(id,print)=>broker.publish({topic:`device/${id}/report`,payload:Buffer.from(JSON.stringify({print})),qos:0,retain:false},()=>{});
let full={gcode_state:'RUNNING',mc_percent:5,mc_remaining_time:60};
broker.on('publish',(pk,c)=>{if(!c)return;const m=JSON.parse(pk.payload),id=pk.topic.split('/')[1];if(m.pushing)rep(id,full);else{const b=m.print||m.system;cmds.push(id+':'+b.command);rep(id,{command:b.command,sequence_id:b.sequence_id,result:'success'})}});
const mp=await listen(net.createServer(broker.handle));const wss=new WebSocketServer({port:0});await new Promise(r=>wss.once('listening',r));let sock;
wss.on('connection',k=>{sock=k;k.on('message',b=>{const m=JSON.parse(b);if(m.event==='getGlobalSettings')k.send(JSON.stringify({event:'didReceiveGlobalSettings',payload:{settings:store}}));if(m.event==='setGlobalSettings'){store=m.payload;saves.push(!!store.token)}if(m.event==='setImage')img++})});
const ch=spawn(process.execPath,[root+'/plugin/index.js','-port',wss.address().port,'-pluginUUID','u','-registerEvent','r'],{env:{...process.env,BAMBU_DOCK_TEST_PROFILES:root+'/prof',BAMBU_DOCK_TEST_API:`http://127.0.0.1:${ap}`,BAMBU_DOCK_TEST_MQTT:`mqtt://127.0.0.1:${mp}`,BAMBU_DOCK_DEBUG:'1',...(sc==='errorcleared'?{BAMBU_DOCK_TEST_WATCHDOG:'0.05'}:{})},stdio:['ignore','ignore','pipe']});
let log='';ch.stderr.on('data',d=>log+=d);while(!sock)await sleep(50);const tx=m=>sock.send(JSON.stringify(m));const A='com.clarkyau.bambumonitor.';
const add=(c,k,s,col=0)=>tx({event:'willAppear',action:A+k,context:c,device:'d',payload:{settings:s,coordinates:{column:col,row:0}}});const up=(c,k)=>tx({event:'keyUp',context:c,action:A+k});
const conn=()=>/\[cloud\] connected/.test(log);let out;
const stop=async s=>{add('s','controls',{show:'stop',...s});await sleep(2000);const l=log.match(/Layout: .*/g)?.pop();up('s','controls');await sleep(500);up('s','controls');await sleep(700);return {cmds,l}};
if(sc==='gone')out=await stop({printer:'GONE'});
if(sc==='chosen')out=await stop({printer:'B'});
if(sc==='offline'){await sleep(2500);await listen(api,ap);await sleep(13000);out={connected:conn()}}
if(sc==='refresh503'){await sleep(2500);const kept=!!store.token;refreshMode=200;await sleep(9000);out={kept,connected:conn()}}
if(sc==='expired'){await sleep(2500);out={signedOut:!store.token}}
if(sc==='stale'){await sleep(5000);out={connected:conn(),refreshes}}
if(sc==='brokerdeny'){await sleep(25000);out={refreshes,error:/\[cloud\] error/.test(log)}}
if(sc==='busybroker'){await sleep(2500);denyCode=0;await sleep(12000);out={connected:conn()}}
if(sc.startsWith('cf')){await sleep(4000);out={connected:conn(),kept:!!store.token,retry:log.match(/Trying again.*/g)}}
if(sc==='wake'){await sleep(1500);for(let i=0;i<4;i++)tx({event:'systemDidWakeUp'});await sleep(2500);out={connected:conn(),clients:broker.connectedClients}}
if(sc==='logout'){await sleep(300);add('x','setup',{});tx({event:'sendToPlugin',action:A+'setup',context:'x',payload:{type:'logout'}});await sleep(3000);out={token:!!store.token,clients:broker.connectedClients,lastStatus:log.match(/\[cloud\] .*/g).pop()}}
if(sc==='errorcleared'){const blinks=async()=>{const a=img;await sleep(2300);return img-a>=2};full={gcode_state:'FAILED',print_error:50348044};add('p','print',{flashOnAlert:true,printer:'A',show:'status'});await sleep(2000);out={failed:await blinks()};full={gcode_state:'FAILED',print_error:0,hms:[]};await sleep(5000);out.afterClearing=await blinks()}
if(sc==='alerts'){const t=JSON.parse(require('zlib').gunzipSync(fs.readFileSync(P+'/assets/hms_en.json.gz'))).hms;const ks=Object.keys(t).filter(k=>parseInt(k.slice(8,12),16)===2);const h=k=>({attr:parseInt(k.slice(0,8),16),code:parseInt(k.slice(8),16)});
 add('p','print',{flashOnAlert:true,printer:'A',show:'status'});await sleep(1500);const blinks=async()=>{await sleep(900);const a=img;await sleep(2300);return img-a>=2};const send=async x=>{Object.assign(full,x);rep('A',x);return blinks()};
 out={};out.newAlert=await send({hms:[h(ks[0])]});up('p','print');out.silenced=await blinks();out.afterFinish=await send({gcode_state:'FINISH'});out.running=await send({gcode_state:'RUNNING'});out.pausedToo=await send({gcode_state:'PAUSE'});up('p','print');out.pauseSilenced=await blinks();out.resumed=await send({gcode_state:'RUNNING'});out.pausedAgain=await send({gcode_state:'PAUSE'});out.secondCode=await (up('p','print'),send({hms:[h(ks[0]),h(ks[1])]}))}
out.errors=(log.match(/ ERROR .*/g)||[]).length;console.log(JSON.stringify(out));ch.kill();await sleep(200);fs.rmSync(root,{recursive:true,force:true});process.exit(0)})();
