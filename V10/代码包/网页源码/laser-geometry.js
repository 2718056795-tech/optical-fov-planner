/* X=0 is the vertical laser sheet. Y follows the line and Z is height. */
(function(root){
'use strict';
const F=typeof module!=='undefined'&&module.exports?require('./geometry.js'):root.FOV;
const copy=x=>JSON.parse(JSON.stringify(x)),rad=x=>x*Math.PI/180;
const defaults={
 version:10,product:'lineLaser',heightAxis:'short',theta:30,baseline:200,
 camera:{f:16,model:'pinhole',mag:.04,magWD:400,wd:400,originOffset:0,pixelPitch:4.8,w:12.288,h:6.48},
 roi:{nx:2560,ny:1350,rw:2560,rh:1350},
 projection:{sensorTiltOverride:null}
};
function num(v,name,min,max){
 if(!Number.isFinite(v)||v<min||v>max)throw Error(name+'超出有效范围');
}
function originOffset(s){return s.camera.model==='magnification'?0:s.camera.originOffset;}
function mountDimensions(s){
 const wd=s.camera.wd,offset=originOffset(s),distance=wd+offset,theta=s.theta;
 if(!Number.isFinite(wd)||wd<1e-6||wd>1e7||!Number.isFinite(offset)||Math.abs(offset)>1e5||
    !Number.isFinite(theta)||theta<1e-6||theta>90||distance<1e-6)return {baseline:NaN,normalHeight:NaN};
 const angle=rad(theta);
 return {baseline:distance*Math.sin(angle),normalHeight:theta===90?0:distance*Math.cos(angle)};
}
function baseline(s){return mountDimensions(s).baseline;}
function distanceFromBaseline(s,b){
 num(b,'X 光心基线',.000001,1e7);
 num(s.theta,'相机倾角',.000001,90);
 return b/Math.sin(rad(s.theta))-originOffset(s);
}
function solve(s){
 if(s.product!=='lineLaser')throw Error('此方案不属于线激光产品');
 const c=s.camera,r=s.roi;
 for(const key of ['wd','w','h','pixelPitch'])num(c[key],'镜头 / Sensor '+key,.000001,1e7);
 if(c.model!=='magnification'){
  num(c.f,'镜头名义焦距',.000001,1e7);
  num(c.originOffset,'光心后移量',-1e5,1e5);
 }
 num(s.theta,'相机倾角',.000001,90);
 for(const key of ['nx','ny','rw','rh']){
  num(r[key],'ROI '+key,1,1e7);
  if(!Number.isInteger(r[key]))throw Error('像素数必须为整数');
 }
 if(r.rw>r.nx||r.rh>r.ny)throw Error('ROI 开窗超出 Sensor 像素范围');
 const heightMode=s.heightAxis||'short';
 if(!['short','long'].includes(heightMode))throw Error('请选择测高使用 Sensor 短边或长边');
 const measureX=heightMode==='short'?c.w<c.h:c.w>=c.h;
 const heightSensorAxis=measureX?'X':'Y',lineSensorAxis=measureX?'Y':'X';
 const sensorHeight=measureX?c.w:c.h,sensorWidth=measureX?c.h:c.w;
 const nHeight=measureX?r.nx:r.ny,nLine=measureX?r.ny:r.nx;
 const roiHeight=measureX?r.rw:r.rh,roiLine=measureX?r.rh:r.rw;
 const startHeight=Math.floor((nHeight-roiHeight)/2),startLine=Math.floor((nLine-roiLine)/2);

 const optical=F.cameraOptics({...c,yaw:s.theta,pitch:0,roll:0},'axis');
 const U=optical.axisWD,f=optical.effectiveF;
 const theta=rad(s.theta),sinTheta=Math.sin(theta),cosTheta=s.theta===90?0:Math.cos(theta);
 const override=s.projection?.sensorTiltOverride??null;
 if(override!==null)num(override,'Sensor 倾角',-89.99,89.99);
 // Ray equations use upward-positive Sensor coordinates.
 const tilt=override===null?Math.atan2(optical.mag*cosTheta,sinTheta):-rad(override);
 const tiltDegrees=override??(tilt===0?0:-tilt*180/Math.PI);
 const projection={mode:'scheimpflug',axisY:0,tiltDegrees,tiltMode:override===null?'linked':'manual'};
 const lateralScale=U/f,heightScale=lateralScale*Math.cos(tilt)/sinTheta;
 const heightGradient=(Math.sin(tilt)+cosTheta*Math.cos(tilt)/sinTheta)/f;
 function trace(x,y){
  const divisor=1+heightGradient*y;
  if(divisor*sinTheta<=1e-8)throw RangeError('视场边缘无法与激光光平面形成有限视野；请增大倾角或减小测高 ROI');
  const Y=lateralScale*x/divisor,Z=heightScale*y/divisor;
  if(!Number.isFinite(Y)||!Number.isFinite(Z))throw RangeError('视野光线无法到达前方激光光平面');
  return [Y,Z];
 }

 const x0=sensorWidth*(startLine/nLine-.5),x1=sensorWidth*((startLine+roiLine)/nLine-.5);
 const sensorHeightAt=index=>sensorHeight*(.5-index/nHeight);
 const top=sensorHeightAt(startHeight),bottom=sensorHeightAt(startHeight+roiHeight);
 const points=[trace(x0,bottom),trace(x1,bottom),trace(x1,top),trace(x0,top)];
 const zTop=points[2][1],zBottom=points[0][1],height=zTop-zBottom;
 const upperBase=points[2][0]-points[3][0],lowerBase=points[1][0]-points[0][0];
 const centerHit=[0,0,0],centerLeft=trace(x0,0),centerRight=trace(x1,0);
 const centerWidth=centerRight[0]-centerLeft[0];
 const frontNormalDistance=c.wd*cosTheta,front=[c.wd*sinTheta,0,frontNormalDistance];
 const laserFront=[0,0,frontNormalDistance];
 const {baseline:B,normalHeight:H}=mountDimensions(s);
 const unreachableHeight=zTop-frontNormalDistance>1e-7?zTop-frontNormalDistance:0;

 const halfPixel=sensorHeight/nHeight/2,centerIndex=nHeight/2;
 const intervals=[
  {label:'上底端',start:startHeight,end:startHeight+1,row:startHeight+1,axisCentered:false},
  {label:'Sensor 中心',start:centerIndex-.5,end:centerIndex+.5,row:null,axisCentered:true},
  {label:'下底端',start:startHeight+roiHeight-1,end:startHeight+roiHeight,row:startHeight+roiHeight,axisCentered:false}
 ];
 const samples=intervals.map(sample=>{
  const {label,row,start,end,axisCentered}=sample;
  const upperSensor=axisCentered?halfPixel:sensorHeightAt(start);
  const lowerSensor=axisCentered?-halfPixel:sensorHeightAt(end);
  const withinROI=start>=startHeight-1e-9&&end<=startHeight+roiHeight+1e-9;
  const info={label,row,axisCentered,pixelBounds:[start,end],sensorEdges:[upperSensor,lowerSensor],withinROI};
  let upperEdge,lowerEdge;
  try{
   upperEdge=trace(0,upperSensor);
   lowerEdge=trace(0,lowerSensor);
  }catch(error){
   if(withinROI||!axisCentered||!(error instanceof RangeError))throw error;
   return {...info,illumination:null,heightPitch:NaN,heightEdges:[[0,NaN],[0,NaN]]};
  }
  let illumination='within';
  if(upperEdge[1]>frontNormalDistance+1e-7)illumination=lowerEdge[1]>=frontNormalDistance-1e-7?'outside':'partial';
  return {...info,illumination,heightPitch:upperEdge[1]-lowerEdge[1],heightEdges:[upperEdge,lowerEdge]};
 });
 return {
  optical,projection,centerHit,centerWidth,centerLeft,centerRight,
  axisHit:centerHit,axisInROI:true,axisWidth:centerWidth,axisLeft:centerLeft,axisRight:centerRight,
  points,worldPoints:points.map(point=>[0,point[0],point[1]]),camera:[B,0,H],front,laserFront,
  laserReachesTop:unreachableHeight===0,unreachableHeight,axis:[-sinTheta,0,-cosTheta],
  baseline:B,frontBaseline:front[0],axisDistance:U,frontDistance:c.wd,frontNormalDistance,normalHeight:H,
  theta:s.theta,upperBase,lowerBase,height,upperHeight:Math.max(0,zTop),lowerHeight:Math.max(0,-zBottom),zTop,zBottom,
  roi:{...r,rx:Math.floor((r.nx-r.rw)/2),ry:Math.floor((r.ny-r.rh)/2)},
  rectangle:Math.abs(upperBase-lowerBase)<1e-7*Math.max(1,upperBase,lowerBase),
  sensor:{heightSensorAxis,lineSensorAxis,sensorHeight,sensorWidth,nHeight,nLine,roiHeight,roiLine,startHeight,startLine,heightMode},
  sampling:{unit:'mm/pixel',samples}
 };
}
function importedTilt(projection){
 if(!projection||typeof projection!=='object')return null;
 if('sensorTiltOverride' in projection)return projection.sensorTiltOverride??null;
 const pupil=projection.pupil;
 if(pupil?.enabled===true&&pupil.tiltMode==='manual')return pupil.manualTilt??pupil.sensorTilt??null;
 return null;
}
function load(raw){
 if(!raw||raw.product!=='lineLaser'||raw.version!==10)throw Error('请选择 V10 线激光方案；面阵结构光方案请在对应入口载入');
 const s=copy(defaults);
 for(const key of ['theta','heightAxis'])if(key in raw)s[key]=raw[key];
 for(const key of ['camera','roi']){
  if(!raw[key]||typeof raw[key]!=='object'||Array.isArray(raw[key]))throw Error('线激光方案参数不完整');
  for(const field of Object.keys(s[key]))if(field in raw[key])s[key][field]=raw[key][field];
 }
 s.projection.sensorTiltOverride=importedTilt(raw.projection);

 const c=s.camera,r=s.roi,source=raw.camera;
 if(!('pixelPitch' in source)){
  if('w' in source)c.pixelPitch=c.w*1000/r.nx;
  else if('h' in source)c.pixelPitch=c.h*1000/r.ny;
 }
 for(const [axis,size,count] of [['X','w','nx'],['Y','h','ny']]){
  const expected=c.pixelPitch*r[count]/1000;
  if(!(size in source))c[size]=expected;
  else if(Math.abs(c[size]-expected)>Math.max(1e-9,Math.abs(expected)*1e-8)){
   throw Error('Sensor '+axis+' 尺寸与像元大小 × '+axis+' 像素数不一致，请核对线激光方案');
  }
 }
 try{solve(s);}catch(error){
  // Preserve well-formed input when the current field rays have no forward intersection.
  if(!(error instanceof RangeError))throw error;
 }
 s.baseline=baseline(s);
 return s;
}
const api={originOffset,defaults,solve,load,baseline,distanceFromBaseline,mountDimensions};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.LaserFOV=api;
})(typeof globalThis!=='undefined'?globalThis:this);
