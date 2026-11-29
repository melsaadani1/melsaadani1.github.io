import {LatestRenderQueue} from './render-queue.mjs';
const $=id=>document.getElementById(id), SVG='http://www.w3.org/2000/svg';
const ui=Object.fromEntries(['date','spot','previous','next','time','clock','play','sunrise','sunset','sun-path','map','map-container','map-status','map-tooltip','map-plane','render-info','height','resolution','background','trees','zoom-level','spot-title','spot-scenario','instant-shade','instant-detail','instant-known','instant-unknown','day-chart','year-chart'].map(id=>[id,$(id)]));
let config,daily,solar,profile,volumes,photo,worker,workerReady=false,refineTimer;
const renderQueue=new LatestRenderQueue({send:job=>worker.postMessage(job),onFrame:displayFrame,onError:m=>{status('Shadow calculation failed: '+m.message,true);stopPlay();}});
const scenario=0;
let dateIndex=171,spotIndex=0,minute=900,height=1.5,stride=2,playing=false,playTimer;
let requestId=0,dayLoadId=0,frame=null,zoom=1,panX=0,panY=0,baseScale=1,mapWidth=0,mapHeight=0;
let rasterCanvas=document.createElement('canvas'),loadingDay=false;
const context=ui.map.getContext('2d'),dayCache=new Map(),pointers=new Map();
let pointerStart=null,lastPointer=null,lastPinch=null,moved=false;
const fmtDate=date=>new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
const monthName=date=>new Intl.DateTimeFormat('en-US',{month:'long',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
function formatTime(value,withZone=true){const n=Math.round(value),h=Math.floor(n/60),m=n%60;return `${h%12||12}:${String(m).padStart(2,'0')} ${h>=12?'PM':'AM'}${withZone&&config?' '+config.calendar[dateIndex].zone:''}`;}
function range(lo,hi,digits=1){const a=lo.toFixed(digits),b=hi.toFixed(digits);return a===b?a:`${a}–${b}`;}
const percent=(lo,hi)=>range(100*lo,100*hi,0)+'%';
function status(text,error=false){ui['map-status'].textContent=text;ui['map-status'].style.color=error?'#a42b1f':'';}
async function get(path,type='json'){const response=await fetch(path);if(!response.ok)throw new Error(`Could not load ${path} (${response.status})`);return type==='json'?response.json():response.arrayBuffer();}
function restore(){if(new URLSearchParams(location.search).has('qa'))return;try{const stored=JSON.parse(localStorage.getItem('parking-shade-2027-v2')||'null');if(stored)applyState(stored);else applyState(window.openai?.widgetState?.modelContent||window.openai?.widgetState);}catch{}}
function applyState(s){if(!s)return;const d=config.calendar.findIndex(x=>x.date===s.date),b=config.spots.findIndex(x=>x.id===s.bay);if(d>=0)dateIndex=d;if(b>=0)spotIndex=b;if(Number.isFinite(s.minute))minute=s.minute;if(s.height===.05||s.height===1.5)height=s.height;if(s.stride===1||s.stride===2)stride=s.stride;ui.background.value=s.appearanceVersion===3&&s.background==='plan'?'plan':'photo';$('opacity').value=String(s.appearanceVersion===3&&Number.isFinite(s.opacity)?Math.max(10,Math.min(70,s.opacity)):34);$('opacity-value').textContent=$('opacity').value+'%';ui.trees.checked=!!s.trees;}
function save(){if(!config||new URLSearchParams(location.search).has('qa'))return;const state={date:config.calendar[dateIndex].date,bay:config.spots[spotIndex].id,minute,scenario,height,stride,background:ui.background.value,trees:ui.trees.checked,appearanceVersion:3,opacity:+$('opacity').value};try{localStorage.setItem('parking-shade-2027-v2',JSON.stringify(state));}catch{}window.openai?.setWidgetState?.({modelContent:{...state,receiver_height_m:1.5},privateContent:null})?.catch(()=>{});}
function sunAt(m=minute){const d=config.calendar[dateIndex],x=Math.max(0,Math.min(solar.length/2-1,m-d.solar_start_minute)),a=Math.floor(x),b=Math.min(a+1,solar.length/2-1),f=x-a;let az0=solar[2*a],az1=solar[2*b];if(az1-az0>180)az1-=360;if(az0-az1>180)az1+=360;return {azimuth:(az0+(az1-az0)*f+360)%360,elevation:solar[2*a+1]+(solar[2*b+1]-solar[2*a+1])*f};}
function syncControls(){const d=config.calendar[dateIndex];ui.date.value=d.date;ui.date.setCustomValidity('');ui.spot.value=String(spotIndex);ui.height.value=String(height);ui.resolution.value=String(stride);ui.time.min=String(Math.round(d.sunrise));ui.time.max=String(Math.round(d.sunset));minute=Math.max(+ui.time.min,Math.min(+ui.time.max,minute));ui.time.value=String(minute);ui.previous.disabled=dateIndex===0;ui.next.disabled=dateIndex===364;ui.sunrise.textContent='Sunrise '+formatTime(d.sunrise,false);ui.sunset.textContent='Sunset '+formatTime(d.sunset,false);ui['map-plane'].textContent=height===1.5?'Car-roof plane · 1.5 m':'Ground plane · 0.05 m';updateClock();}
function updateClock(){ui.clock.textContent=formatTime(minute);ui.time.setAttribute('aria-valuetext',formatTime(minute));if(solar){const s=sunAt();ui['sun-path'].textContent=`Sun ${s.elevation.toFixed(1)}° high · ${s.azimuth.toFixed(0)}° azimuth`;}}
async function loadDay(){stopPlay();clearTimeout(refineTimer);loadingDay=true;const load=++dayLoadId;requestId++;renderQueue.invalidate();frame=null;solar=null;profile=null;drawMap();syncControls();updateStats();drawCharts();status('Loading this day…');ui['instant-shade'].textContent='…';ui.play.disabled=true;
  const date=config.calendar[dateIndex].date;
  try{let pair=dayCache.get(date);if(!pair){const [s,p]=await Promise.all([get(`data/days/${date}-sun.bin`,'buffer'),get(`data/days/${date}-profile.bin`,'buffer')]);pair={solar:new Float32Array(s),profile:new Uint16Array(p)};dayCache.set(date,pair);if(dayCache.size>20)dayCache.delete(dayCache.keys().next().value);}
    if(load!==dayLoadId)return;solar=pair.solar;profile=pair.profile;loadingDay=false;syncControls();ui.play.disabled=!workerReady;drawCharts();requestShadow();save();
  }catch(error){if(load===dayLoadId){loadingDay=false;status(error.message,true);ui['instant-detail'].textContent='This day could not load. Choose another day or reload.';}}
}
function renderContext(){return `${dayLoadId}:${config.calendar[dateIndex].date}:${scenario}:${height}:${stride}`;}
function requestShadow(preview=false){
  if(!preview)clearTimeout(refineTimer);
  if(!solar||loadingDay||!config)return;
  const sun=sunAt(),contextKey=renderContext();
  // Coarser map samples during scrubbing; all spot statistics still use the
  // original receiver samples. Restore the chosen map detail when released.
  if(!frame||frame.contextKey!==contextKey){frame=null;drawMap();status('Updating shadows…');ui['instant-shade'].textContent='…';ui['instant-detail'].textContent='Calculating shade at the selected time…';}
  renderQueue.submit({type:'render',requestId:++requestId,contextKey,azimuth:sun.azimuth,elevation:sun.elevation,scenario,receiverHeight:height,stride:preview?Math.max(4,stride):stride,preview,date:config.calendar[dateIndex].date,minute});
}
function stopPlay(){playing=false;clearTimeout(playTimer);ui.play.textContent='Play daylight';ui.play.setAttribute('aria-pressed','false');}
function advancePlay(){if(!playing)return;const end=+ui.time.max;if(minute>=end){stopPlay();return;}minute=Math.min(end,minute+10);ui.time.value=String(minute);updateClock();moveDayCursor();requestShadow();}
function receive(event){const m=event.data;if(m.type==='ready'){workerReady=true;ui.play.disabled=loadingDay;renderQueue.setReady();return;}renderQueue.receive(m);}
function displayFrame(m){
  if(loadingDay||m.contextKey!==renderContext())return;
  frame=m;buildRaster();drawMap();updateInstant();
  status(m.elevation<=0?'Horizon light · direct-ray model inactive':`${formatTime(m.minute)} · ${m.preview?'Live preview':m.stride*.5+' m shadow detail'}`);
  ui['render-info'].textContent=ui.trees.checked?'Tree outlines shown.':'Trees hidden; their shadows remain.';
  if(playing&&m.requestId===requestId)playTimer=setTimeout(advancePlay,160);
}
function buildRaster(){if(!frame)return;rasterCanvas.width=frame.width;rasterCanvas.height=frame.height;const ctx=rasterCanvas.getContext('2d'),image=ctx.createImageData(frame.width,frame.height);const colors=[[0,0,0,0],[24,29,34,Math.round(255*(+$('opacity').value)/100)],[100,111,119,38],[0,0,0,0]];
  for(let i=0;i<frame.raster.length;i++){const value=frame.raster[i],color=colors[value];image.data[i*4]=color[0];image.data[i*4+1]=color[1];image.data[i*4+2]=color[2];image.data[i*4+3]=color[3];if(value===2&&((Math.floor(i/frame.width)+i%frame.width)%6<2))image.data[i*4+3]=85;}
  ctx.putImageData(image,0,0);
}
function dailyRecord(d,b=spotIndex){const offset=((scenario*365+d)*config.spots.length+b)*4;return Array.from(daily.subarray(offset,offset+4));}
function aggregate(indices){let lo=0,hi=0,coverage=0,daylight=0;for(const d of indices){const v=dailyRecord(d);lo+=v[0];hi+=v[1];coverage+=v[2];daylight+=v[3];}return {lo,hi,coverage:coverage/indices.length,daylight,days:indices.length};}
function updateStats(){if(!daily)return;const date=config.calendar[dateIndex].date,id=config.spots[spotIndex].id;
  ui['spot-title'].textContent=id;ui['spot-scenario'].textContent='Car-roof height · 1.5 m';
  const monthIndices=config.calendar.flatMap((d,i)=>d.date.slice(0,7)===date.slice(0,7)?[i]:[]),day=aggregate([dateIndex]),month=aggregate(monthIndices),year=aggregate(config.calendar.map((_,i)=>i));
  $('daily-period').textContent=fmtDate(date);$('monthly-period').textContent=monthName(date)+` · ${month.days} days`;
  $('daily-hours').textContent=range(day.lo,day.hi)+' h';$('daily-detail').textContent=percent(day.lo/day.daylight,day.hi/day.daylight)+' of modeled daylight';$('daily-coverage').textContent=`${(day.coverage*100).toFixed(1)}% resolved · ${day.daylight.toFixed(2)} sampled daylight h`;
  $('monthly-hours').textContent=range(month.lo/month.days,month.hi/month.days)+' h / day';$('monthly-detail').textContent=`${range(month.lo,month.hi)} h total · ${percent(month.lo/month.daylight,month.hi/month.daylight)} of daylight`;$('monthly-coverage').textContent=`${(month.coverage*100).toFixed(1)}% mean resolved area`;
  $('annual-hours').textContent=range(year.lo,year.hi,0)+' h / year';$('annual-detail').textContent=`${range(year.lo/365,year.hi/365)} h / day · ${percent(year.lo/year.daylight,year.hi/year.daylight)} of daylight`;$('annual-coverage').textContent=`${(year.coverage*100).toFixed(1)}% mean resolved area`;
  updateInstant();
}
function updateInstant(){if(!frame||frame.contextKey!==renderContext())return;const lo=frame.stats[2*spotIndex],known=frame.stats[2*spotIndex+1];
  if(!Number.isFinite(lo)){ui['instant-shade'].textContent='Horizon';ui['instant-detail'].textContent='Sun centre below horizon; no direct-beam result at this instant.';ui['instant-known'].style.width='0%';ui['instant-unknown'].style.width='100%';return;}
  const hi=Math.min(1,lo+1-known);ui['instant-shade'].textContent=percent(lo,hi);ui['instant-known'].style.width=(lo*100)+'%';ui['instant-unknown'].style.width=((1-known)*100)+'%';ui['instant-detail'].textContent=`${(100*known).toFixed(0)}% of sampled area resolved · ${formatTime(frame.minute)}. ${height===1.5?'':'Map shows ground shadows; this result is at car-roof height.'}`;
}
function currentTransform(){const b=config.map.bounds,cx=(b[0]+b[2])/2,cy=(b[1]+b[3])/2;return {scale:baseScale*zoom,tx:mapWidth/2+panX,ty:mapHeight/2+panY,cx,cy};}
function screenPoint(x,y){const t=currentTransform();return [t.tx+(x-t.cx)*t.scale,t.ty-(y-t.cy)*t.scale];}
function worldPoint(x,y){const t=currentTransform();return [t.cx+(x-t.tx)/t.scale,t.cy-(y-t.ty)/t.scale];}
function pathPolygon(ctx,polygon){ctx.beginPath();polygon.forEach(([x,y],i)=>i?ctx.lineTo(x,-y):ctx.moveTo(x,-y));ctx.closePath();}
function drawMap(){if(!config||!mapWidth)return;const c=context,dpr=Math.min(window.devicePixelRatio||1,2),t=currentTransform(),b=config.map.bounds;
  c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,mapWidth,mapHeight);c.fillStyle='#e9eff0';c.fillRect(0,0,mapWidth,mapHeight);
  c.save();c.translate(t.tx-t.cx*t.scale,t.ty+t.cy*t.scale);c.scale(t.scale,t.scale);c.fillStyle='#e9ece9';c.fillRect(b[0],-b[3],b[2]-b[0],b[3]-b[1]);
  const hasPhoto=ui.background.value==='photo'&&photo?.complete;if(hasPhoto){const p=config.photo_bounds;c.drawImage(photo,p[0],-p[3],p[2]-p[0],p[3]-p[1]);}
  if(frame){c.imageSmoothingEnabled=true;c.globalAlpha=1;c.drawImage(rasterCanvas,b[0],-b[3],b[2]-b[0],b[3]-b[1]);c.globalAlpha=1;}
  if(ui.trees.checked){c.strokeStyle='#387052';c.fillStyle='#e6f2dc45';c.lineWidth=1.2/t.scale;c.setLineDash([3/t.scale,2/t.scale]);for(const v of volumes){if(v.kind==='video_supported_trunk')continue;pathPolygon(c,v.footprint);c.fill();c.stroke();}c.setLineDash([]);}
  c.strokeStyle='#233b4699';c.lineWidth=1/t.scale;for(const spot of config.spots){pathPolygon(c,spot.polygon);c.stroke();}
  c.strokeStyle='#db4b2b';c.lineWidth=3/t.scale;pathPolygon(c,config.spots[spotIndex].polygon);c.stroke();c.restore();
  c.font='12px system-ui';c.textAlign='center';c.textBaseline='middle';
  for(let i=0;i<config.spots.length;i++){if(zoom<2.6&&i!==spotIndex)continue;const s=config.spots[i],p=screenPoint(...s.center);if(p[0]<0||p[0]>mapWidth||p[1]<0||p[1]>mapHeight)continue;const text=s.id,w=c.measureText(text).width+8;c.fillStyle=i===spotIndex?'#db4b2b':'#ffffffd9';c.fillRect(p[0]-w/2,p[1]-8,w,16);c.fillStyle=i===spotIndex?'#fff':'#172d36';c.fillText(text,p[0],p[1]+.5);}
  // Grid north and the grid-corrected sun direction share this plan's axes.
  const nx=mapWidth-66,ny=79;
  c.save();c.fillStyle='#fffffff5';c.shadowColor='#17374620';c.shadowBlur=10;c.shadowOffsetY=2;
  c.beginPath();c.arc(nx,ny,52,0,Math.PI*2);c.fill();c.shadowColor='transparent';
  c.strokeStyle='#d9e3de';c.lineWidth=1;c.stroke();
  c.beginPath();c.arc(nx,ny,34,0,Math.PI*2);c.strokeStyle='#d2ddd7';c.stroke();
  for(let i=0;i<8;i++){const a=i*Math.PI/4;c.beginPath();c.moveTo(nx+Math.sin(a)*30,ny-Math.cos(a)*30);c.lineTo(nx+Math.sin(a)*34,ny-Math.cos(a)*34);c.stroke();}
  c.strokeStyle='#245d58';c.lineWidth=2.5;c.lineCap='round';c.lineJoin='round';
  c.beginPath();c.moveTo(nx,ny+19);c.lineTo(nx,ny-20);c.moveTo(nx-7,ny-11);c.lineTo(nx,ny-20);c.lineTo(nx+7,ny-11);c.stroke();
  c.font='700 16px system-ui';c.strokeStyle='#ffffff';c.lineWidth=4;c.strokeText('N',nx,ny-64);c.fillStyle='#245d58';c.fillText('N',nx,ny-64);
  if(frame&&frame.elevation>0){
    const az=(frame.azimuth-config.grid_convergence_deg)*Math.PI/180,sx=nx+Math.sin(az)*34,sy=ny-Math.cos(az)*34;
    c.fillStyle='#f5b52b26';c.beginPath();c.arc(sx,sy,16,0,Math.PI*2);c.fill();
    c.strokeStyle='#b97812';c.lineWidth=2;c.lineCap='round';
    for(let i=0;i<8;i++){const a=i*Math.PI/4;c.beginPath();c.moveTo(sx+Math.cos(a)*10,sy+Math.sin(a)*10);c.lineTo(sx+Math.cos(a)*14,sy+Math.sin(a)*14);c.stroke();}
    c.fillStyle='#f5b52b';c.strokeStyle='#a8660b';c.lineWidth=1.5;c.beginPath();c.arc(sx,sy,7,0,Math.PI*2);c.fill();c.stroke();
  }
  c.restore();
  const desired=70/t.scale,length=[1,2,5,10,20,50,100].reduce((a,v)=>Math.abs(v-desired)<Math.abs(a-desired)?v:a,1),px=length*t.scale;
  c.fillStyle='#ffffffeb';c.fillRect(12,mapHeight-43,px+20,32);c.strokeStyle='#203d48';c.lineWidth=2;c.beginPath();c.moveTo(22,mapHeight-20);c.lineTo(22+px,mapHeight-20);c.stroke();c.fillStyle='#203d48';c.textAlign='left';c.fillText(`${length} m`,22,mapHeight-32);
  ui['zoom-level'].textContent=zoom.toFixed(zoom>=10?0:1).replace('.0','')+'×';
}
function resizeMap(){const box=ui['map-container'].getBoundingClientRect();mapWidth=box.width;mapHeight=box.height;const dpr=Math.min(window.devicePixelRatio||1,2);ui.map.width=Math.round(mapWidth*dpr);ui.map.height=Math.round(mapHeight*dpr);if(config){const b=config.map.bounds;baseScale=Math.min((mapWidth-20)/(b[2]-b[0]),(mapHeight-20)/(b[3]-b[1]));}drawMap();}
function zoomAt(factor,x=mapWidth/2,y=mapHeight/2){const newZoom=Math.max(.7,Math.min(12,zoom*factor)),actual=newZoom/zoom;panX=x-mapWidth/2-(x-mapWidth/2-panX)*actual;panY=y-mapHeight/2-(y-mapHeight/2-panY)*actual;zoom=newZoom;drawMap();}
function focusSpot(){if(!config)return;zoom=5;const s=config.spots[spotIndex].center,t=currentTransform();panX=-(s[0]-t.cx)*t.scale;panY=(s[1]-t.cy)*t.scale;drawMap();}
function inside(point,polygon){let yes=false;for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){const a=polygon[i],b=polygon[j];if((a[1]>point[1])!==(b[1]>point[1])&&point[0]<(b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0])yes=!yes;}return yes;}
function hitAt(x,y){if(!config)return -1;const world=worldPoint(x,y);return config.spots.findIndex(s=>inside(world,s.polygon));}
function selectSpot(i){spotIndex=i;ui.spot.value=String(i);updateStats();drawMap();drawCharts();save();}
function pointerPosition(e){const r=ui.map.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];}
ui.map.addEventListener('wheel',e=>{if(!config)return;e.preventDefault();zoomAt(Math.exp(-Math.max(-.6,Math.min(.6,e.deltaY*(e.deltaMode===1?.04:.002)))),...pointerPosition(e));},{passive:false});
ui.map.addEventListener('pointerdown',e=>{if(!config)return;const p=pointerPosition(e);pointers.set(e.pointerId,p);ui.map.setPointerCapture(e.pointerId);pointerStart=p;lastPointer=p;moved=false;ui['map-tooltip'].hidden=true;if(pointers.size===2){const v=[...pointers.values()];lastPinch={distance:Math.hypot(v[1][0]-v[0][0],v[1][1]-v[0][1]),center:[(v[1][0]+v[0][0])/2,(v[1][1]+v[0][1])/2]};moved=true;}});
ui.map.addEventListener('pointermove',e=>{const p=pointerPosition(e);if(pointers.has(e.pointerId)){pointers.set(e.pointerId,p);if(pointers.size===2){const v=[...pointers.values()],distance=Math.hypot(v[1][0]-v[0][0],v[1][1]-v[0][1]),center=[(v[1][0]+v[0][0])/2,(v[1][1]+v[0][1])/2];if(lastPinch){panX+=center[0]-lastPinch.center[0];panY+=center[1]-lastPinch.center[1];zoomAt(distance/Math.max(1,lastPinch.distance),...center);}lastPinch={distance,center};moved=true;}else if(lastPointer){panX+=p[0]-lastPointer[0];panY+=p[1]-lastPointer[1];if(Math.hypot(p[0]-pointerStart[0],p[1]-pointerStart[1])>4)moved=true;lastPointer=p;drawMap();}}else{const i=hitAt(...p);ui['map-tooltip'].hidden=i<0;if(i>=0){ui['map-tooltip'].textContent='Spot '+config.spots[i].id;ui['map-tooltip'].style.left=Math.max(4,Math.min(mapWidth-85,p[0]+12))+'px';ui['map-tooltip'].style.top=Math.max(4,p[1]-30)+'px';}}});
ui.map.addEventListener('pointerup',e=>{const p=pointerPosition(e),wasPinching=pointers.size>1;pointers.delete(e.pointerId);if(!moved&&!wasPinching){const i=hitAt(...p);if(i>=0)selectSpot(i);}lastPinch=null;lastPointer=null;pointerStart=null;});
ui.map.addEventListener('pointercancel',()=>{pointers.clear();lastPinch=null;lastPointer=null;pointerStart=null;moved=true;});ui.map.addEventListener('pointerleave',()=>{ui['map-tooltip'].hidden=true;});
$('zoom-in').onclick=()=>zoomAt(1.4);$('zoom-out').onclick=()=>zoomAt(1/1.4);$('fit').onclick=()=>{zoom=1;panX=panY=0;drawMap();};$('focus').onclick=focusSpot;
function svgNode(parent,name,attrs={},text){const n=document.createElementNS(SVG,name);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,String(v));if(text!==undefined)n.textContent=text;parent.appendChild(n);return n;}
function chartFrame(svg,yMax,yTitle){const width=Math.max(270,svg.clientWidth),height=svg.clientHeight||218,left=48,right=12,top=25,bottom=35,w=width-left-right,h=height-top-bottom;svg.replaceChildren();svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svgNode(svg,'title',{},yTitle);for(let i=0;i<=2;i++){const value=yMax*i/2,y=top+h*(1-value/yMax);svgNode(svg,'line',{x1:left,y1:y,x2:left+w,y2:y,stroke:'#d9e2e5','stroke-width':1});svgNode(svg,'text',{x:left-8,y:y+4,'text-anchor':'end'},String(Math.round(value)));}svgNode(svg,'text',{x:left,y:13},yTitle);return {width,height,left,right,top,bottom,w,h,yMax,y:v=>top+h*(1-v/yMax)};}
function drawDayChart(){if(!config)return;const svg=ui['day-chart'],c=chartFrame(svg,100,'Shaded area (%)'),d=config.calendar[dateIndex],xmin=Math.round(d.sunrise),xmax=Math.round(d.sunset),x=v=>c.left+(v-xmin)/(xmax-xmin)*c.w;
  if(profile){const times=d.sample_minutes,n=config.spots.length;for(let i=0;i<times.length;i++){const offset=((scenario*times.length+i)*n+spotIndex)*2,lo=profile[offset]/100,hi=Math.min(100,lo+100-profile[offset+1]/100),left=x(Math.max(xmin,times[i]-7.5)),right=x(Math.min(xmax,times[i]+7.5));if(right<=left)continue;const upper=svgNode(svg,'rect',{x:left,y:c.y(hi),width:right-left,height:c.y(lo)-c.y(hi),fill:'#a8bbd4'});svgNode(upper,'title',{},`${formatTime(times[i])}: ${range(lo,hi,0)}% shaded`);const lower=svgNode(svg,'rect',{x:left,y:c.y(lo),width:right-left,height:c.y(0)-c.y(lo),fill:'#315f98'});svgNode(lower,'title',{},`${formatTime(times[i])}: ${range(lo,hi,0)}% shaded`);}}
  for(let i=0;i<3;i++){const m=xmin+(xmax-xmin)*i/2;svgNode(svg,'text',{x:x(m),y:c.top+c.h+20,'text-anchor':i===0?'start':i===2?'end':'middle'},formatTime(m,false));}svgNode(svg,'line',{id:'day-time-marker',x1:x(minute),y1:c.top,x2:x(minute),y2:c.top+c.h,stroke:'#db4b2b','stroke-width':2});svgNode(svg,'text',{x:c.left+c.w/2,y:c.height-2,'text-anchor':'middle'},'Local time · '+d.zone);
}
function moveDayCursor(){const line=$('day-time-marker');if(!line||!config)return;const d=config.calendar[dateIndex],start=Math.round(d.sunrise),end=Math.round(d.sunset),width=ui['day-chart'].viewBox.baseVal.width,x=48+(minute-start)/(end-start)*(width-60);line.setAttribute('x1',x);line.setAttribute('x2',x);}
function drawYearChart(){if(!daily)return;const svg=ui['year-chart'],values=[];for(let m=1;m<=12;m++){const indices=config.calendar.flatMap((d,i)=>+d.date.slice(5,7)===m?[i]:[]),a=aggregate(indices);values.push({lo:a.lo/a.days,hi:a.hi/a.days});}const max=Math.max(2,Math.ceil(Math.max(...values.map(v=>v.hi))/2)*2),c=chartFrame(svg,max,'Shade (hours/day)'),bw=c.w/12,selected=+config.calendar[dateIndex].date.slice(5,7)-1;
  values.forEach((v,i)=>{const x=c.left+i*bw+bw*.14,w=bw*.72;svgNode(svg,'rect',{x,y:c.y(v.hi),width:w,height:c.y(v.lo)-c.y(v.hi),fill:'#a8bbd4'});const bar=svgNode(svg,'rect',{x,y:c.y(v.lo),width:w,height:c.y(0)-c.y(v.lo),fill:i===selected?'#125c60':'#315f98'});svgNode(bar,'title',{},`${['January','February','March','April','May','June','July','August','September','October','November','December'][i]}: ${range(v.lo,v.hi)} hours/day`);svgNode(svg,'text',{x:x+w/2,y:c.top+c.h+19,'text-anchor':'middle'},c.width<380?'JFMAMJJASOND'[i]:['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][i]);});svgNode(svg,'text',{x:c.left+c.w/2,y:c.height-2,'text-anchor':'middle'},'Month · 2027');
}
function drawCharts(){drawDayChart();drawYearChart();}
ui.date.addEventListener('change',()=>{const i=config.calendar.findIndex(d=>d.date===ui.date.value);if(i<0){ui.date.setCustomValidity('Choose a date between January 1 and December 31, 2027.');ui.date.reportValidity();ui.date.value=config.calendar[dateIndex].date;return;}ui.date.setCustomValidity('');dateIndex=i;loadDay();});
ui.previous.onclick=()=>{if(dateIndex>0){dateIndex--;loadDay();}};ui.next.onclick=()=>{if(dateIndex<364){dateIndex++;loadDay();}};
ui.spot.onchange=()=>selectSpot(+ui.spot.value);
ui.time.addEventListener('input',()=>{stopPlay();minute=+ui.time.value;updateClock();moveDayCursor();requestShadow(true);clearTimeout(refineTimer);refineTimer=setTimeout(()=>requestShadow(),180);});
ui.time.addEventListener('change',()=>{requestShadow();save();});
ui.play.onclick=()=>{if(playing){stopPlay();save();return;}playing=true;ui.play.textContent='Pause';ui.play.setAttribute('aria-pressed','true');if(minute>=+ui.time.max)minute=+ui.time.min;advancePlay();};
ui.height.onchange=()=>{height=+ui.height.value;syncControls();requestShadow();save();};ui.resolution.onchange=()=>{stride=+ui.resolution.value;requestShadow();save();};ui.background.onchange=()=>{drawMap();save();};$('opacity').oninput=()=>{$('opacity-value').textContent=$('opacity').value+'%';buildRaster();drawMap();};$('opacity').onchange=save;ui.trees.onchange=()=>{drawMap();ui['render-info'].textContent=ui.trees.checked?'Tree outlines shown.':'Trees hidden; their shadows remain.';save();};
window.addEventListener('pagehide',()=>{stopPlay();clearTimeout(refineTimer);save();worker?.terminate();});document.addEventListener('visibilitychange',()=>{if(document.hidden)stopPlay();});
window.addEventListener('openai:set_globals',event=>{const state=event.detail?.globals?.widgetState;if(state&&config){applyState(state.modelContent||state);loadDay();}});
async function init(){try{
  const [cfg,stats,surface,terrain,samples,vs]=await Promise.all([get('data/config.json'),get('data/daily-stats.bin','buffer'),get('data/surface.bin','buffer'),get('data/map-terrain.bin','buffer'),get('data/spot-samples.bin','buffer'),get('data/volumes.json')]);
  config=cfg;daily=new Float32Array(stats);volumes=vs;spotIndex=Math.max(0,config.spots.findIndex(x=>x.id==='E20'));restore();
  config.spots.forEach((s,i)=>ui.spot.add(new Option(s.id,String(i))));for(const name of ['date','spot','time'])ui[name].disabled=false;
  photo=new Image();photo.onload=drawMap;photo.src='data/ground.webp';worker=new Worker('shadow-worker.mjs?v=20261128-smooth',{type:'module'});worker.onmessage=receive;worker.onerror=e=>{status('Could not start the shadow calculation. Reload this page in a current browser.',true);stopPlay();};worker.postMessage({type:'init',config,surface,terrain,samples,volumes},[surface,terrain,samples]);
  new ResizeObserver(resizeMap).observe(ui['map-container']);new ResizeObserver(drawCharts).observe(ui['day-chart'].parentElement);new ResizeObserver(drawYearChart).observe(ui['year-chart'].parentElement);resizeMap();await loadDay();
}catch(error){status(error.message+'. Please reload the page or try again shortly.',true);ui.clock.textContent='Could not load';}}
document.addEventListener('parking:viewchange',event=>{if(event.detail==='model'){stopPlay();clearTimeout(refineTimer);save();}else{resizeMap();drawCharts();}});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
init();
