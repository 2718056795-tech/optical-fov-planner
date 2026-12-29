'use strict';
const $=id=>document.getElementById(id),clone=x=>JSON.parse(JSON.stringify(x));
let sensorCountEdit=null;
const structuredSchemeKey='structured-light-fov-v10',structuredViewKey=structuredSchemeKey+'-view';
let lastSavedParameters=null;
let legacyProjectorRatios={};
let state=clone(FOV.defaults),result=null,view='3d',az=-.65,el=.58;
let workPlanes=[],currentPlane=null,workPlaneErrors={};
// Display preferences belong to this plot only, outside parameter history and scheme files.
const combinedOptions={mode:'both',eye:'both',cameraDimensions:true,projectorDimensions:true,
 edges:true,section:true,splitHeight:true,totalHeight:true,axes:true,grid:true,sensor:true,overlap:true,regions:true,horizontal:true,probe:true};
let endpointDraft=null,endpointEditing=null,nominalDraft=null;
const geometryDrafts=new Map();
const endpointInputs=[['near','nearWD'],['far','farWD']];
const fmt=(x,n=2)=>Number.isFinite(x)?x.toLocaleString('zh-CN',{minimumFractionDigits:n,maximumFractionDigits:n}):'—';
const displayNumber=(v,p='')=>{if(typeof v!=='number')return v;if(!Number.isFinite(v))return '';if(p.includes('.dof.'))return v===0?'':v;
 // A small reference ratio needs significant digits, not a fixed number of decimal places.
 if((p==='projector.mag'||p==='projector.tr'||p==='projector.f')&&v>0)return v.toLocaleString('en-US',{useGrouping:false,maximumSignificantDigits:8});
 const places=/^projector\.(w|h|magWD)$/.test(p)?3:/\.mag$/.test(p)?7:/\.tr$/.test(p)?5:/\.pixelPitch$/.test(p)?4:/^camera2?\.(w|h)$/.test(p)?5:/^roi2?\./.test(p)?0:2;const rounded=Number(v.toFixed(places));return rounded===0&&v!==0?Number(v.toPrecision(2)):rounded;};
const get=(o,p)=>p.split('.').reduce((a,k)=>a[k],o);
function set(o,p,v){let a=p.split('.'),k=a.pop();get(o,a.join('.'))[k]=v;}
function assign(p,v,target=state){if(p.includes('.'))set(target,p,v);else target[p]=v;}
function centerROI(r){r.rx=Math.floor((r.nx-r.rw)/2);r.ry=Math.floor((r.ny-r.rh)/2);}
function isStereo(){return state.scene==='stereo';}
function defaultLayoutView(){az=isStereo()?-.5:-.65;el=isStereo()?.7:.58;}
function regionTitle(r){return r.label||'相机未覆盖';}
function setupSnapshot(){return Object.fromEntries(FOV.setupKeys.map(k=>[k,clone(state[k])]));}
function updateSceneUI(){const yes=isStereo();document.body.classList.toggle('stereo-mode',yes);document.querySelectorAll('.stereo-only').forEach(e=>e.hidden=!yes);$('monoBaselineField').hidden=yes;$('monoZField').hidden=yes;$('sceneMode').value=state.scene;$('cameraTitle').textContent=yes?'左相机':'2D 相机';$('cameraLegend').textContent=yes?'左相机 ROI':'相机 ROI';$('cameraOutputTitle').textContent=yes?'左相机视野':'2D 相机视野';$('distanceHint').textContent=yes?'名义工作平面为 Z=0，WD 沿左相机光轴从镜头前端量起。':'名义工作平面为 Z=0，WD 沿相机光轴从镜头前端量起。';}
function switchScene(mode){if(!['mono','stereo'].includes(mode)||mode===state.scene)return;if(result)state.setups[state.scene]=setupSnapshot();Object.assign(state,clone(state.setups[mode]));state.scene=mode;defaultLayoutView();sync();update('view');toast('');}

const escapeText=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const field=(p,name,step='.1')=>`<label>${name}<input data-path="${p}" type="number" step="${step}"></label>`;

$('cameraFields').innerHTML=`<div class="fields">
<label class="wide">相机成像模型<select data-path="camera.model"><option value="pinhole">针孔近似 · 焦距 / 距离</option><option value="thin">薄透镜 · 有限共轭</option><option value="magnification">已知参考倍率</option></select></label>
${field('camera.f','镜头名义焦距 (mm)')}${field('camera.wd','<span id="referenceWDLabel">前端垂直 WD (mm)</span>')}${field('camera.yaw','X–Z 倾角 (°)')}
<label class="wide" id="originOffsetField" title="光心相对镜头前端的位置；正值在后方，负值在前方">光心后移量 (mm)<input data-path="camera.originOffset" type="number" step="0.1"><span class="small">正值在后方，负值在前方。</span></label>
<div id="singleMag" class="fields">${field('camera.mag','参考倍率 |m|','0.0001')}${field('camera.magWD','倍率沿轴 WD (mm)')}</div>
<div class="sensor-roi-row wide"><div class="sensor-editor wide"><div class="editor-heading"><strong>Sensor 尺寸联动</strong><span>方形像元</span></div><div class="fields">
<label class="wide">像元大小 (μm)<input data-path="camera.pixelPitch" type="number" step="0.01" min="0.000001"></label>
${field('roi.nx','X 像素数 (px)','1')}${field('roi.ny','Y 像素数 (px)','1')}
${field('camera.w','Sensor X 尺寸 (mm)','.001')}${field('camera.h','Sensor Y 尺寸 (mm)','.001')}
</div><p class="small" id="sensorInfo"></p><details class="param-help"><summary>Sensor 联动规则</summary><p class="editor-hint">改像元或像素数 → 更新毫米尺寸；改毫米尺寸 → 反算像元并更新另一边。X / Y 方向固定。</p></details></div><div class="roi-editor wide"><div class="editor-heading"><strong>ROI 开窗</strong><div class="editor-actions"><span class="small" id="roiPosition">自动居中</span><button id="fullROI" type="button">恢复全幅</button></div></div><p id="roiSensorInfo" class="small"></p><div class="fields" id="roiFields"></div><details class="param-help"><summary>ROI 坐标说明</summary><p class="editor-hint">修改开窗或 Sensor 像素数时自动居中。载入方案时保留已保存的开窗起点。裁剪尺寸按像素比例换算。</p></details></div></div>

</div>
<details class="param-help"><summary>相机模型说明</summary><p id="cameraModelInfo" class="small"></p></details><details><summary>其他姿态与幅面偏心<span class="pose-summary" id="cameraPoseSummary"></span></summary><div class="fields">${field('camera.pitch','Y 方向俯仰 (°)')}${field('camera.ox','幅面中心偏心 X (mm)','.01')}${field('camera.oy','幅面中心偏心 Y (mm)','.01')}</div></details>`;
function distanceReading(id,label){
 return `<div class="distance-reading"><span id="${id}Label">${label}</span><output id="${id}" aria-labelledby="${id}Label ${id}Unit" aria-live="off"><b>—</b><small id="${id}Unit" hidden> mm</small></output></div>`;
}
function showDistanceReading(id,value){
 const output=$(id),valid=Number.isFinite(value)&&value>=0;
 output.firstElementChild.textContent=valid?fmt(value):'—';
 output.lastElementChild.hidden=!valid;
}
function projectorField(key,label,unit,step){
 return `<label><span>${label}${unit?' ('+unit+')':''}</span><input type="number" data-path="projector.${key}" step="${step}"></label>`;
}
$('projectorFields').innerHTML=`
<div id="projectorMagFields">
 <div class="projector-field-list">
  ${projectorField('mag','参考倍率 |m|','','0.0001')}
  ${projectorField('tr','投射比 TR','','0.001')}
  ${projectorField('magWD','参考沿轴 WD','mm','any')}
  ${projectorField('f','投影等效焦距','mm','0.1')}
 </div>
 <label class="projector-model">改参考 WD 时<select data-path="projector.model">
  <option value="magnification">保持倍率，更新 TR</option>
  <option value="pinhole">保持 TR，更新倍率</option>
 </select></label>
 <div class="calibrated-view"><span>参考正投影视野</span><output id="projectorCalibration" aria-label="参考正投影视野" aria-live="off"></output></div>
 <div id="legacyProjectorNote" class="small" hidden><span></span> <button type="button" id="restoreProjectionScale">恢复旧视野</button></div>
</div>
<div class="projector-field-list">
${projectorField('w','DMD 有效宽','mm','.001')}${projectorField('h','DMD 有效高','mm','.001')}
${projectorField('nx','横向像素 / X','px','1')}${projectorField('ny','纵向像素 / Y','px','1')}
${projectorField('yaw','X–Z 倾角','°','.1')}
</div><div class="mount-readings" role="group" aria-label="名义平面 · 光机工作距离">
${distanceReading('projectorNormalWD','名义平面 · 垂直距离')}${distanceReading('projectorAxisWD','名义平面 · 沿轴距离')}</div><details class="param-help"><summary>投影模型说明</summary><p class="small" id="projectorInfo"></p></details><details><summary>更多姿态与投影偏心<span class="pose-summary" id="projectorPoseSummary"></span></summary><div class="fields">${field('projector.pitch','Y 方向俯仰 (°)')}${field('projector.ox','幅面中心偏心 X (mm)','.01')}${field('projector.oy','幅面中心偏心 Y (mm)','.01')}</div></details>`;
function syncProjectorInputs(){
 document.querySelector('[data-path="projector.model"]').value=state.projector.model;
 for(const key of ['f','tr','mag','magWD']){
  const path='projector.'+key,input=document.querySelector('[data-path="'+path+'"]');
  if(input!==document.activeElement&&!geometryDrafts.has(input))input.value=displayNumber(state.projector[key],path);
  // Anchor the native step to the actual entry, including values finer than one click.
  if(input.step!=='any'&&input.defaultValue!==input.value)input.defaultValue=input.value;
 }
}
const projectorConvention='DMD 高 / 参考正投影视野高（等于 DMD 宽 / 正投影视野宽）';
function setProjectorModel(mode){
 // Both readings already refer to the same cone. Only change which input
 // remains fixed when the reference WD is edited.
 state.projector.model=mode;
 // Canonicalize before the history snapshot as well as during replay.
 FOV.syncProjectorCalibration(state.projector);
 syncProjectorInputs();
}
// A former projection ratio below one could also describe a real reduction.
function showLegacyProjection(d,pending){
 const note=$('legacyProjectorNote'),old=legacyProjectorRatios[state.scene];
 note.hidden=!(old&&d.model==='magnification'&&d.mag===old.mag&&d.magWD===old.wd);
 if(note.hidden)return;
 note.firstElementChild.textContent=old.fallback?'旧倍率按原投影视野换算，请核对参考距离。':'旧版小数已按 DMD 宽 ÷ 视野宽计算。';
 $('restoreProjectionScale').hidden=old.fallback;
 $('restoreProjectionScale').disabled=pending;
}
$('restoreProjectionScale').onclick=()=>{
 const old=legacyProjectorRatios[state.scene];
 if(!old||state.projector.mag!==old.mag||old.fallback)return;
 const input=document.querySelector('[data-path="projector.mag"]');
 input.value=1/old.mag;
 editGeometryNumber(input);
};

function sensorParts(side=1,s=state){const right=side===2;return {c:right?s.camera2:s.camera,r:right?s.roi2:s.roi,cp:right?'camera2':'camera',rp:right?'roi2':'roi',suffix:right?'2':''};}
function syncSensorInputs(side=1){const {cp,rp}=sensorParts(side);for(const key of [cp+'.pixelPitch',cp+'.w',cp+'.h',rp+'.nx',rp+'.ny',rp+'.rw',rp+'.rh',rp+'.rx',rp+'.ry']){const e=document.querySelector('[data-path="'+key+'"]');if(e&&e!==document.activeElement&&!geometryDrafts.has(e)){const v=get(state,key);e.value=Number.isFinite(v)?displayNumber(v,key):'';}}}
function resizeSensorROI(s,path,count){
 const [cameraROI,axis]=path.split('.'),r=s[cameraROI],size=axis==='nx'?'rw':'rh';
 // Compare with the crop at the start of the edit, even when intermediate
 // digits happen to match the previous ROI or are too small to contain it.
 if(sensorCountEdit?.path!==path)sensorCountEdit={path,full:r[size]===r[axis],size:r[size]};
 if(Number.isInteger(count)&&count>0)r[size]=sensorCountEdit.full?count:Math.min(count,sensorCountEdit.size);
}
function linkSensor(s,changed,side){const {c,r,cp}=sensorParts(side,s),validCount=v=>Number.isInteger(v)&&v>0;if(changed===cp+'.w')c.pixelPitch=validCount(r.nx)?c.w*1000/r.nx:NaN;if(changed===cp+'.h')c.pixelPitch=validCount(r.ny)?c.h*1000/r.ny:NaN;if(changed!==cp+'.w')c.w=validCount(r.nx)?r.nx*c.pixelPitch/1000:NaN;if(changed!==cp+'.h')c.h=validCount(r.ny)?r.ny*c.pixelPitch/1000:NaN;}
function sensorInfo(side=1){const {c,r,suffix}=sensorParts(side),p=c.pixelPitch,consistent=Number.isFinite(p)&&p>0&&Math.abs(c.w-r.nx*p/1000)<1e-7&&Math.abs(c.h-r.ny*p/1000)<1e-7;$('sensorInfo'+suffix).textContent=consistent?fmt(p,4)+' μm × '+r.nx+' / '+r.ny+' px = '+fmt(c.w,4)+' × '+fmt(c.h,4)+' mm':'参数尚未一致：编辑任一 Sensor 参数后按方形像元统一联动。';$('sensorInfo'+suffix).classList.toggle('sensor-warning',!consistent);const centered=r.rx===Math.floor((r.nx-r.rw)/2)&&r.ry===Math.floor((r.ny-r.rh)/2);$('roiPosition'+suffix).textContent=centered?'自动居中':'开窗起点 ('+r.rx+', '+r.ry+') px';$('roiSensorInfo'+suffix).textContent='全幅像素：'+r.nx+' × '+r.ny+' px（由相机 Sensor 联动区设置）。';}

function renderPoseSummary(id,device){
 const parts=[];
 if(device){
  for(const [key,label,unit] of [['pitch','俯仰','°'],['ox','X 偏心',' mm'],['oy','Y 偏心',' mm']]){
   const value=device[key];
   if(Number.isFinite(value)&&value!==0)parts.push(label+' '+(value>0?'+':'')+value+unit);
  }
 }
 $(id).textContent=parts.join(' · ');
}

function modelControls(){
 for(const [c,suffix] of [[state.camera,''],[state.camera2,'2']]){
  if(!$('singleMag'+suffix))continue;
  const reference=c.model==='magnification';
  $('singleMag'+suffix).hidden=!reference;
  $('originOffsetField'+suffix).hidden=reference;
  document.querySelector('[data-path="camera'+suffix+'.f"]').closest('label').hidden=reference;
 }
 updateSceneUI();
}

$('roiFields').innerHTML=[['rw','开窗宽 / X (px)'],['rh','开窗高 / Y (px)']].map(([k,n])=>field('roi.'+k,n,'1')).join('');
$('cameraFields2').innerHTML=$('cameraFields').innerHTML.replaceAll('data-path="camera.','data-path="camera2.').replaceAll('data-path="roi.','data-path="roi2.').replace(/id="([^"]+)"/g,(_,id)=>'id="'+id+'2"');
const referenceWDInput=document.querySelector('[data-path="camera.wd"]');
document.querySelector('[data-path="camera2.wd"]').closest('label').outerHTML=distanceReading('rightCameraWD','前端参考 WD');
function applyMountDistances(s){
 let z;
 if(s.scene==='stereo'){
  const ref=FOV.stereoReference(s);
  z=ref.projectorH;s.camera2.wd=ref.rightWD;
 }else z=FOV.height(s.camera,s.wdMode)+s.mountZ;
 const axis=z/(-FOV.basis(s.projector).axis[2]);
 s.projector.wd=s.wdMode==='axis'?axis:z;
 return {normal:z,axis};
}
function syncMountWD(){
 const wd=applyMountDistances(state);
 const referenceLabel='前端'+(state.wdMode==='axis'?'沿轴':'垂直')+' WD';
 $('referenceWDLabel').textContent=referenceLabel+' (mm)';
 $('workDistanceLegend').textContent='工作距离 · 沿'+(isStereo()?'左相机':'相机')+'光轴 (mm)';
 if(isStereo()){
  $('rightCameraWDLabel').textContent=referenceLabel;
  showDistanceReading('rightCameraWD',state.camera2.wd);
 }
 showDistanceReading('projectorNormalWD',wd.normal);
 showDistanceReading('projectorAxisWD',wd.axis);
 return wd;
}

function syncNominalWD(force=false){const e=$('otherWD'),d=FOV.nominalDistance(state);if(force||(e!==document.activeElement&&!geometryDrafts.has(e)))e.value=Number.isFinite(d)?displayNumber(d):'';}
function coveragePercent(ratio, digits, covered){
 const percent=Math.max(0,Math.min(100,ratio*100)),unit=10**-digits;
 if(covered)return fmt(100,digits)+'%';
 if(percent>=100-unit/2)return '<100%';
 if(percent>0&&percent<unit/2)return '<'+fmt(unit,digits)+'%';
 return fmt(percent,digits)+'%';
}
function commonCoverageLabels(r){
 const cameras=[r.active,...(r.active2?[r.active2]:[])];
 const inside=(frame,other)=>FOV.coverageClearance(frame.points,other.points).covered;
 const labels=cameras.map((frame,i)=>{
  const projected=i?r.clearance.camera2:r.clearance.camera;
  const covered=projected.covered&&cameras.every(other=>other===frame||inside(frame,other));
  return coveragePercent(i?r.camera2Coverage:r.cameraCoverage,1,covered);
 });
 labels.push(coveragePercent(r.projectorCoverage,1,cameras.every(frame=>inside(r.projector,frame))));
 return labels;
}
function compareCameraCoverage(plane,digits=2){
 const r=plane.result;
 const eyes=r.camera2
  ? [[r.clearance.camera,'左',FOV.area(r.pairwise.left)/r.active.metrics.area],
     [r.clearance.camera2,'右',FOV.area(r.pairwise.right)/r.active2.metrics.area]]
  : [[r.clearance.camera,'',r.cameraCoverage]];
 const minimum=Math.min(...eyes.map(([clearance])=>clearance.minimumSigned));
 const locations=[];
 for(const [clearance,eye] of eyes){
  const corners=clearanceOrder.filter(([i])=>Math.abs(clearance.corners[i].signedDistance-minimum)<=clearance.tolerance);
  if(corners.length)locations.push((eye?eye+'相机 ':'')+(corners.length===4?'四角':corners.map(([,label])=>label).join('、')));
 }
 const perEye=eyes.map(([clearance,,ratio])=>coveragePercent(ratio,digits,clearance.covered));
 const coverage=eyes.map(([,eye],i)=>(eye?eye+' ':'')+perEye[i]).join(' / ');
 return {minimum,locations,perEye,coverage};
}
// Near and far are optional. A partial edit of either distance must not
// replace an accepted section, regardless of which plane is displayed.
function clearEndpointDraft(key){
 if(!endpointDraft)return;
 delete endpointDraft[key];
 if(!Object.keys(endpointDraft).length)endpointDraft=null;
}
function solveEditedWorkPlanes(){
 if(!endpointDraft)return FOV.solveWorkPlanes(state);
 const range={...state.depthRange};
 for(const [key,edit] of Object.entries(endpointDraft))range[key]=edit.value;
 const trial=FOV.solveWorkPlanes({...state,depthRange:range});
 const errors={};
 for(const [key,edit] of Object.entries(endpointDraft)){
  if(edit.badInput)errors[key]=(key==='near'?'近端':'远端')+'：请输入有效工作距离';
  else if(trial.errors[key])errors[key]=trial.errors[key];
  else if(edit.value!==''){
   state.depthRange[key]=edit.value;
   clearEndpointDraft(key);
  }
 }
 if(!endpointDraft)return trial;
 // A prefix such as 19 while entering 190 is a preview, not a rollback point.
 if(endpointEditing&&endpointDraft[endpointEditing.key])state.depthRange[endpointEditing.key]=endpointEditing.previous;
 const retained=FOV.solveWorkPlanes(state);
 Object.assign(retained.errors,errors);
 return retained;
}
function syncWorkPlanes(errors={}){
 for(const [key,id] of endpointInputs){
  const input=$(id),error=errors[key];
  // Changing the nominal WD or geometry may invalidate an accepted endpoint.
  // Keep the entered value visible as a draft, outside saved state and history.
  if(error&&!workPlanes.some(plane=>plane.key===key)){
   endpointDraft??={};
   endpointDraft[key]??={value:state.depthRange[key],badInput:false};
   state.depthRange[key]='';
  }
  input.setAttribute('aria-invalid',String(Boolean(error)));
  if(input!==document.activeElement&&!endpointDraft?.[key])input.value=state.depthRange[key];
 }
 $('depthError').textContent=Object.values(errors).join('。')+(Object.keys(errors).length?'。请修正或按 Esc 恢复。':'');
 $('depthError').hidden=!Object.keys(errors).length;
 const summary=new Map(workPlanes.map(plane=>[plane.key,{plane,...compareCameraCoverage(plane)}]));
 const worst=Math.min(...Array.from(summary.values(),item=>item.minimum));
 $('depthCoverageHeading').textContent=isStereo()?'左 ROI 覆盖率':'投影覆盖 ROI';
 for(const row of $('depthTabs').tBodies[0].rows){
  const button=row.querySelector('[data-depth]'),key=button.dataset.depth,item=summary.get(key);
  const active=currentPlane?.key===key;
  const enteredWD=key==='middle'?FOV.nominalDistance(state):state.depthRange[key];
  const wd=enteredWD===''?NaN:Number(enteredWD);
  row.querySelector('[data-wd]').textContent=fmt(wd);
  row.querySelector('[data-coverage="left"]').textContent=item?.perEye[0]??'—';
  row.querySelector('[data-coverage="right"]').textContent=item?.perEye[1]??'—';
  const margin=row.querySelector('[data-margin]'),corners=row.querySelector('[data-corners]');
  margin.classList.toggle('depth-overflow',Boolean(item&&item.minimum<0));
  margin.textContent='—';
  if(item){
   const amount=Math.abs(item.minimum);
   margin.textContent=(item.minimum<0?'−':item.minimum>0?'+':'')+(amount>0&&amount<.005?'<0.01':fmt(amount));
   if(summary.size>1&&Math.abs(item.minimum-worst)<=1e-7){
    const lowest=document.createElement('small');lowest.className='depth-worst';lowest.textContent='最低';margin.append(lowest);
   }
   corners.replaceChildren(...item.locations.map(location=>{
    const span=document.createElement('span');span.textContent=location;return span;
   }));
  }else{
   corners.textContent=errors[key]?'距离无效':enteredWD===''?'未设置':'不可用';
  }
  row.title=errors[key]||'';
  row.dataset.enabled=String(Boolean(item));row.dataset.active=String(active);
  button.disabled=!item;button.setAttribute('aria-pressed',String(active));
  button.setAttribute('aria-label',item?planeLabel(item.plane)+'，投影覆盖 '+item.coverage+'，最小余量 '+margin.textContent+' 毫米，'+item.locations.join('，'):button.textContent+'，'+corners.textContent);
 }
 const unavailable=[];
 for(const button of $('workPlaneSwitch').querySelectorAll('[data-plane-choice]')){
  const key=button.dataset.planeChoice,item=summary.get(key);
  const description=item?planeLabel(item.plane):(errors[key]||(currentPlane?button.textContent+' WD 未设置':'当前参数未形成视野'));
  button.disabled=!item;
  button.title=description;
  button.setAttribute('aria-label',description);
  button.setAttribute('aria-pressed',String(currentPlane?.key===key));
  if(!item&&key!=='middle')unavailable.push({label:button.textContent.trim(),error:Boolean(errors[key])});
 }
 const hint=$('workPlaneSwitchHint');
 const missing=unavailable.filter(item=>!item.error).map(item=>item.label);
 const invalid=unavailable.filter(item=>item.error).map(item=>item.label);
 const hintParts=[];
 if(missing.length)hintParts.push('填写'+missing.join('、')+' WD 后可切换');
 if(invalid.length)hintParts.push(invalid.join('、')+' WD 无效');
 hint.textContent=currentPlane?hintParts.join(' · '):'';
 hint.hidden=!hint.textContent;
 const pending=geometryDrafts.size?' · 参数待确认':nominalDraft?' · 名义 WD 待确认':endpointDraft?' · 距离待更新':'';
 const description=currentPlane?planeLabel(currentPlane)+pending:'';
 const label=currentPlane?'沿轴 WD '+fmt(currentPlane.wd)+' mm'+pending:'';
 for(const id of ['activeDepthLabel','overlapDepthLabel']){
  const element=$(id);
  element.textContent=label;
  element.title=description;
  element.setAttribute('aria-label',description);
 }
}
function planeLabel(plane){return plane.label+' · 沿轴 WD '+fmt(plane.wd)+' mm';}
function planeExportName(title){
 const {key,label,wd}=currentPlane;
 const converted=key==='middle'&&state.wdMode==='normal'&&wd!==state.camera.wd;
 const distance=converted?Number(wd.toFixed(6)):wd;
 return title+'-'+label+'-'+distance+'mm';
}
function sync(fields=null){
 const affected=input=>!fields||fields.test(input.dataset.path||'');
 for(const input of geometryDrafts.keys())if(affected(input))clearGeometryDraft(input);
 const wd=syncMountWD();
 if(!fields)FOV.syncProjectorCalibration(state.projector,'',wd.axis);
 for(const input of document.querySelectorAll('[data-path]')){
  if(affected(input))input.value=displayNumber(get(state,input.dataset.path),input.dataset.path);
 }
 if(!fields){
  endpointDraft=null;endpointEditing=null;nominalDraft=null;sensorCountEdit=null;syncNominalWD(true);
  for(const [key,id] of endpointInputs)$(id).value=state.depthRange[key];
  syncProjectorInputs();
 }
 sensorInfo();sensorInfo(2);modelControls();
}
function toast(t){$('toast').textContent=t;}
function mergeKnown(input,template=FOV.defaults){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('方案格式无效');
 const out=clone(template);
 for(const k of Object.keys(template)){
  if(!(k in input))continue;
  const value=input[k];
  if(typeof template[k]==='object'){
   out[k]=mergeKnown(value,template[k]);
   continue;
  }
  // JSON encodes an empty numeric input as null. A hidden camera field may stay blank.
  const model=input.model??template.model;
  const inactive=model==='magnification'?(k==='originOffset'||k==='f'):k==='mag'||k==='magWD';
  if(value===null&&template.model&&inactive){
   out[k]=NaN;
   continue;
  }
  if(typeof value!==typeof template[k])throw Error('方案参数类型无效：'+k);
  out[k]=value;
 }
 return out;
}

function migrateWorkPlane(s){
 if(s.plane!==0){
  const wd=FOV.workingDistance(s),key=s.plane>0?'near':'far';
  if(Number.isFinite(wd)&&wd>0&&s.depthRange[key]===''){
   s.depthRange[key]=String(wd);
   if(s.depthRange.selected==='middle')s.depthRange.selected=key;
  }
 }
 s.plane=0;
}
function requireSchemeFields(obj,keys,label){
 if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('方案缺少'+label+'参数');
 for(const key of keys)if(!Object.hasOwn(obj,key))throw Error('方案缺少'+label+'参数 '+key);
}
function checkSourceSetup(src,version,scene){
 requireSchemeFields(src,['camera','projector','roi','baseline','baselineMode','wdMode','plane'],'安装');
 if(!['x','length'].includes(src.baselineMode))throw Error('未知基线定义');
 if(version>=5)requireSchemeFields(src,['mountZ'],'安装');
 if(src.by!==undefined&&src.by!==0)throw Error('此方案含非零 Y 安装偏移，当前共面安装模型无法还原该位置');
 if(scene==='stereo')requireSchemeFields(src.stereoMount,['leftGap','rightGap','leftZ','rightZ'],'双目安装');
 const cameras=scene==='stereo'?[[src.camera,src.roi,'左相机'],[src.camera2,src.roi2,'右相机']]:[[src.camera,src.roi,'相机']];
 requireSchemeFields(src.projector,['w','h','yaw','pitch','ox','oy'],'光机');
 if(src.projector.model==='magnification'){
  requireSchemeFields(src.projector,['mag','magWD','magConvention'],'光机');
 }else requireSchemeFields(src.projector,[src.projector.link==='tr'?'tr':'f'],'光机');
 if(version<=4)requireSchemeFields(src.projector,['wd'],'光机');
 if(src.projector.roll)throw Error('此方案含非零光机滚转角，当前模型无法还原该画幅');
 for(const [d,roi,label] of cameras){
  requireSchemeFields(d,['w','h','wd','yaw','pitch','ox','oy'],label);
  if(version>=2)requireSchemeFields(d,['model','pixelPitch'],label);
  if(d.model==='magnification')requireSchemeFields(d,['mag','magWD'],label);
  else requireSchemeFields(d,[d.model==='table'?'table':'f'],label);
  requireSchemeFields(roi,['nx','ny','rw','rh','rx','ry'],label+' ROI');
  if(d.roll)throw Error('此方案含非零'+label+'滚转角，当前模型无法还原该画幅');
  if(version<=3&&d.originOffset&&['magnification','table'].includes(d.model))throw Error('旧版倍率模型含非零光心后移，当前倍率模型无法按原工作距离还原');
 }
}
function migrateMount(s,version){
 if(version<=4)s.mountZ=FOV.height(s.projector,s.wdMode)-FOV.height(s.camera,s.wdMode);
 if(s.baselineMode==='length'){
  const square=s.baseline*s.baseline-s.mountZ*s.mountZ;
  if(square < -1e-9)throw Error('直线基线小于两光心的高度差');
  s.baseline=Math.sign(s.baseline)*Math.sqrt(Math.max(0,square));
 }
 s.baselineMode='x';
}
function loadState(raw){
 if(raw?.product&&raw.product!=='structuredLight')throw Error('此方案属于线激光产品，请切换到线激光入口载入');
 const version=raw?.version;
 if(!Number.isInteger(version)||version<1||version>10)throw Error('不支持的方案版本');
 const scene=version>=7?raw.scene:'mono';
 if(!['mono','stereo'].includes(scene))throw Error('方案缺少有效的单目或双目模式');
 checkSourceSetup(raw,version,scene);
 if(version>=7){
  requireSchemeFields(raw.setups,['mono','stereo'],'模式');
  for(const name of ['mono','stereo'])checkSourceSetup(raw.setups[name],version,name);
 }
 const next=mergeKnown(raw);
 if(version===1){
  next.camera.model='pinhole';next.camera.originOffset=0;
  next.camera.pixelPitch=1000*next.camera.w/next.roi.nx;
  next.projector.link='f';
 }
 if(raw.camera.model==='table'){
  const rows=FOV.parseTable(raw.camera.table),d=next.camera;
  const axisWD=next.wdMode==='axis'?d.wd:d.wd/(-FOV.basis(d).axis[2]);
  d.model='magnification';d.mag=FOV.interpolate(rows,axisWD);d.magWD=axisWD;d.originOffset=0;
 }
 for(const setup of [next,next.setups.mono,next.setups.stereo]){
  const d=setup.projector;
  FOV.normalizeProjectorReference(d);
 }
 migrateMount(next,version);
 for(const key of ['mono','stereo'])if(version>=7)migrateMount(next.setups[key],version);
 for(const setup of [next,next.setups.mono,next.setups.stereo])migrateWorkPlane(setup);
 next.version=10;
 return next;
}
// Upgrade the former sample crop once; later manual crops and loaded schemes retain their ROI.
function upgradeSampleROI(s){for(const setup of [s,s.setups?.mono,s.setups?.stereo])for(const r of [setup?.roi,setup?.roi2])if(r&&r.nx===2048&&r.ny===1200&&r.rw===1600&&r.rh===1200&&r.rx===224&&r.ry===0)Object.assign(r,{rw:r.nx,rh:r.ny,rx:0,ry:0});}
function solveSelectedView(s,calculatePlanes){
 const cameras=s.scene==='stereo'?[['左相机',s.camera],['右相机',s.camera2]]:[['2D 相机',s.camera]];
 for(const [label,camera] of cameras)if(!Number.isFinite(camera.pixelPitch)||camera.pixelPitch<=0)throw Error(label+'像元大小必须为正数');
 const nominalWD=FOV.nominalDistance(s);
 if(!Number.isFinite(nominalWD)||nominalWD<=0)throw Error('名义工作距离必须为正数');
 const {planes,errors}=calculatePlanes(s);
 const plane=planes.find(p=>p.key===s.depthRange.selected)||planes.find(p=>p.key==='middle');
 const sampling=FOV.pixelSampling({...s,plane:plane.z},plane.result);
 return {planes,errors,plane,sampling};
}
function checkedScheme(raw,ignored=[]){
 const next=loadState(raw),notices={};
 const other=next.scene==='mono'?'stereo':'mono';
 // Both stored scenes can become active after loading. Check the incoming
 // objects before touching the displayed scheme, drawings, history or storage.
 for(const candidate of [next,{...next,...next.setups[other],scene:other}]){
  const rawProjector=(candidate===next?raw:raw.setups?.[other])?.projector;
  const d=candidate.projector;
  const ambiguous=d.model==='magnification'&&rawProjector?.magConvention==='projection'&&d.mag>0&&d.mag<1&&d.magWD>0&&rawProjector.mag===d.mag;
  const verify=()=>{
   const wd=applyMountDistances(candidate);
   FOV.syncProjectorCalibration(d,'',wd.axis);
   const view=solveSelectedView(candidate,FOV.solveWorkPlanes);
   // Earlier versions could save invalid optional distances. Keep the optics,
   // skip only the affected sections and report them before any automatic save.
   for(const key of Object.keys(view.errors)){
    ignored.push((candidate.scene==='mono'?'单目':'双目')+(key==='near'?'近端':'远端'));
    candidate.depthRange[key]='';
    if(candidate.depthRange.selected===key)candidate.depthRange.selected='middle';
   }
  };
  let fallback=false;
  try{
   try{verify();}catch(err){
    if(!ambiguous||d.model!=='magnification')throw err;
    // Never discard a valid old scheme if the decimal interpretation is unprojectable.
    d.mag=1/rawProjector.mag;
    verify();
    fallback=true;
   }
  }catch(err){throw Error((candidate.scene==='mono'?'单目':'双目')+'：'+err.message);}
  if(ambiguous)notices[candidate.scene]={mag:d.mag,wd:d.magWD,fallback};
 }
 legacyProjectorRatios=notices;
 return next;
}
function restoreStructuredView(stored){
 if(!stored)return;
 const choice=JSON.parse(stored);
 if(!['mono','stereo'].includes(choice?.scene))return;
 state.setups[state.scene]=setupSnapshot();
 for(const scene of ['mono','stereo']){
  if(['near','middle','far'].includes(choice[scene]))state.setups[scene].depthRange.selected=choice[scene];
 }
 state.scene=choice.scene;
 Object.assign(state,clone(state.setups[state.scene]));
}
function rememberStructuredState(viewOnly){
 try{
  if(viewOnly){
   // Navigation in another open window must never write its parameter values back.
   if(lastSavedParameters!==localStorage.getItem(structuredSchemeKey))return;
   const {mono,stereo}=state.setups;
   localStorage.setItem(structuredViewKey,JSON.stringify({scene:state.scene,mono:mono.depthRange.selected,stereo:stereo.depthRange.selected}));
  }else{
   const serialized=JSON.stringify(state);
   localStorage.setItem(structuredSchemeKey,serialized);
   lastSavedParameters=serialized;
   localStorage.removeItem(structuredViewKey);
  }
 }catch(e){}
}
try{
 lastSavedParameters=localStorage.getItem(structuredSchemeKey);
 const stored=lastSavedParameters||[9,8,7,6,5,4].map(v=>localStorage.getItem('structured-light-fov-v'+v)).find(Boolean);
 if(stored){
  const ignored=[];
  state=checkedScheme(JSON.parse(stored),ignored);
  toast(ignored.length?'恢复时已跳过无效截面 · '+ignored.join('、'):'已恢复上次有效参数');
 }
 restoreStructuredView(localStorage.getItem(structuredViewKey));
}catch(e){}
const depthMethods=[['① 标准几何','远距近似'],['② 超焦距','原脚本近似'],['③ 有限共轭','薄透镜']];
const depthMetrics=[['near','最近清晰距离'],['far','最远清晰距离'],['front','前景深'],['back','后景深']];
const depthTableRows=[...depthMetrics,['hyperfocal','超焦距'],['total','总景深']];
function depthControl(key,name,label){
 const p=key+'.dof.'+name;
 return `<label for="${p}">${label}</label><input id="${p}" data-path="${p}" type="number" step="any">`;
}
const depthGroups=['camera','camera2'].map((key,index)=>{
 const group=document.createElement('section');
 group.className='dof-group'+(index?' stereo-only':'');
 group.hidden=Boolean(index);
 group.innerHTML=`
  <div class="dof-group-head"><h3 id="${key}-dof-title"></h3></div>
  <div class="dof-controls">
   <div class="dof-input">${depthControl(key,'focalLength','镜头焦距 (mm)')}</div>
   <div class="dof-input">${depthControl(key,'focusDistance','轴向对焦物距 (mm)')}</div>
   <div class="dof-input">${depthControl(key,'fNumber','光圈 F 值')}</div>
   <div class="dof-input">${depthControl(key,'pixelPitch','像元尺寸 (μm)')}</div>
   <div class="dof-input">${depthControl(key,'wavelengthNm','波长 (nm)')}</div>
   <div class="dof-input-pair">
    ${depthControl(key,'cocPixels','容许弥散斑 (像元)')}
    ${depthControl(key,'cocUm','容许弥散斑直径 (μm)')}
    <select data-path="${key}.dof.cocMode" aria-label="容许弥散斑输入方式"><option value="pixel">按像元个数</option><option value="manual">按直径</option></select>
   </div>
  </div>
  <p class="small dof-datum"></p><p class="small dof-error" role="status" hidden></p>
  <div class="dof-results">
   <table aria-labelledby="cameraDofTitle ${key}-dof-title">
    <thead><tr><th scope="col">指标</th>${depthMethods.map(([title,subtitle])=>
     `<th scope="col">${title}<small>${subtitle}</small></th>`).join('')}</tr></thead>
    <tbody>${depthTableRows.map(([field,label])=>
     `<tr${field==='total'?' class="dof-total"':''}><th scope="row">${label}</th>${depthMethods.map((_,i)=>
      field==='hyperfocal'&&i!==1?'<td aria-label="不适用" title="此方法不单列超焦距">—</td>':`<td data-dof-${field}>—</td>`).join('')}</tr>`).join('')}</tbody>
   </table>
  </div>
  <div class="dof-diffraction">
   <h4>对焦处衍射斑 <span class="small">像方 · 艾里斑</span></h4>
   <dl><div><dt>艾里斑直径</dt><dd data-diffraction-diameter></dd></div>
    <div><dt>直径折合像元</dt><dd data-diffraction-pixels></dd></div>
    <div><dt>输入 F 值</dt><dd data-diffraction-fnumber></dd></div></dl>
   <p class="small dof-diffraction-note">直接按输入 F 值计算第一暗环直径。斑内光强从中心向外下降。</p>
   <p class="small dof-diffraction-error dof-error" role="status" hidden></p>
  </div>`;
 $('cameraDofGroups').append(group);
 return {key,group,resultRows:group.querySelector('.dof-results tbody').rows,pixelsInput:$(key+'.dof.cocPixels'),diameterInput:$(key+'.dof.cocUm')};
});
function depthValue(value){
 if(value===Infinity)return '∞';
 if(!Number.isFinite(value))return '—';
 return value>0&&value<.001?value.toPrecision(3):fmt(value,3);
}
function cameraDepthResults(params){
 const byCount=params.cocMode!=='manual';
 const blur=byCount?params.cocPixels*params.pixelPitch:params.cocUm;
 let values=[],depthError='',spot=null,spotError='';
 try{
  if(byCount&&(!Number.isFinite(params.cocPixels)||params.cocPixels<=0))throw Error('弥散斑像元个数必须为正数');
  if(byCount&&(!Number.isFinite(params.pixelPitch)||params.pixelPitch<=0))throw Error('像元尺寸必须为正数');
  values=FOV.depthOfField(params.focalLength,params.fNumber,blur,params.focusDistance);
 }catch(err){depthError=err.message;}
 try{spot=FOV.diffractionSpot(params.fNumber,params.wavelengthNm,params.pixelPitch);}
 catch(err){spotError=err.message;}
 return {byCount,blur,values,depthError,spot,spotError};
}

function renderDiffraction(group,params,spot,message){
 group.querySelector('[data-diffraction-diameter]').textContent=spot?depthValue(spot.diameterUm)+' μm':'—';
 group.querySelector('[data-diffraction-pixels]').textContent=spot?depthValue(spot.pixels)+' 像元':'—';
 group.querySelector('[data-diffraction-fnumber]').textContent=spot?'F'+depthValue(params.fNumber):'—';
 const warning=group.querySelector('.dof-diffraction-error');
 warning.hidden=!message;
 warning.textContent=message;
}
function renderCameraDepth(){
 for(const [index,{key,group,resultRows,pixelsInput,diameterInput}] of depthGroups.entries()){
  if(group.hidden)continue;
  const params=state[key].dof;
  const {byCount,blur,values,depthError,spot,spotError}=cameraDepthResults(params);
  pixelsInput.hidden=pixelsInput.labels[0].hidden=!byCount;
  diameterInput.hidden=diameterInput.labels[0].hidden=byCount;
  group.querySelector('h3').textContent=index?'右相机':isStereo()?'左相机':'2D 相机';
  group.querySelector('.dof-datum').textContent='容许弥散斑直径 '+depthValue(blur)+' μm。';
  const warning=group.querySelector('.dof-error');
  warning.hidden=!depthError;
  warning.textContent=depthError;
  depthTableRows.forEach(([field],row)=>{
   const cells=resultRows[row].cells;
   for(let i=0;i<depthMethods.length;i++){
    cells[i+1].textContent=depthValue(values[i]?.[field]);
   }
  });
  renderDiffraction(group,params,spot,spotError);
 }
}

function clearGeometryDraft(input,restoreValue=false){
 const draft=geometryDrafts.get(input);
 if(!draft)return;
 draft.hint.remove();
 input.removeAttribute('aria-invalid');
 if(draft.describedBy===null)input.removeAttribute('aria-describedby');
 else input.setAttribute('aria-describedby',draft.describedBy);
 geometryDrafts.delete(input);
 if(restoreValue){
  const path=input.dataset.path,value=path?get(state,path):FOV.nominalDistance(state);
  input.value=displayNumber(value,path);
 }
}
function markGeometryDraft(input,reason){
 let draft=geometryDrafts.get(input);
 if(!draft){
  const hint=document.createElement('span');
  hint.className='geometry-field-hint';hint.id='geometry-hint-'+(input.dataset.path||input.id).replaceAll('.','-');
  hint.setAttribute('role','status');
  input.closest('label').append(hint);
  draft={hint,describedBy:input.getAttribute('aria-describedby')};
  geometryDrafts.set(input,draft);
  input.setAttribute('aria-describedby',[draft.describedBy,hint.id].filter(Boolean).join(' '));
 }
 draft.reason=reason;
 draft.hint.textContent=result?'待确认 · 仍按上次有效值计算':'数值待确认';
 input.setAttribute('aria-invalid','true');
 update(false);
}
function unusedLensField(path){
 const [owner,key]=path.split('.');
 if(owner!=='camera'&&owner!=='camera2')return false;
 return state[owner].model==='magnification'?['f','originOffset'].includes(key):['mag','magWD'].includes(key);
}
function solveGeometryInput(trial){
 applyMountDistances(trial);
 return solveSelectedView(trial,FOV.solveWorkPlanes);
}
function previewNominalWD(input,wd){
 const key=state.depthRange.selected;
 clearGeometryDraft(input===referenceWDInput?$('otherWD'):referenceWDInput,true);
 const trial={...state,camera:{...state.camera,wd},camera2:{...state.camera2},projector:{...state.projector}};
 let solved;
 try{
  if(!Number.isFinite(wd)||wd<=0)throw Error('请输入大于 0 的工作距离');
  solved=solveGeometryInput(trial);
 }catch(error){
  nominalDraft=null;markGeometryDraft(input,error.message);return;
 }
 clearGeometryDraft(input);
 if(key!=='middle'&&currentPlane?.key===key&&solved.errors[key]){
  nominalDraft={input,wd,key};update();return;
 }
 nominalDraft=null;
 state.camera.wd=wd;
 if(input!==referenceWDInput)referenceWDInput.value=displayNumber(wd);
 update(true,endpointDraft?null:solved);
}
function commitNominalWD(input){
 if(nominalDraft?.input!==input)return;
 const {wd,key}=nominalDraft;
 nominalDraft=null;
 state.camera.wd=wd;
 if(input!==referenceWDInput)referenceWDInput.value=displayNumber(wd);
 update();
 if(currentPlane&&currentPlane.key!==key)toast('原截面已超出新的工作范围，已切换至名义工作平面');
}
for(const input of [referenceWDInput,$('otherWD')]){
 input.addEventListener('blur',()=>commitNominalWD(input));
 input.addEventListener('keydown',e=>{
  if(e.key==='Enter')commitNominalWD(input);
  if(e.key==='Escape'&&nominalDraft?.input===input){
   e.preventDefault();e.stopPropagation();
   nominalDraft=null;
   input.value=displayNumber(input===referenceWDInput?state.camera.wd:FOV.nominalDistance(state));
   update();
  }
 });
}
// An unfinished positive WD and a new lens value may be valid only together.
const linkedProjectorFields=['projector.mag','projector.tr','projector.f'];
function pendingProjectorReference(path){
 if(!linkedProjectorFields.includes(path)&&path!=='projector.magWD')return null;
 const other=path==='projector.magWD'?'mag':'magWD';
 const field=document.querySelector('[data-path="projector.'+other+'"]');
 return geometryDrafts.has(field)&&field.valueAsNumber>0?field:null;
}
function editGeometryNumber(input){
 const path=input.dataset.path,value=input.valueAsNumber,side=/^(camera2|roi2)\./.test(path)?2:1;
 const pairedInput=pendingProjectorReference(path);
 const sensor=/^(?:camera2?\.(?:pixelPitch|w|h)|roi2?\.(?:nx|ny))$/.test(path);
 const trial={...state,camera:{...state.camera},camera2:{...state.camera2},roi:{...state.roi},roi2:{...state.roi2},projector:{...state.projector},stereoMount:{...state.stereoMount}};
 let solved;
 try{
  if(!Number.isFinite(value)&&!unusedLensField(path))throw Error('请输入完整的数值');
  if(/^roi2?\.n[xy]$/.test(path))resizeSensorROI(trial,path,value);
  assign(path,value,trial);
  if(pairedInput)assign(pairedInput.dataset.path,pairedInput.valueAsNumber,trial);
  if(/^roi2?\.(nx|ny|rw|rh)$/.test(path))centerROI(trial[path.split('.')[0]]);
  if(sensor)linkSensor(trial,path,side);
  if(path.startsWith('projector.')){
   const key=pairedInput&&path==='projector.magWD'?'mag':path.slice('projector.'.length);
   FOV.syncProjectorCalibration(trial.projector,key);
  }
  solved=solveGeometryInput(trial);
 }catch(error){
  if(result||!Number.isFinite(value)){
   const reason=pairedInput&&error.message.includes('视场边缘光线')?'请核对光机参数与参考沿轴 WD，当前组合的边缘光线无法落在工作平面':error.message;
   markGeometryDraft(input,reason);
   return;
  }
  // A loaded or newly selected model can require corrections in more than one field.
 }
 clearGeometryDraft(input);
 if(pairedInput)clearGeometryDraft(pairedInput);
 // A valid edit of one linked field supersedes unfinished drafts of the other two.
 if(pairedInput||linkedProjectorFields.includes(path)){
  for(const draft of geometryDrafts.keys())if(linkedProjectorFields.includes(draft.dataset.path))clearGeometryDraft(draft);
 }
 state=trial;
 if(sensor)syncSensorInputs(side);
 if(path.startsWith('projector.'))syncProjectorInputs();
 update(true,endpointDraft?null:solved);
}
document.querySelectorAll('[data-path]').forEach(e=>e.addEventListener('input',()=>{
 const p=e.dataset.path;
 if(e===referenceWDInput){previewNominalWD(e,e.valueAsNumber);return;}
 if(e.type==='number'&&!p.includes('.dof.')){editGeometryNumber(e);return;}
 if(p==='projector.model')setProjectorModel(e.value);
 else if(p==='wdMode'){
  const axial=FOV.nominalDistance(state);
  state.wdMode=e.value;
  state.camera.wd=e.value==='axis'?axial:axial*(-FOV.basis(state.camera).axis[2]);
  if(!geometryDrafts.has(referenceWDInput))referenceWDInput.value=displayNumber(state.camera.wd);
 }else{
  const value=e.type==='number'?(e.value===''?0:Number(e.value)):e.value;
  assign(p,value);
 }
 if(p.endsWith('.model'))for(const input of geometryDrafts.keys()){
  if(input.dataset.path&&unusedLensField(input.dataset.path))clearGeometryDraft(input,true);
 }
 update();
}));
for(const input of document.querySelectorAll('input[type="number"][data-path],#otherWD')){
 if(input.dataset.path?.includes('.dof.'))continue;
 function explain(){
  const draft=geometryDrafts.get(input);
  if(draft)draft.hint.textContent=draft.reason+'。Esc 恢复上次值。';
 }
 input.addEventListener('blur',explain);
 input.addEventListener('keydown',event=>{
  if(!geometryDrafts.has(input))return;
  if(event.key==='Enter'){input.dispatchEvent(new Event('input',{bubbles:true}));explain();}
  if(event.key==='Escape'){
   event.preventDefault();event.stopPropagation();clearGeometryDraft(input,true);update();
  }
 });
}
document.querySelectorAll('[data-path="roi.nx"],[data-path="roi.ny"],[data-path="roi2.nx"],[data-path="roi2.ny"]').forEach(input=>{
 input.addEventListener('blur',()=>{sensorCountEdit=null;});
 input.addEventListener('keydown',e=>{if(e.key==='Enter')sensorCountEdit=null;});
});
$('sceneMode').addEventListener('change',e=>switchScene(e.target.value));
$('fullROI2').onclick=()=>{Object.assign(state.roi2,{rw:state.roi2.nx,rh:state.roi2.ny,rx:0,ry:0});sync(/^roi2\.(rw|rh|rx|ry)$/);update();};
$('copyLeftCamera').onclick=()=>{state.camera2={...clone(state.camera),dof:state.camera2.dof};state.camera2.yaw=-state.camera.yaw;state.camera2.ox=-state.camera.ox;state.roi2=clone(state.roi);sync(/^(camera2|roi2)\./);update();toast('已复制左相机镜头、Sensor 和 ROI，X–Z 倾角镜像');};
$('otherWD').addEventListener('input',e=>{
 const wd=e.target.valueAsNumber;
 previewNominalWD(e.target,state.wdMode==='axis'?wd:wd*(-FOV.basis(state.camera).axis[2]));
});
for(const [key,id] of endpointInputs){
 const input=$(id);
 function finishEdit(){
  if(endpointEditing?.key!==key)return;
  endpointEditing=null;
  const edit=endpointDraft?.[key];
  if(edit){
   if(edit.value!==''||edit.badInput)return;
   state.depthRange[key]='';
   clearEndpointDraft(key);
  }
  update();
 }
 input.addEventListener('input',event=>{
  // Replacing the whole field starts a new edit, even after selecting all
  // without leaving the field. A native stepper also commits via change.
  if(event.data&&event.data===input.value&&!endpointDraft?.[key])finishEdit();
  if(document.activeElement===input)endpointEditing??={key,previous:state.depthRange[key]};
  endpointDraft??={};
  endpointDraft[key]={value:input.value,badInput:input.validity.badInput};
  update(!endpointEditing);
 });
 input.addEventListener('change',finishEdit);
 input.addEventListener('blur',finishEdit);
 input.addEventListener('keydown',e=>{
  if(e.key==='Enter'||((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&!endpointDraft?.[key]))finishEdit();
  if(e.key==='Escape'&&(endpointDraft?.[key]||endpointEditing?.key===key)){
   e.preventDefault();e.stopPropagation();
   if(endpointEditing?.key===key){
    state.depthRange[key]=endpointEditing.previous;
    endpointEditing=null;
   }
   clearEndpointDraft(key);
   input.value=state.depthRange[key];
   update();
  }
 });
}
window.addEventListener('pagehide',()=>{
 if(endpointEditing&&result&&!endpointDraft&&!nominalDraft&&!geometryDrafts.size)rememberStructuredState(false);
});
function selectWorkPlane(key){
 if(!key||key===currentPlane?.key||!workPlanes.some(plane=>plane.key===key))return;
 state.depthRange.selected=key;
 selectedRegionId=null;
 update('view');
}
$('depthTabs').addEventListener('click',e=>{
 const button=e.target.closest('tbody tr')?.querySelector('button[data-depth]');
 if(button&&!button.disabled)selectWorkPlane(button.dataset.depth);
});
$('workPlaneSwitch').addEventListener('click',e=>{
 const button=e.target.closest('button[data-plane-choice]');
 if(button&&!button.disabled)selectWorkPlane(button.dataset.planeChoice);
});
$('reset').onclick=()=>{
 const mode=state.scene;
 delete legacyProjectorRatios[mode];
 Object.assign(state,clone(FOV.defaults.setups[mode]));
 sync();update();toast('已恢复当前'+(isStereo()?'双目':'单目')+'示例参数');
};
$('fullROI').onclick=()=>{Object.assign(state.roi,{rw:state.roi.nx,rh:state.roi.ny,rx:0,ry:0});sync(/^roi\.(rw|rh|rx|ry)$/);update();};
$('view3d').onclick=()=>{view='3d';defaultLayoutView();drawLayout();};$('viewSide').onclick=()=>{view='side';drawLayout();};
const desktopDownloadHost=location.origin==='https://fov.local'&&window.chrome?.webview;
if(desktopDownloadHost)desktopDownloadHost.addEventListener('message',e=>{
 if(typeof e.data==='string'&&e.data.startsWith('fov-download:'))toast(e.data.slice('fov-download:'.length));
});
function download(name,text,type){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([text],{type}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);if(!desktopDownloadHost)toast('已发起下载 '+name);}
$('save').onclick=()=>{if(result)download('视野方案.json',JSON.stringify(state,null,2),'application/json');};
$('load').onchange=async e=>{
 const f=e.target.files[0];if(!f)return;
 try{
  if(f.size>200000)throw Error('方案文件过大');
  const raw=JSON.parse(await f.text()),ignored=[];
  state=checkedScheme(raw,ignored);
  sync();update(!ignored.length);
  if(ignored.length)toast('已载入，跳过无效截面 · '+ignored.join('、'));
  else toast(raw.camera?.model==='table'?'已载入：旧倍率表已按参考 WD 转为单点倍率；请核对结果':'已载入 '+f.name);
 }catch(err){toast('载入失败：'+err.message);}
 e.target.value='';
};
$('print').onclick=()=>window.print();
document.addEventListener('keydown',event=>{
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='p'&&!$('structuredMain').hidden&&$('structuredMain').classList.contains('pending-parameters')){
  event.preventDefault();toast('请先确认待编辑的参数，再打印');
 }
});
const poly=(p,fill,stroke,dash='')=>`<polygon points="${p.map(v=>v.join(',')).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="1.8" ${dash?`stroke-dasharray="${dash}"`:''}/>`;
const line=(a,b,c='#becbd8',dash='',width=1)=>`<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${c}" stroke-width="${width}" ${dash?`stroke-dasharray="${dash}"`:''}/>`;
const text=(p,t,cls='',anchor='middle',color)=>`<text x="${p[0]}" y="${p[1]}" text-anchor="${anchor}" class="${cls}" ${color?`style="fill:${color}"`:''}>${escapeText(t)}</text>`;
function initSvg(svg){const W=svg.clientWidth||500,H=svg.clientHeight||370;svg.setAttribute('viewBox',`0 0 ${W} ${H}`);return {svg,W,H};}
function fit(points,W,H,pad=48,reserveX=0,reserveY=0){
 // Keep an equal X/Y scale, with enough drawing space even for a phone-sized overview.
 const margin=Math.min(pad,Math.min(W,H)*.13);
 const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);let loX=Math.min(...xs),hiX=Math.max(...xs),loY=Math.min(...ys),hiY=Math.max(...ys);const sx=hiX-loX||1,sy=hiY-loY||1,s=Math.min((W-2*Math.max(margin,reserveX))/sx,(H-2*Math.max(margin,reserveY))/sy);const cx=(loX+hiX)/2,cy=(loY+hiY)/2;return {p:q=>[W/2+(q[0]-cx)*s,H/2-(q[1]-cy)*s],s,loX,hiX,loY,hiY};}
function tickStep(minimum){
 const magnitude=10**Math.floor(Math.log10(minimum));
 return [1,2,5,10].map(v=>v*magnitude).find(v=>v>=minimum);
}
function grid(t,W,H,xlabel,ylabel,labels=true){
 let out='';
 const loX=(26-W/2)/t.s+(t.hiX+t.loX)/2,hiX=(W-18-W/2)/t.s+(t.hiX+t.loX)/2;
 const loY=(H/2-(H-34))/t.s+(t.hiY+t.loY)/2,hiY=(H/2-34)/t.s+(t.hiY+t.loY)/2;
 const extent=Math.max(Math.abs(loX),Math.abs(hiX),Math.abs(loY),Math.abs(hiY));
 const minimum=Math.max(52/t.s,Math.max(t.hiX-t.loX,t.hiY-t.loY)/5,extent*Number.EPSILON*4);
 const roughStep=tickStep(minimum),precision=step=>Math.min(12,Math.max(0,-Math.floor(Math.log10(step))));
 const longest=Math.max(...[loX,hiX,loY,hiY].map(v=>fmt(v,precision(roughStep)).length));
 const step=tickStep(Math.max(minimum,(longest*6.5+12)/t.s));
 const tick=index=>fmt(index===0?0:index*step,precision(step));
 for(let i=Math.ceil(loX/step);i<=Math.floor(hiX/step);i++){
  const x=t.p([i*step,0])[0];
  out+=line([x,28],[x,H-34],i===0?'#bdcbd6':'#eef2f5')+(labels?text([x,H-20],tick(i),'tick'):'');
 }
 for(let i=Math.ceil(loY/step);i<=Math.floor(hiY/step);i++){
  const y=t.p([0,i*step])[1];
  out+=line([26,y],[W-18,y],i===0?'#bdcbd6':'#eef2f5')+(labels?text([24,y-4],tick(i),'tick','start'):'');
 }
 return labels?out+text([W-12,H-4],xlabel,'','end')+text([12,14],ylabel,'','start'):out;
}
// Keep screen labels legible without changing the coordinates or the shared scale of the plots.
function plotLabel(origin,position,value,color,priority,anchor='middle',style='annot',leader=false){
 return '<g class="plot-callout" data-origin="'+origin.join(' ')+'" data-priority="'+priority+'">'+
  (leader?line(origin,origin,color,'2 3'):'')+text(position,value,style,anchor,color)+'</g>';
}
function placePlotLabels(svg){
 const frame=svg.getBoundingClientRect();
 if(!frame.width||!frame.height)return;
 const {width,height}=svg.viewBox.baseVal;
 const unitsX=width/frame.width,unitsY=height/frame.height;
 const occupied=[],labels=[];
 for(const node of svg.querySelectorAll('text')){
  const rect=node.getBoundingClientRect();
  const box={x:(rect.left-frame.left)*unitsX,y:(rect.top-frame.top)*unitsY,w:rect.width*unitsX,h:rect.height*unitsY};
  const group=node.parentElement;
  if(group.classList.contains('plot-callout'))labels.push({box,node,group,priority:Number(group.dataset.priority)});
  else occupied.push(box);
 }
 labels.sort((a,b)=>a.priority-b.priority);
 const clear=box=>occupied.every(b=>box.x+box.w+3<b.x||b.x+b.w+3<box.x||box.y+box.h+2<b.y||b.y+b.h+2<box.y);
 for(const {box,node,group} of labels){
  const [ox,oy]=group.dataset.origin.split(' ').map(Number);
  const candidate=(dx,dy)=>({...box,x:Math.max(3,Math.min(width-box.w-3,box.x+dx)),y:Math.max(3,Math.min(height-box.h-3,box.y+dy))});
  let chosen=candidate(0,0);
  if(!clear(chosen)){
   // Prefer a short leader on the original side of the measured feature.
   const sx=box.x+box.w/2<ox?-1:1,sy=box.y+box.h/2<oy?-1:1;
   search:for(let d=17;d<=Math.max(width,height);d+=17){
    for(const [x,y] of [[0,sy],[sx,0],[sx*.7,sy*.7],[-sx,0],[0,-sy],[-sx*.7,sy*.7],[sx*.7,-sy*.7],[-sx*.7,-sy*.7]]){
     const next=candidate(d*x,d*y);
     if(clear(next)){chosen=next;break search;}
    }
   }
   if(!clear(chosen)&&Math.min(width,height)<200){
    // The eight radial directions can miss narrow gaps between labels on small diagrams.
    let bestDistance=Infinity;
    for(let y=3;y<=height-box.h-3;y+=5)for(let x=3;x<=width-box.w-3;x+=5){
     const distance=(x-box.x)**2+(y-box.y)**2;
     const next={...box,x,y};
     if(distance<bestDistance&&clear(next)){chosen=next;bestDistance=distance;}
    }
   }
  }
  const dx=chosen.x-box.x,dy=chosen.y-box.y,moved=Math.abs(dx)+Math.abs(dy)>.5;
  if(moved)node.setAttribute('transform','translate('+dx+' '+dy+')');
  occupied.push(chosen);
  const endX=Math.max(chosen.x,Math.min(chosen.x+chosen.w,ox)),endY=Math.max(chosen.y,Math.min(chosen.y+chosen.h,oy));
  if(Math.hypot(endX-ox,endY-oy)<4)continue;
  let leader=group.querySelector('line');
  if(!leader&&moved){
   group.insertAdjacentHTML('afterbegin',line([ox,oy],[endX,endY],node.style.fill||'#718394','2 3'));
  }else if(leader){leader.setAttribute('x2',endX);leader.setAttribute('y2',endY);}
 }
}
function mark(p,c,r=3){return `<circle cx="${p[0]}" cy="${p[1]}" r="${r}" fill="white" stroke="${c}" stroke-width="1.8"/>`;}
function combinedFrames(r){
 const o=combinedOptions,stereo=isStereo(),frames=[];
 const measureCamera=o.mode==='camera'&&(!stereo||o.eye!=='both')&&o.cameraDimensions;
 const measureProjector=o.mode==='projector'&&o.projectorDimensions;
 if(o.mode!=='projector'){
  if(!stereo||o.eye!=='right')frames.push({key:'camera',name:stereo?'左相机':'2D 相机',frame:r.active,full:r.camera,roi:state.roi,
   stroke:'#007aff',ink:'#0069d5',dash:'#6b9ad1',dimensions:measureCamera});
  if(stereo&&o.eye!=='left')frames.push({key:'camera2',name:'右相机',frame:r.active2,full:r.camera2,roi:state.roi2,
   stroke:'#af52de',ink:'#9141b9',dash:'#a78bbf',dimensions:measureCamera});
 }
 if(o.mode!=='camera')frames.push({key:'projector',name:'光机',frame:r.projector,stroke:'#ff9500',ink:'#ad5a04',dimensions:measureProjector});
 return frames;
}
function combinedTitle(){
 const o=combinedOptions;
 if(o.mode==='projector')return '光机视野';
 const camera=isStereo()?({both:'双相机',left:'左相机',right:'右相机'})[o.eye]:'2D 相机';
 return camera+(o.mode==='both'?'与光机':'')+'视野';
}
function refreshCombinedView(){
 if(result)drawCombinedFootprint($('combinedFootprint'));
}
function canAlignCombinedBases(){
 const frames=result?combinedFrames(result):[];
 if(frames.length!==1)return false;
 const q=FOV.frameDimensions(frames[0].frame);
 return q.kind==='梯形'&&q.sideParallel;
}
function dimensionArrow(a,b,color){
 const l=Math.hypot(b[0]-a[0],b[1]-a[1]);
 if(l<.5)return '';
 const u=(b[0]-a[0])/l,v=(b[1]-a[1])/l,h=Math.min(4,l/3);
 let s=line(a,b,color);
 for(const [p,k] of [[a,h],[b,-h]]){
  for(const sign of [-.55,.55])s+=line(p,[p[0]+k*(u-v*sign),p[1]+k*(v+u*sign)],color);
 }
 return s;
}
function drawFrameDimensions(device,q,t){
 const {frame,ink,key}=device,o=combinedOptions;
 const points=frame.points.map(t.p);
 const mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
 const label=(m,at,offset,priority=1,markup='',anchor='middle')=>{
  const name=m.name;
  const point=[at[0]+offset[0],at[1]+offset[1]+4];
  return `<g data-measure="${name}" data-value="${m.value}">`+markup+
   plotLabel(at,point,`${name} ${fmt(m.value)}`,ink,priority,anchor,'annot',anchor!=='middle')+'</g>';
 };
 let out='';
 if(o.edges)for(const m of q.edges){
  const [a,b]=m.segment.map(t.p),dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy)||1;
  const left=m.name==='左边',right=m.name==='右边';
  if(q.horizontalBases&&((left&&o.totalHeight)||(right&&o.splitHeight&&q.middle))){
   // Put the leg value beyond the height arrow and lead back to the measured edge.
   const outer=(left?Math.min:Math.max)(...points.map(p=>p[0]))+(left?-18:18);
   const fraction=left ? .33 : .5;
   const point=[a[0]+fraction*dx,a[1]+fraction*dy];
   out+=label(m,point,[outer-point[0],0],1,'',left?'end':'start');
  }else{
   out+=label(m,mid(a,b),[-dy/l*36,dx/l*12]);
  }
 }
 if(o.section&&q.middle){
  const [a,b]=q.middle.segment.map(t.p);
  const vertical=Math.abs(a[1]-b[1])>Math.abs(a[0]-b[0]);
  out+=label(q.middle,mid(a,b),vertical?[0,o.axes?-18:0]:[0,-12],2,line(a,b,ink,'4 3',1.2)+mark(a,ink,2)+mark(b,ink,2));
 }
 if(q.heights.length&&(o.splitHeight||o.totalHeight)){
  const [a,b]=q.heights[q.heights.length-1].segment.map(t.p);
  const l=Math.hypot(b[0]-a[0],b[1]-a[1])||1;
  const vertical=Math.abs(a[1]-b[1])>Math.abs(a[0]-b[0]);
  // Place parallel dimensions on opposite sides, keeping each distance perpendicular to the bases.
  const nx=(b[1]-a[1])/l,ny=(a[0]-b[0])/l;
  const splitSign=(vertical?nx:-ny)>=0?1:-1;
  for(const m of q.heights){
   const total=m.name==='总高';
   if(total?!o.totalHeight:!o.splitHeight)continue;
   const sign=total?-splitSign:splitSign,ux=nx*sign,uy=ny*sign;
   const project=p=>p[0]*ux+p[1]*uy;
   const level=Math.max(...points.map(project))+(vertical?10:29);
   const ends=m.segment.map(t.p),bar=ends.map(p=>[p[0]+(level-project(p))*ux,p[1]+(level-project(p))*uy]);
   let drawing=dimensionArrow(...bar,ink);
   ends.forEach((p,i)=>{
    // Begin the witness line at the closest corner or at the optical-axis section.
    const candidates=q.middle?[...points,...q.middle.segment.map(t.p)]:points;
    const start=candidates.filter(c=>Math.abs((p[0]-c[0])*uy-(p[1]-c[1])*ux)<.1)
     .sort((x,y)=>project(y)-project(x))[0]||p;
    drawing+=line(start,[bar[i][0]+ux*3,bar[i][1]+uy*3],ink,'2 2',.8);
   });
   out+=label(m,mid(...bar),[ux*35,uy*11],2,drawing);
  }
 }
 return out?`<g class="frame-dimensions" data-device="${key}" pointer-events="none">${out}</g>`:'';
}
function frameMeasures(q){
 if(q.horizontalBases)return [['上底',q.upper],['光轴处横宽',q.middle],['下底',q.lower],['高 · 底边间距',q.high]];
 if(q.sideParallel)return [['左 · 侧边实长',q.left],['中 · 光轴竖长',q.middle],['右 · 侧边实长',q.right],['高 · 侧边间距',q.high]];
 return [['上边',q.upper],['下边',q.lower],['左边',q.left],['右边',q.right]];
}
function frameNote(d,q){
 let detail='X/Y 包络 '+fmt(q.width)+' × '+fmt(q.height)+' mm';
 if(q.rectangle)detail='X/Y 宽高';
 else if(q.horizontalBases)detail='左 / 右斜边 '+fmt(q.left)+' / '+fmt(q.right)+' mm';
 else if(q.sideParallel)detail='上 / 下斜边 '+fmt(q.upper)+' / '+fmt(q.lower)+' mm';
 return q.kind+' · '+detail+'；面积 '+fmt(d.metrics.area)+' mm²'+(q.kind==='梯形'&&q.middle===null?'。光轴所在截线未穿过画幅。':'');
}
function frameSummary(d){
 const q=FOV.frameDimensions(d);
 const note='<div class="frame-note">'+frameNote(d,q)+'</div>';
 if(q.rectangle)return '<div class="rect-size">'+fmt(q.width)+' × '+fmt(q.height)+' <small>mm</small></div>'+note;
 const cells=frameMeasures(q).map(([label,value])=>'<div class="measure-cell"><span>'+label+'</span><strong>'+fmt(value)+' <small>mm</small></strong></div>');
 return '<div class="measure-grid">'+cells.join('')+'</div>'+note;
}
function segmentDraw(segment,t,color,dash=''){
 if(!segment)return '';
 const a=t.p(segment[0]),b=t.p(segment[1]);
 return line(a,b,color,dash,1.2)+mark(a,color,2)+mark(b,color,2);
}
let selectedRegionId=null;
const edgeLetter=i=>String.fromCharCode(65+i);
function regionMeasureText(r){return r.edges.map((e,i)=>edgeLetter(i)+' '+fmt(e.length)).join(' / ');}
function syncRegionChoice(){
 const all=result?result.regions.camera:[];
 const select=$('regionChoice');
 if(!all.some(r=>r.id===selectedRegionId))selectedRegionId=all[0]?.id||null;
 select.innerHTML=all.map(r=>'<option value="'+r.id+'">'+r.id+' · '+regionTitle(r)+' · '+r.location+' · '+r.kind+'</option>').join('');
 select.disabled=!all.length;select.value=selectedRegionId||'';
 updateRegionHighlight();
}
function noRegionMessage(){
 if(!result)return '当前参数无效，无法判断投影覆盖。';
 return Object.values(result.clearance).every(c=>c.covered)?'当前所有相机 ROI 均已被光机覆盖。':'存在微小溢出，请查看四角余量。';
}
function updateRegionHighlight(){
 const all=result?result.regions.camera:[];
 const selected=all.find(r=>r.id===selectedRegionId);
 $('regionChoiceInfo').textContent=selected?'当前 '+selected.id+'；A、B、C…按该分区边界依次标注，每条均为实长。':noRegionMessage();
 document.querySelectorAll('#overlapOutput tr[data-region]').forEach(row=>row.classList.toggle('selected-region',row.dataset.region===selectedRegionId));
 $('regionChoice').dispatchEvent(new Event('readingschange'));
}
function selectRegion(id){
 selectedRegionId=id;$('regionChoice').value=id;updateRegionHighlight();drawFootprint();
}
function missingTextRows(){
 if(!result)return [];
 return result.regions.camera.flatMap(r=>[
  r.id+' '+regionTitle(r)+' · '+r.location+' · '+r.kind+'；X/Y 跨度 '+fmt(r.metrics.width)+' × '+fmt(r.metrics.height)+' mm',
  '各边实长：'+regionMeasureText(r)+' mm'
 ]);
}
function overlapSummary(){
 const q=FOV.overlapDimensions(result.overlap);
 if(q.trapezoid)return '<div class="measure-grid overlap-measures">'+q.values.map(v=>'<div class="measure-cell"><span>'+v.label+'</span><strong>'+fmt(v.value)+' <small>mm</small></strong></div>').join('')+'</div><div class="frame-note">梯形 · 长度为两条平行边之间的垂直距离。</div>';
 return '<div class="rect-size">'+fmt(q.metrics.width)+' × '+fmt(q.metrics.height)+' <small>mm</small></div><div class="frame-note">'+q.kind+(q.kind!=='矩形'&&q.kind!=='无重合'?' · X/Y 外包络':'')+'</div>';
}
function overlapTextRows(){
 const q=FOV.overlapDimensions(result.overlap);
 return q.trapezoid?['重合视野 · 梯形：'+q.values.map(v=>v.label+' '+fmt(v.value)).join(' / ')+' mm','长度为两条平行边间的垂距。']:['重合视野 · '+q.kind+'：'+fmt(q.metrics.width)+' × '+fmt(q.metrics.height)+' mm'+(q.kind==='矩形'?'':'（X/Y 外包络）')];
}
function missingSummary(){
 const all=result.regions.camera;
 if(!all.length)return '';
 return '<div class="cutout-title">2D 相机未覆盖区域 · 各边实长</div><div class="cutout-table"><table><thead><tr><th>选择分区</th><th>形状</th><th>各边长度 (mm)</th></tr></thead><tbody>'+
  all.map(r=>'<tr data-type="'+r.type+'" data-region="'+r.id+'"><td><button type="button" data-select-region="'+r.id+'">'+r.id+' · '+regionTitle(r)+' · '+r.location+'</button></td><td>'+r.kind+'</td><td class="region-measures">'+regionMeasureText(r)+'</td></tr>').join('')+
  '</tbody></table></div><div class="frame-note">点图中未覆盖区域或在分区列表选择，可查看 A、B、C… 对应边；长度按实际端点距离计算，包含斜边。T/C 为相机未被光机覆盖的部分；双目时 L/R 区分左右相机，各相机内的分区互不重叠。</div>';
}
function drawRegionEdges(regions,t,W,H){
 const r=regions.find(r=>r.id===selectedRegionId);if(!r)return '';
 const color=r.type==='camera'?'#a84e3b':'#a56f15';
 const description=r.id+' · '+regionTitle(r)+' · '+r.kind;
 const bounds=result.metrics.bounds;
 const tiny=result.overlap.length&&Math.min(result.metrics.width,result.metrics.height)*t.s<25;
 let out='<g class="region-edge-labels" data-selected-region="'+r.id+'"><title>'+escapeText(description)+'</title>'+poly(r.points.map(t.p),'none',color);
 r.edges.forEach((e,i)=>{
  const mid=t.p(e.mid),dx=e.v[1]/e.length,dy=e.v[0]/e.length;
  const label=[Math.max(20,Math.min(W-20,mid[0]+dx*18)),Math.max(23,Math.min(H-30,mid[1]+dy*18))+4];
  // Keep the letter itself out of a very narrow common area.
  if(tiny){
   const [left,bottom]=t.p([bounds.xmin,bounds.ymin]),[right,top]=t.p([bounds.xmax,bounds.ymax]);
   if(label[0]>left-9&&label[0]<right+9&&label[1]>top-6&&label[1]<bottom+14){
    if(right-left<25)label[0]=mid[0]<(left+right)/2?left-10:right+10;
    else label[1]=mid[1]<(top+bottom)/2?top-10:bottom+18;
   }
  }
  out+=plotLabel(mid,label,edgeLetter(i),color,1,'middle','annot',true);
  out+=mark(t.p(e.a),color,2);
 });
 return out+'</g>';
}
// Use a quiet outline for the other cutouts. Each remains a clickable SVG target,
// including narrow slivers. Only the selected cutout carries letters on the 3D plot.
function drawRegions(regions,t,probe=false){
 // Put wider, transparent hit strokes behind all real polygons, so thin
 // cutouts can be selected without diverting clicks inside their neighbours.
 const hits=regions.map(r=>'<g class="region-hit" data-region="'+r.id+'"><polygon points="'+
  r.points.map(t.p).map(p=>p.join(',')).join(' ')+'" pointer-events="stroke" fill="none" stroke="transparent" stroke-width="8"/></g>').join('');
 return hits+regions.map(r=>{
  const selected=r.id===selectedRegionId;
  const color=selected?'#a84e3b':'#bd776b',fill=selected?'#c6694c24':'#c6694c12';
  const description=r.id+' · '+regionTitle(r)+' · '+r.location+' · '+r.kind;
  const cls='coverage-region camera-region'+(r.points.length===3?' missing-triangle':'');
  const shape=poly(r.points.map(t.p),fill,color,selected?'':'3 3');
  const hint=probe?' aria-label="'+escapeText(description)+'">':'><title>'+escapeText(description)+'</title>';
  return '<g class="'+cls+'" data-region="'+r.id+'" data-selected="'+selected+'" opacity="'+(selected?1:.75)+'"'+hint+shape+'</g>';
 }).join('');
}
// Use the same calibrated image planes for the probe and for overlap pixel counts.
function imagingDevices(r){
 const devices=[{key:'camera',name:isStereo()?'左相机':'2D 相机',d:{...state.camera,f:r.optical.effectiveF},pos:r.camera.pos,roi:state.roi}];
 if(isStereo())devices.push({key:'camera2',name:'右相机',d:{...r.rightDevice,f:r.optical2.effectiveF},pos:r.camera2.pos,roi:state.roi2});
 devices.push({key:'projector',name:'光机',d:FOV.projectorOptics(state.projector),pos:r.projector.pos});
 return devices;
}

// Keep transient readouts out of the exported SVG. The same live plot moves into
// the native dialog when enlarged, so use its top layer for the overlay as well.
const fieldProbe=(()=>{
 const svg=$('combinedFootprint'),tip=document.createElement('div'),dot=document.createElement('div');
 tip.id='fieldProbe';tip.hidden=true;tip.setAttribute('role','tooltip');
 dot.id='fieldProbePoint';dot.hidden=true;dot.setAttribute('aria-hidden','true');
 tip.innerHTML='<div class="probe-location"><span>X <b></b></span><span>Y <b></b></span><small>mm</small></div>';
 const axes=tip.querySelectorAll('b');
 const rows={};
 for(const key of ['camera','camera2','projector']){
  const row=document.createElement('div');
  row.className='probe-row';row.dataset.device=key;
  row.innerHTML='<i></i><span></span><strong></strong><small></small>';
  tip.append(row);
  rows[key]={row,name:row.querySelector('span'),value:row.querySelector('strong'),unit:row.querySelector('small')};
 }
 let mapping=null,point=null,job=0,enterTimer=0;
 function hide(){
  clearTimeout(enterTimer);enterTimer=0;
  cancelAnimationFrame(job);job=0;point=null;
  tip.hidden=dot.hidden=true;
 }
 function place(host,x,y){
  if(tip.parentElement!==host)host.append(dot,tip);
  tip.hidden=dot.hidden=false;
  dot.style.transform='translate('+x+'px,'+y+'px)';
  const rect=svg.getBoundingClientRect(),gap=16,pad=7;
  const w=tip.offsetWidth,h=tip.offsetHeight;
  const left=Math.max(pad,rect.left+4),right=Math.min(innerWidth-pad,rect.right-4);
  const top=Math.max(pad,rect.top+4),bottom=Math.min(innerHeight-pad,rect.bottom-4);
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi));
  // Prefer an empty side of the plot. On narrow panels place it above/below instead.
  const side=x+gap+w<=right?1:x-gap-w>=left?-1:0;
  let tx=side>0?x+gap:side<0?x-gap-w:x-w/2;
  const gapY=Math.max(gap,Math.min(36,Math.max(bottom-y,y-top)-h));
  let ty=y+gapY;
  if(ty+h>bottom)ty=y-gapY-h;
  if(side)ty=clamp(ty,top,bottom-h);
  else {
   tx=clamp(tx,left,right-w);
   if(ty<top)ty=y<innerHeight/2?y+gap:y-gap-h;
  }
  tx=clamp(tx,pad,innerWidth-pad-w);ty=clamp(ty,pad,innerHeight-pad-h);
  tip.style.transform='translate('+Math.round(tx)+'px,'+Math.round(ty)+'px)';
 }
 function show(){
  job=0;
  if(!mapping||!point||!result||!combinedOptions.probe||$('combinedDisplayMenu')?.hidden===false)return hide();
  const [x,y]=point,ctm=svg.getScreenCTM();
  if(!ctm||!svg.clientWidth||!svg.clientHeight)return hide();
  const p=new DOMPoint(x,y).matrixTransform(ctm.inverse());
  const {origin,scale,rotate,devices,z}=mapping;
  const a=(p.x-origin[0])/scale,b=(origin[1]-p.y)/scale;
  const xy=rotate?[b,-a]:[a,b];
  if(!xy.every(Number.isFinite))return hide();
  axes.forEach((node,i)=>node.textContent=(Math.abs(xy[i])<.005?0:xy[i]).toFixed(2));
  for(const device of devices){
   const {field,inside,inROI}=FOV.fieldAt(device.d,device.pos,z,xy,device.roi);
   const {row,value,unit}=rows[device.key];
   value.textContent=inside?field.toFixed(3):'视野外';
   unit.textContent=inside?(inROI?'视场':'ROI 外'):'';
   row.classList.toggle('outside',!inside);
   row.classList.toggle('cropped',inside&&!inROI);
  }
  place(svg.closest('dialog')||document.body,x,y);
 }
 function schedule(){if(!job&&!enterTimer)job=requestAnimationFrame(show);}
 function track(event){
  if(event.pointerType==='touch'||!mapping||event.buttons)return hide();
  // Suppress flashes while crossing the plot on the way to another control.
  if(!point)enterTimer=setTimeout(()=>{enterTimer=0;schedule();},140);
  point=[event.clientX,event.clientY];schedule();
 }
 svg.addEventListener('pointerenter',track);
 svg.addEventListener('pointermove',track);
 for(const type of ['pointerleave','pointercancel'])svg.addEventListener(type,hide);
 window.addEventListener('blur',hide);
 document.addEventListener('scroll',hide,true);
 document.addEventListener('visibilitychange',hide);
 document.addEventListener('keydown',e=>{if(e.key==='Escape')hide();});
 return function setMapping(base,rotate){
  const enabled=!!base&&combinedOptions.probe;
  svg.classList.toggle('probe-enabled',enabled);
  if(!enabled){mapping=null;hide();return;}
  const devices=imagingDevices(result);
  mapping={origin:base.p([0,0]),scale:base.s,rotate,z:currentPlane.z,devices};
  rows.camera2.row.hidden=!isStereo();
  for(const d of devices)rows[d.key].name.textContent=d.name;
  if(point)schedule();
 };
})();

function drawFootprint(){
 if(!result){
  fieldProbe(null);
  $('combinedFootprint').replaceChildren();
  $('footprint').replaceChildren();
  syncRegionChoice();
  return;
 }
 drawCombinedFootprint($('combinedFootprint'));
 drawOverlapFootprint($('footprint'));
}
// Rotate the plot and its dimensions together. The optical solution stays in the original X/Y frame.
function combinedDrawing(){
 const o=combinedOptions,frames=combinedFrames(result),device=frames.length===1?frames[0]:null;
 let q=device&&FOV.frameAnnotations(device.frame);
 const measured=!!(device?.dimensions&&(o.edges||o.section&&q.middle||o.splitHeight&&q.heights.length>1||o.totalHeight&&q.heights.length));
 // Display orientation is independent of dimension visibility.
 const rotate=!!(o.horizontal&&q?.kind==='梯形'&&!q.horizontalBases);
 const orient=rotate?p=>[-p[1],p[0]]:p=>p;
 if(rotate){
  const rotatedFrame=original=>{
   // Start at the new lower left so edge names follow the on-screen orientation.
   const p=original.points.map(orient),points=[p[3],p[0],p[1],p[2]];
   return {...original,points,axisHit:orient(original.axisHit),metrics:FOV.metrics(points)};
  };
  device.frame=rotatedFrame(device.frame);
  if(device.full&&!device.full.unbounded)device.full=rotatedFrame(device.full);
  q=FOV.frameAnnotations(device.frame);
 }
 return {frames,device,q,measured,rotate,orient};
}
function drawCombinedFootprint(svg){
 const {W:width,H:height}=initSvg(svg),o=combinedOptions,r=result;
 const {frames,device,q,measured,rotate,orient}=combinedDrawing();
 const compact=measured&&(width<210||height<145);
 // In short landscape windows, scale the whole drawing instead of stacking the eight dimensions.
 const scale=compact?Math.max(1,210/width,119/height):1,W=width*scale,H=height*scale;
 if(scale>1)svg.setAttribute('viewBox',`0 0 ${W} ${H}`);
 // Fit only the selected devices, at one scale for all three working distances.
 const points=workPlanes.flatMap(({result})=>combinedFrames(result).flatMap(d=>
  o.sensor&&d.full?[...d.frame.points,...d.full.points]:d.frame.points));
 const base=fit(points.map(orient),W,H,60,measured?Math.min(84,W*.23):0,measured?Math.min(72,H*.23):0);
 let out=o.grid?grid(base,W,H,rotate?'−Y (mm)':'X (mm)',rotate?'X (mm)':'Y (mm)',!compact):'';
 if(measured&&(!o.grid||compact))out+=text([8,14],'mm','tick','start');
 for(const d of [...frames].sort((a,b)=>Number(!!a.full)-Number(!!b.full))){
  out+=`<g class="combined-frame" data-device="${d.key}">`;
  if(o.sensor&&d.full&&!d.full.unbounded)out+=poly(d.full.points.map(base.p),'none',d.dash,'5 4');
  out+=poly(d.frame.points.map(base.p),d.stroke+'1a',d.stroke)+'</g>';
 }
 const oneEye=isStereo()&&o.eye!=='both',overlay=o.mode==='both';
 const regions=overlay&&o.regions?r.regions.camera.filter(a=>!oneEye||a.id.startsWith(o.eye==='left'?'L':'R')):[];
 if(regions.length)out+=drawRegions(regions,base,o.probe);
 if(overlay&&o.overlap&&!oneEye&&r.overlap.length)out+=poly(r.overlap.map(base.p),'#00a68a38','#00a68a');
 if(o.axes){
  const xs=frames.map(d=>base.p(d.frame.axisHit)[0]);
  const top=Math.min(...frames.flatMap(d=>d.frame.points.map(p=>base.p(p)[1])));
  const bottom=Math.max(...frames.flatMap(d=>d.frame.points.map(p=>base.p(p)[1])));
  frames.forEach((d,i)=>{
   const [x,y]=base.p(d.frame.axisHit),c=d.ink;
   out+=line([x-5,y],[x+5,y],c)+line([x,y-5],[x,y+5],c);
   if(compact||x<15||x>W-15||y<20||y>H-20)return;
   const name=(d.name==='2D 相机'?'相机':d.name)+'光轴';
   if(frames.length===1){
    out+=plotLabel([x,y],[x,y+18],name,c,0);
    return;
   }
   // Cameras above, projector below. Fan out the two camera leaders
   // in their actual screen order, even when the two axes have crossed.
   const side=d.key==='projector'?1:-1;
   const space=side<0?y-top:bottom-y;
   const available=side<0?y-32:H-42-y;
   const outer=space+20;
   const dy=outer<Math.min(available,Math.max(68,H*.28))?
    Math.max(40,outer):Math.max(28,Math.min(space*.6,52));
   const dx=side<0&&frames[1]?.key==='camera2'?(xs[0]===xs[1]?(i?1:-1):Math.sign(xs[i]-xs[1-i]))*28:0;
   const point=[Math.min(W-32,Math.max(32,x+dx)),Math.min(H-42,Math.max(33,y+dy*side))+4];
   if(Math.abs(point[1]-y)<11&&Math.abs(point[0]-x)<26)point[1]=y-side*21;
   out+=plotLabel([x,y],point,name,c,0,'middle','annot',true);
  });
 }
 if(measured)out+=drawFrameDimensions(device,q,base);
 svg.setAttribute('aria-label',combinedTitle()+(rotate?'，逆时针旋转 90°':''));
 svg.innerHTML=out;
 placePlotLabels(svg);
 if(svg===$('combinedFootprint'))fieldProbe(base,rotate);
}
// Place the heading and the value as a single unit. An outside leader
// terminates at the actual visible overlap, not at the ROI bounding box.
function overlapCallout(r,q,t,W,H,compact){
 const [cx,cy]=t.p(r.metrics.center),{width,height}=r.metrics;
 const value=q.trapezoid?'长度 '+fmt(q.values[2].value)+' mm':
  fmt(width)+' × '+fmt(height)+' mm'+(q.kind==='矩形'?'':' · 包络');
 const color='#007d6c',space=Math.max(115,value.length*7);
 const centerFits=width*t.s>=space&&height*t.s>=(compact?30:52);
 const title=(currentPlane.key==='near'?'近端':currentPlane.key==='far'?'远端':'3D ')+'重合视野'+(q.trapezoid?' · 梯形':'');
 let x=cx,y=cy,origin=[x,y];
 if(!centerFits){
  // Prefer a free strip above/below the shape. For tall slivers, put
  // the callout in the wider of the two side margins instead.
  const points=r.overlap.map(t.p),xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
  const above=top>=H-bottom-15;
  const vertical=(above?top:H-bottom)>=64||Math.max(left,W-right)<space+14;
  const side=vertical?(above?-1:1):(left>W-right?-1:1);
  const axis=vertical?0:1,segment=FOV.sliceSegment(r.overlap,r.metrics.center[axis],axis);
  if(segment)origin=t.p(segment[vertical?(side<0?1:0):(side<0?0:1)]);
  if(vertical)y=side<0?Math.max(34,top-51):Math.min(H-48,bottom+51);
  else x=side<0?Math.max(space/2+5,left-space/2-20):Math.min(W-space/2-5,right+space/2+20);
 }
 const heading=compact?'':'<tspan x="'+x+'" dy="0">'+escapeText(title)+'</tspan>';
 return '<g class="plot-callout overlap-size" data-origin="'+origin.join(' ')+'" data-priority="0">'+
  (centerFits?'':line(origin,origin,color,'2 3'))+
  '<text text-anchor="middle" x="'+x+'" y="'+(y+(compact?4:-6))+'" class="annot" style="fill:'+color+'">'+heading+
  '<tspan x="'+x+'" dy="'+(compact?0:19)+'" style="font-size:'+(compact?11:12)+'px">'+escapeText(value)+'</tspan></text></g>';
}
function drawOverlapFootprint(svg){
 const single=initSvg(svg),r=result;
 const overlapPoints=workPlanes.flatMap(({result:frame})=>[...frame.active.points,...(frame.active2?.points||[])]);
 const W=single.W,H=single.H,st=fit(overlapPoints,W,H,78),compact=W<210||H<145;
 let out=grid(st,W,H,'X (mm)','Y (mm)',!compact);
 out+=poly(r.active.points.map(st.p),'none','#6b9ad1','5 4');if(isStereo())out+=poly(r.active2.points.map(st.p),'none','#a78bbf','5 4');
 out+=drawRegions(r.regions.camera,st);
 if(r.overlap.length){
  out+=poly(r.overlap.map(st.p),'#13917d44','#00a68a');
  const q=FOV.overlapDimensions(r.overlap);
  if(Math.min(r.metrics.width,r.metrics.height)*st.s>8){
   for(const v of r.overlap)out+=mark(st.p(v),'#00a68a',2.5);
  }
  out+=overlapCallout(r,q,st,W,H,compact);
  if(q.trapezoid){
   q.sideSegments.forEach((segment,i)=>{
    const p=st.p([(segment[0][0]+segment[1][0])/2,(segment[0][1]+segment[1][1])/2]);
    const label=q.values[i].label+' '+fmt(q.values[i].value)+' mm';
    let point,anchor;
    if(q.vertical){
     const outside=i===0?p[0]>125:W-p[0]>125;
     point=[p[0]+(i===0?(outside?-12:9):(outside?12:-9)),p[1]+(W<620?(i===0?-38:42):-18)];
     anchor=i===0?(outside?'end':'start'):(outside?'start':'end');
    }else{point=[p[0],p[1]+(i===0?-16:20)];anchor='middle';}
    out+=plotLabel(p,point,label,'#00a68a',0,anchor);
   });
  }
 }else out+=plotLabel([W/2,H/2],[W/2,Math.max(28,H*.18)],'当前平面没有重合视野','#52677c',0);
 out+=drawRegionEdges(r.regions.camera,st,W,H);
 single.svg.innerHTML=out;
 placePlotLabels(single.svg);
}
function depthSectionSegment(points,z){
 const segment=FOV.sliceSegment(points,0,1);
 return segment?.map(([x])=>[x,z])||null;
}
function sectionDimension(a,b,color){
 const length=Math.hypot(b[0]-a[0],b[1]-a[1]);
 if(length<1)return '';
 const ux=(b[0]-a[0])/length,uy=(b[1]-a[1])/length,tip=Math.min(6,length/3);
 let out=line(a,b,color);
 for(const [q,sign] of [[a,1],[b,-1]]){
  const base=[q[0]+sign*tip*ux,q[1]+sign*tip*uy];
  out+=line(q,[base[0]-uy*tip*.48,base[1]+ux*tip*.48],color)+line(q,[base[0]+uy*tip*.48,base[1]-ux*tip*.48],color);
 }
 return out;
}
function sectionTilt(origin,axis,radius,color){
 const angle=Math.atan2(axis[0],-axis[2]),degrees=angle*180/Math.PI;
 const normal=[origin[0],origin[1]+radius],tip=[origin[0]+radius*Math.sin(angle),origin[1]+radius*Math.cos(angle)];
 const labelRadius=radius+11,label=[origin[0]+labelRadius*Math.sin(angle/2)+(angle<0?-5:5),origin[1]+labelRadius*Math.cos(angle/2)+4];
 const isVertical=Math.abs(degrees)<.005;
 let out=line(origin,[normal[0],normal[1]+8],'#9caab7','2 3');
 if(!isVertical)out+='<path d="M '+normal.join(' ')+' A '+radius+' '+radius+' 0 0 '+(angle<0?1:0)+' '+tip.join(' ')+'" fill="none" stroke="'+color+'" stroke-width="1.4"/>';
 const prefix=Math.abs(axis[1])>1e-8?'X–Z 投影角 ':'';
 return out+plotLabel(tip,label,prefix+(isVertical?'0':fmt(degrees,1))+'°',color,2,angle<0?'end':'start');
}
function drawDepthSection(depthSections,target){
 const {svg,W,H}=initSvg(target);
 $('layoutCaption').textContent='X–Z 光路截面（Y=0）。实线为截面边界，彩色虚线为光轴投影。标注角为光轴在 X–Z 面的投影与平面法线的夹角；WD 沿相机光轴自镜头前端量取'+(isStereo()?'（左相机）':'')+'。近、远标注为沿轴 WD（mm）。绿色为共同覆盖。';
 const sections=depthSections.filter(section=>section.result);
 if(!sections.length){svg.innerHTML='';return;}
 const near=sections[0],far=sections[sections.length-1];
 const nominal=sections.find(section=>section.key==='middle');
 const selected=sections.find(section=>section.active)||nominal;
 const r=far.result,farZ=far.z,side=q=>[q[0],q[2]];
 const devices=[
  {full:r.camera,roi:r.active,name:isStereo()?'左相机':'相机光心',color:'#007aff',fill:'#007aff12'},
  {full:r.projector,roi:r.projector,name:'光机',color:'#bd6c0d',fill:'#ff950014'},
  ...(isStereo()?[{full:r.camera2,roi:r.active2,name:'右相机',color:'#af52de',fill:'#af52de12'}]:[])
 ].map(device=>({
  ...device,origin:side(device.full.pos),fullEnds:depthSectionSegment(device.full.unbounded?device.roi.points:device.full.points,farZ),
  roiEnds:depthSectionSegment(device.roi.points,farZ),axisEnd:[device.full.axisHit[0],farZ]
 }));
 const cameraFront=r.camera.pos.map((v,i)=>v+r.camera.basis.axis[i]*r.optical.originOffset);
 const condensed=H<198&&W<500&&!svg.closest('.expanded-plot');
 // Reserve only the space actually needed by the plane names at this plot's font size.
 const planeNames=sections.map(section=>section.key==='middle'?'名义':(section.key==='near'?'近 ':'远 ')+displayNumber(section.wd));
 const measure=document.createElementNS(svg.namespaceURI,'text');
 measure.setAttribute('visibility','hidden');
 svg.append(measure);
 let lineHeight=17;
 // Measure the active style so changing planes does not move the optical layout.
 measure.setAttribute('class','annot');
 const labelWidths=planeNames.map(name=>{
  measure.textContent=name;
  lineHeight=Math.max(lineHeight,Math.ceil(measure.getBBox().height)+3);
  return measure.getComputedTextLength();
 });
 measure.remove();
 const planeLineGap=4,labelGap=3;
 const left=Math.min(Math.max(...labelWidths)+planeLineGap+labelGap+4,W*.39),right=Math.min(43,W*.14);
 const plotWidth=W-left-right;
 const framePoints=devices.flatMap(device=>[device.origin,device.axisEnd,...(device.fullEnds||[])]);
 const inset=condensed?Math.min(17,H*.17):0;
 const t=fit([...framePoints,side(cameraFront)],plotWidth,H-inset*2,Math.min(W<350?26:54,plotWidth*.24,H*.22));
 const p=q=>{const qPlot=t.p(q);return [qPlot[0]+left,qPlot[1]+inset];};
 // Dimension extensions follow the visible ray envelope, including when the dialog is much wider than the cone.
 const planeStart=Math.max(4,p([t.loX,farZ])[0]-planeLineGap);
 const dimX=Math.min(W-12,p([t.hiX,farZ])[0]+34);
 const selectedY=p([0,selected.z])[1],farY=p([0,farZ])[1],nominalY=p([0,nominal.z])[1];
 const neutral='#92a1af',dark='#52677c',green='#008b72',overlap=depthSectionSegment(selected.result.overlap,selected.z);
 const footprints=[[isStereo()?'左相机':'相机',selected.result.active],['光机',selected.result.projector]];
 if(isStereo())footprints.push(['右相机',selected.result.active2]);
 const missed=footprints.filter(([,frame])=>!depthSectionSegment(frame.points,selected.z)).map(([name])=>name);
 const sectionNote=missed.length?'Y=0 截面未穿过'+missed.join('、')+'视野':
  !overlap&&selected.result.metrics.area>0?'Y=0 截面未穿过共同视野':'';
 if(sectionNote)$('layoutCaption').textContent+=' '+sectionNote+'。';
 let out='<g class="section-planes">';
 for(const section of sections.filter(section=>section!==selected).concat(selected)){
  const y=p([0,section.z])[1],active=section===selected;
  out+='<g data-work-plane="'+section.key+'" data-active="'+active+'">'+line([planeStart,y],[dimX-5,y],active?green:neutral,active?'':'4 4',active?1.4:1)+'</g>';
 }
 out+='</g><g class="section-cones">';
 for(const device of devices)if(device.fullEnds)out+=poly([device.origin,...device.fullEnds].map(p),device.fill,'none');
 // Each participating cone is triangular in Y=0. Clip their intersection to the working depth interval.
 const wedges=devices.map(device=>device.roiEnds?[device.origin,...device.roiEnds]:[]);
 if(wedges.every(wedge=>wedge.length)&&near.z>farZ){
  const strip=[[t.loX,farZ],[t.hiX,farZ],[t.hiX,near.z],[t.loX,near.z]];
  const common=wedges.reduce((area,wedge)=>FOV.intersect(area,wedge),strip);
  if(common.length)out+=poly(common.map(p),'#00a68a32','none');
 }
 for(const device of devices){
  const origin=p(device.origin);
  for(const ray of device.fullEnds||[])out+=line(origin,p(ray),device.color,'',1.45);
  if(device.roi!==device.full)for(const ray of device.roiEnds||[]){
   if(!device.fullEnds?.some(full=>Math.abs(full[0]-ray[0])<1e-7))out+=line(origin,p(ray),device.color,'2 3',1);
  }
  out+=line(origin,p(device.axisEnd),device.color,'6 4',1.3);
 }
 if(overlap){
  const [a,b]=overlap.map(p),width=overlap[1][0]-overlap[0][0];
  if(width>1e-8){
   const x=(a[0]+b[0])/2;
   const name={near:'近端',middle:'名义',far:'远端'}[selected.key];
   svg.dataset.sectionWidth=String(width);
   svg.dataset.sectionLabel=name+'共同宽 '+fmt(width)+' mm';
   out+=line(a,b,green,'',3);
   if(W>=500||svg.closest('.expanded-plot')){
    const shift=selectedY+45>H||farY-selectedY>=19?-22:24;
    out+=plotLabel([x,selectedY],[x,selectedY+shift],svg.dataset.sectionLabel,green,1,'middle','annot',true);
   }
  }
 }
 out+='</g><g class="section-installation">';
 const origins=devices.map(device=>p(device.origin)),labelY=Math.min(...origins.map(origin=>origin[1]))-11;
 const baselines=isStereo()?[[0,1,'左 B',r.baselines.left],[1,2,'右 B',r.baselines.right]]:[[0,1,'B',r.baseline]];
 if(condensed){
  // In very short cards reserve a separate row each for the tilt angles
  // and the baselines. The expanded view and exports keep the full dimensions.
  const label='B '+(isStereo()?'左 '+displayNumber(r.baselines.left)+'   右 '+displayNumber(r.baselines.right):displayNumber(r.baseline))+' mm';
  out+=plotLabel([W/2,H-8],[W/2,H-5],label,dark,1,'middle','tick');
  devices.forEach((device,i)=>{
   const axis=device.full.basis.axis,angle=Number((Math.atan2(axis[0],-axis[2])*180/Math.PI).toFixed(1));
   const label=(isStereo()?['左','光','右'][i]:['相机','光机'][i])+' '+angle+'°';
   const x=W*(i+.5)/devices.length;
   out+=mark(origins[i],device.color,3)+plotLabel([x,12],[x,12],label,device.color,1);
  });
 }else{
 for(const [i,j,name,value] of baselines){
  const a=origins[i],b=origins[j],top=Math.min(a[1],b[1]);
  // Leave room above the baseline for its arrowheads and label as the cone fills the compact card.
  const offset=Math.min(isStereo()&&i===1?36:25,top-Math.min(lineHeight+3,top*.68));
  const da=[a[0],a[1]-offset],db=[b[0],b[1]-offset];
  const x=Math.max(62,Math.min(W-62,(da[0]+db[0])/2));
  const y=Math.max(11,Math.min(da[1],db[1])-5);
  out+=line(a,da,neutral,'2 3')+line(b,db,neutral,'2 3')+sectionDimension(da,db,dark);
  out+=plotLabel([(da[0]+db[0])/2,(da[1]+db[1])/2],[x,y],name+' '+fmt(value)+' mm',dark,1);
 }
 devices.forEach((device,i)=>{
  const q=origins[i],anchor=isStereo()?['end','middle','start'][i]:q[0]<=origins[1-i][0]?'end':'start';
  const x=anchor==='middle'?q[0]:anchor==='end'?Math.max(49,q[0]-8):Math.min(W-49,q[0]+8);
  const angleRadius=Math.min(38+i*18,Math.max(14,(farY-q[1])*.68));
  out+=mark(q,device.color,4.3)+plotLabel(q,[x,Math.max(22,labelY)],device.name,device.color,0,anchor);
  out+=sectionTilt(q,device.full.basis.axis,angleRadius,device.color);
 });
 const front=p(side(cameraFront)),frontHeight=cameraFront[2]-nominal.z;
 out+=line([front[0],front[1]],[dimX,front[1]],neutral,'3 4')+line([dimX-6,nominalY],[dimX+3,nominalY],neutral);
 out+=sectionDimension([dimX,front[1]],[dimX,nominalY],dark);
 const dimY=(front[1]+nominalY)/2;
 if(H<150)out+=plotLabel([dimX,dimY],[dimX-2,dimY],'垂距 '+fmt(frontHeight)+' mm',dark,1,'end');
 else out+='<g transform="translate('+(dimX-6)+' '+dimY+') rotate(-90)">'+text([0,0],'名义垂距 '+fmt(frontHeight)+' mm','annot','middle',dark)+'</g>';
 }
 out+='</g><g class="section-plane-labels">';
 const labelYs=sections.map(section=>p([0,section.z])[1]+4);
 for(let i=1;i<labelYs.length;i++)labelYs[i]=Math.max(labelYs[i],labelYs[i-1]+lineHeight);
 for(let i=labelYs.length-1;i>=0;i--)labelYs[i]=Math.min(labelYs[i],i===labelYs.length-1?H-inset-8:labelYs[i+1]-lineHeight);
 sections.forEach((section,i)=>{
  const y=p([0,section.z])[1],labelY=labelYs[i],color=section===selected?green:'#728496';
  const labelEnd=Math.max(4+labelWidths[i],planeStart-labelGap);
  out+=line([planeStart,y],[Math.min(planeStart-1,labelEnd+1),labelY-4],color);
  const fullLabel=escapeText(planeLabel(section));
  out+='<g role="group" aria-label="'+fullLabel+'"><title>'+fullLabel+'</title>'+text([labelEnd,labelY],planeNames[i],section===selected?'annot':'tick','end',color)+'</g>';
 });
 if(sectionNote)out+=plotLabel([W/2,16],[W/2,condensed?32:16],sectionNote,dark,1,'middle','tick');
 svg.innerHTML=out+'</g>';
 placePlotLabels(svg);
}
function drawMonoLayout(target){const {svg,W,H}=initSvg(target);$('layoutCaption').textContent=view==='3d'?'拖动可旋转，点击“空间示意”恢复默认视角。细实线为边界光线，虚线为光轴，两光心间的连线为基线。':'沿 Y 方向投影到 X–Z 的侧视图，全部角点光线均投影显示；不是 Y=0 截面。';if(!result){svg.innerHTML='';return;}const r=result,z=currentPlane.z;
const proj=q=>view==='side'?[q[0],q[2]]:[q[0]*Math.cos(az)-q[1]*Math.sin(az),(q[0]*Math.sin(az)+q[1]*Math.cos(az))*Math.sin(el)+q[2]*Math.cos(el)];
const cameraCone=r.camera.unbounded?r.active:r.camera;
const all=[r.camera.pos,r.projector.pos,...cameraCone.points.map(p=>[...p,z]),...r.projector.points.map(p=>[...p,z])];const t=fit(all.map(proj),W,H,60),p=q=>t.p(proj(q));let out=view==='side'?grid(t,W,H,'X (mm)','Z (mm)'):'';
const planeBounds=FOV.metrics([...cameraCone.points,...r.projector.points]).bounds;
if(view==='side'){out+=line(p([planeBounds.xmin-10,0,z]),p([planeBounds.xmax+10,0,z]),'#aabac8','',2);}else{const b=planeBounds;out+=poly([[b.xmin,b.ymin,z],[b.xmax,b.ymin,z],[b.xmax,b.ymax,z],[b.xmin,b.ymax,z]].map(p),'#f8fafc','#dfe6ee');}
for(const [d,c,fill] of [[r.projector,'#ff9500','#ff950012'],[cameraCone,'#007aff','#007aff0a']]){const corners=d.points.map(v=>[...v,z]);out+=poly(corners.map(p),fill,c);for(let i=0;i<4;i++)out+=line(p(d.pos),p(corners[i]),c,'',1);out+=line(p(d.pos),p([...d.axisHit,z]),c,'5 4',1.4);}
out+=poly(r.active.points.map(v=>p([...v,z])),'#007aff10','#007aff');if(r.overlap.length)out+=poly(r.overlap.map(v=>p([...v,z])),'#00a68a50','#00a68a');out+=line(p(r.camera.pos),p(r.projector.pos),'#5b6b80','3 3',1.5);
const a=p(r.camera.pos),b=p(r.projector.pos),mid=[(a[0]+b[0])/2,(a[1]+b[1])/2];
out+=mark(a,'#007aff',6)+mark(b,'#ff9500',6)
 +plotLabel(a,[a[0]-9,a[1]-14],'相机光心','#007aff',0,'end')
 +plotLabel(b,[b[0]+9,b[1]-14],'光机','#bd6c0d',0,'start')
 +plotLabel(mid,[mid[0],mid[1]+18],`B = ${fmt(r.baseline)} mm`,'#52677c',1);
if(Math.abs(r.optical.originOffset)>1e-8){const front=r.camera.pos.map((v,i)=>v+r.camera.basis.axis[i]*r.optical.originOffset),q=p(front),leader=[q[0]-44,q[1]+23];out+=mark(q,'#6b7888',3)+plotLabel(q,[leader[0]-3,leader[1]+4],'镜头前端','#617083',1,'end','annot',true);}
if(view==='3d'){
 const k=Math.max(22,Math.min(36,Math.min(W,H)*.065)),origin=[k+22,H-k-16];
 out+='<g class="layout-orientation">';
 for(const [q,label] of [[[k,0,0],'X'],[[0,k,0],'Y'],[[0,0,k],'Z']]){
  const [dx,dy]=proj(q),end=[origin[0]+dx,origin[1]-dy];
  const anchor=dx>2?'start':dx< -2?'end':'middle';
  const labelAt=[end[0]+(anchor==='start'?3:anchor==='end'?-3:0),end[1]+(dy< -2?11:-3)];
  out+=line(origin,end,'#7994a5')+plotLabel(end,labelAt,label,'#52677c',3,anchor,'');
 }
 out+='</g>';
}
svg.innerHTML=out;placePlotLabels(svg);}

function drawLayout(depthSections=workPlanes,target=$('layout')){
 delete target.dataset.sectionWidth;delete target.dataset.sectionLabel;
 for(const [id,key] of [['view3d','3d'],['viewSide','side']]){
  const button=$(id),active=view===key;
  button.classList.toggle('active',active);
  button.setAttribute('aria-pressed',String(active));
 }
 $('layout').style.touchAction=view==='3d'?'none':'pan-y';
 if(view==='side')return drawDepthSection(depthSections,target);
 if(!isStereo())return drawMonoLayout(target);
 const {svg,W,H}=initSvg(target);$('layoutCaption').textContent=view==='3d'?'光机居中、左右各一台相机；每台设备四条实线连接全幅四个角点，虚线为光轴。拖动旋转；点击“空间示意”恢复视角。':'X–Z侧视投影；各设备四条角点连线均保留，前后角点的投影可能重叠。';if(!result){svg.innerHTML='';return;}
 const r=result,z=currentPlane.z,devices=[{d:r.projector,color:'#ff9500',fill:'#ff950012',name:'光机',key:'projector'},{d:r.camera.unbounded?r.active:r.camera,roiOnly:r.camera.unbounded,color:'#007aff',fill:'#007aff0a',name:'左相机',key:'left'},{d:r.camera2.unbounded?r.active2:r.camera2,roiOnly:r.camera2.unbounded,color:'#af52de',fill:'#af52de0a',name:'右相机',key:'right'}];
 if(devices.some(device=>device.roiOnly))$('layoutCaption').textContent='全幅边界无有限交点的相机按 ROI 绘制光锥；实线为边界，虚线为光轴。';
 const project=q=>view==='side'?[q[0],q[2]]:[q[0]*Math.cos(az)-q[1]*Math.sin(az),(q[0]*Math.sin(az)+q[1]*Math.cos(az))*Math.sin(el)+q[2]*Math.cos(el)];
 const all=devices.flatMap(({d})=>[d.pos,...d.points.map(p=>[...p,z])]),t=fit(all.map(project),W,H,64),p=q=>t.p(project(q)),b=FOV.metrics(devices.flatMap(({d})=>d.points)).bounds;
 let out=view==='side'?grid(t,W,H,'X (mm)','Z (mm)'):poly([[b.xmin,b.ymin,z],[b.xmax,b.ymin,z],[b.xmax,b.ymax,z],[b.xmin,b.ymax,z]].map(p),'#f8fafc','#dfe6ee');
 if(view==='side')out+=line(p([b.xmin-10,0,z]),p([b.xmax+10,0,z]),'#aabac8','',2);
 // Draw all translucent footprint fills first so none can wash out a boundary ray.
 out+='<g class="layout-footprints">';
 for(const {d,color,fill} of devices)out+=poly(d.points.map(q=>p([...q,z])),fill,color);
 out+=poly(r.active.points.map(q=>p([...q,z])),'#007aff10','#007aff')+poly(r.active2.points.map(q=>p([...q,z])),'#af52de10','#af52de');if(r.overlap.length)out+=poly(r.overlap.map(q=>p([...q,z])),'#00a68a50','#00a68a');out+='</g>';
 // Every full sensor/DMD corner has its own unmodified 3D-to-2D boundary ray.
 out+='<g class="layout-boundary-rays">';
 for(const {d,color,name,key,roiOnly} of devices){const origin=p(d.pos);d.points.forEach((q,index)=>{const corner=p([...q,z]);out+='<g class="boundary-ray" data-device="'+key+'" data-corner="'+(index+1)+'"><title>'+name+(roiOnly?' · ROI 角点 ':' · 全幅角点 ')+(index+1)+'</title>'+line(origin,corner,color,'',1.3)+mark(corner,color,2.4)+'</g>';});}
 out+='</g><g class="layout-axes">';
 for(const {d,color} of devices)out+=line(p(d.pos),p([...d.axisHit,z]),color,'5 4',1.2);
 out+='</g><g class="layout-installation">';
 const center=p(r.projector.pos);
 for(const [d,label,value] of [[r.camera,'左侧',r.baselines.left],[r.camera2,'右侧',r.baselines.right]]){
  const q=p(d.pos),mid=[(q[0]+center[0])/2,(q[1]+center[1])/2];
  out+=line(q,center,'#5b6b80','3 3',1.5)+plotLabel(mid,[mid[0],mid[1]+22],label+' '+fmt(value)+' mm','#52677c',1);
 }
 for(const {d,color,name} of devices){
  const q=p(d.pos),dx=name==='左相机'?-9:name==='右相机'?9:0;
  out+=mark(q,color,6)+plotLabel(q,[q[0]+dx,q[1]-15],name,color,0,dx<0?'end':dx>0?'start':'middle');
 }
 out+='</g>';svg.innerHTML=out;
 placePlotLabels(svg);
}
let drag=null;$('layout').addEventListener('pointerdown',e=>{if(view!=='3d')return;drag={x:e.clientX,y:e.clientY,az,el};$('layout').setPointerCapture(e.pointerId);});$('layout').addEventListener('pointermove',e=>{if(!drag)return;az=drag.az+(e.clientX-drag.x)*.008;el=Math.max(-1.15,Math.min(1.25,drag.el+(e.clientY-drag.y)*.007));drawLayout();});for(const ev of ['pointerup','pointercancel'])$('layout').addEventListener(ev,()=>drag=null);
function fullFrameNote(full){return full.unbounded?'完整 Sensor 边界无有限交点，图中显示有效 ROI。':'完整 Sensor 包络 '+fmt(full.metrics.width)+' × '+fmt(full.metrics.height)+' mm。';}
function metricRows(){if(!result)return [];const r=result;return [['相机完整 Sensor',r.camera.metrics,null],['相机 ROI',r.active.metrics,r.cameraCoverage],['光机投影',r.projector.metrics,r.projectorCoverage],['共同视野',r.metrics,null]];}
function cameraNote(d,opt){const names={pinhole:'针孔近似',thin:'有限共轭薄透镜',magnification:'已知参考倍率'};return names[opt.model]+'；参考前端轴向距离 '+fmt(opt.frontAxisWD)+' mm；等效投影尺度 '+fmt(opt.effectiveF,4)+' mm；光心后移 '+fmt(opt.originOffset)+' mm。'+(opt.model==='magnification'?'已知倍率 '+fmt(d.mag,6)+' @ '+fmt(d.magWD)+' mm，后移量不参与计算。':'');}
function fovNote(dev,f,roi){const d={...dev,f},full=FOV.fovAngles(d),a=roi?FOV.fovAngles(d,roi):null,cropped=a&&(Math.abs(a.x-full.x)>1e-6||Math.abs(a.y-full.y)>1e-6);return '视场角 X × Y：'+(cropped?'全幅 ':'')+fmt(full.x,1)+'° × '+fmt(full.y,1)+'°'+(cropped?'；ROI '+fmt(a.x,1)+'° × '+fmt(a.y,1)+'°':'');}
function overlapPixelSpans(){
 const r=result;if(!r?.overlap.length)return [];
 return imagingDevices(r).map(({name,d,pos,roi})=>{
  const {nx,ny}=roi||d;
  return {name,...FOV.pixelSpan(d,pos,currentPlane.z,r.overlap,nx,ny)};
 });
}
function overlapPixelNote(){const o=overlapPixelSpans();return o.length?'共同视野占用像素 X × Y：'+o.map(d=>d.name+' ≈ '+fmt(d.x,0)+' × '+fmt(d.y,0)+' px').join('；'):'';}
const clearanceOrder=[[3,'左上'],[2,'右上'],[0,'左下'],[1,'右下']];
function clearanceDistance(value){return value>0&&value<.005?'<0.01':fmt(value);}
function clearanceValue(c){return (c.inside?'':'−')+clearanceDistance(c.distance);}
function clearanceSummary(key){
 const c=result?.clearance[key];if(!c)return '';
 const title='正值为投影内余量；负值为角点到投影边界的超出距离，沿当前工作平面测量';
 return '<div class="clearance-block" title="'+title+'"><div class="clearance-grid">'+clearanceOrder.map(([i,label])=>{const corner=c.corners[i];return '<div class="'+(corner.inside?'':'clearance-outside')+'"><span>'+label+(corner.inside?'':' · 超出')+'</span><strong>'+clearanceValue(corner)+'</strong></div>';}).join('')+'</div><div class="clearance-min '+(c.covered?'':'clearance-outside')+'"><span>'+(c.covered?'最小余量':'最大超出')+'</span><strong>'+clearanceDistance(c.covered?c.minimum:c.maxOverflow)+'</strong></div></div>';
}
let samplingResult=null;
function samplePosition(p){return p.rowSample?'第 '+p.row+' 行':'第 '+p.column+' 列';}
function pixelTextRows(){if(!samplingResult)return [];return ['物方像素间距 · '+(samplingResult.mode==='normal'?'正视矩形估算':'考虑倾斜影响')+' · mm/像素',...samplingResult.devices.flatMap(d=>d.samples.map(p=>d.name+' · '+p.label+(p.column?'（全幅'+samplePosition(p)+'）':'')+'：X '+fmt(p.x,6)+' / Y '+fmt(p.y,6)))];}
function renderPixelSampling(){
 const tilted=samplingResult.mode==='tilted';
 $('pixelOutput').innerHTML=samplingResult.devices.map(d=>'<div class="pixel-card '+d.key+'"><div class="pixel-heading"><strong>'+d.name+'</strong><span>'+ (d.key==='projector'?d.nx+' × '+d.ny+' px':'ROI '+d.bounds.rw+' × '+d.bounds.rh+' px')+'</span></div>'+(tilted?'<table><thead><tr><th>取样位置</th><th>X 间距</th><th>Y 间距</th></tr></thead><tbody>'+d.samples.map(p=>'<tr><td>'+p.label+' <small>'+samplePosition(p)+'</small></td><td>'+fmt(p.x,6)+'</td><td>'+fmt(p.y,6)+'</td></tr>').join('')+'</tbody></table>':'<div class="pixel-values"><span>X '+fmt(d.samples[0].x,6)+'</span><span>Y '+fmt(d.samples[0].y,6)+'</span></div>')+'</div>').join('');
 $('pixelNote').textContent=tilted?'按像素两条边缘在当前工作平面上的间距计算，取平面内实长。左右端按光轴行取样；有纵向倾斜时，还在光轴列测上、下端像素。光轴超出 ROI 时采用 ROI 中线。行列号按完整画幅计数。':'正视矩形估算：按各设备当前沿光轴距离、有效焦距与像素尺寸计算；忽略工作平面倾斜造成的局部倍率变化。开启“考虑倾斜影响”可查看左侧、光轴列、右侧的实际间距。光机默认 1280 × 720 px，可在左侧修改。';
}
function update(saveParameters=true,preparedView=null){
 syncMountWD();syncNominalWD();modelControls();sensorInfo();sensorInfo(2);
 workPlaneErrors={};
 try{
  const {planes,errors,plane,sampling}=preparedView||solveSelectedView(state,solveEditedWorkPlanes);
  workPlaneErrors=errors;
  currentPlane=plane;
  state.depthRange.selected=currentPlane.key;
  workPlanes=planes;
  currentPlane.active=true;
  result=currentPlane.result;
  samplingResult=sampling;
  $('error').hidden=true;
 }catch(e){
  workPlanes=[];currentPlane=null;result=null;samplingResult=null;
  $('error').hidden=false;
  $('error').textContent=e.message+'。已清空计算结果。';
 }
 renderPoseSummary('cameraPoseSummary',result&&state.camera);
 renderPoseSummary('cameraPoseSummary2',result?.rightDevice);
 renderPoseSummary('projectorPoseSummary',result&&state.projector);
 syncWorkPlanes(workPlaneErrors);
 renderCameraDepth();
 $('modelInfo').hidden=!result;
 const pending=Boolean(endpointDraft||nominalDraft||geometryDrafts.size);
 $('structuredMain').classList.toggle('pending-parameters',pending);
 showLegacyProjection(state.projector,pending||!result);
 const canExport=Boolean(result)&&!pending;
 for(const id of ['save','csv','svgExport','print'])$(id).disabled=!canExport;
 document.querySelectorAll('.plot-export').forEach(button=>button.disabled=!canExport);
 document.querySelectorAll('.plot-zoom').forEach(button=>button.disabled=!result);
 if(!result){for(const suffix of ['','2']){$('clearanceColumn'+suffix).style.visibility='hidden';$('cameraClearance'+suffix).innerHTML='';}for(const id of ['cameraOutput','cameraOutput2','projectorOutput','overlapOutput','printParams','pixelOutput'])$(id).innerHTML='';for(const id of ['cameraModelInfo','cameraModelInfo2','projectorInfo','projectorCalibration','modelInfo','workingInfo','baselineInfo','pixelNote'])$(id).textContent='';$('status').textContent='请修改参数后继续计算。';$('status').classList.toggle('bad',true);drawFootprint();drawLayout();return;}
 renderPixelSampling();
 const r=result,m=r.metrics,stereo=isStereo(),leftName=stereo?'左相机':'2D 相机';
 $('cameraModelInfo').textContent=cameraNote(state.camera,r.optical);$('cameraModelInfo2').textContent=stereo?cameraNote(state.camera2,r.optical2):'';
 const projector=state.projector,projOptics=FOV.projectorOptics(projector);
 const calibration='参考倍率 '+displayNumber(projector.mag,'projector.mag')+'×（DMD 高 / 参考正投影视野高），光机参考沿轴 WD '+displayNumber(projector.magWD,'projector.magWD')+' mm，投影等效焦距 '+displayNumber(projOptics.f,'projector.f')+' mm';
 const referenceScale=1/projector.mag;
 $('projectorCalibration').textContent=fmt(projector.w*referenceScale)+' × '+fmt(projector.h*referenceScale)+' mm';
 $('projectorInfo').textContent='参考倍率 = DMD 高 ÷ 参考正投影视野高。TR = 参考沿轴 WD ÷ 正投影视野宽。修改倍率、TR 或等效焦距会自动更新其余两项。改 DMD 宽时保留等效焦距。光机参考 WD 沿光轴量取，切换截面不改标定。当前截面光机沿轴 WD '+fmt(r.projector.axisWD)+' mm。';

 const devices=[[leftName,state.camera,state.roi],...(stereo?[['右相机',state.camera2,state.roi2]]:[])];
 $('printParams').innerHTML='<strong>当前方案 · '+(stereo?'双目':'单目')+'</strong><br>'+planeLabel(currentPlane)+'（'+leftName+'镜头前端沿光轴）。<br>'+devices.map(([n,d,roi])=>n+'：'+(d.model==='magnification'?'已知参考倍率 |m| '+d.mag+'，倍率参考沿轴 WD '+d.magWD+' mm':(d.model==='thin'?'薄透镜':'针孔近似')+'，焦距 '+fmt(d.f)+' mm，光心后移 '+fmt(d.originOffset)+' mm')+'；Sensor '+fmt(d.w)+' × '+fmt(d.h)+' mm；镜头前端参考 WD（'+(state.wdMode==='axis'?'沿轴':'垂直')+'）'+fmt(d.wd)+' mm；X–Z倾角 '+fmt(d.yaw)+'°；ROI '+roi.rw+' × '+roi.rh+' px。').join('<br>')+'<br>光机'+calibration+'，等效 TR '+fmt(r.tr,5)+'；X–Z倾角 '+fmt(state.projector.yaw)+'°。';
 const pxNote=overlapPixelNote(),coverage=commonCoverageLabels(r);
 const cameraSummary=(active,full,roi,note)=>frameSummary(active)+'<div class="frame-note">ROI '+roi.rw+' × '+roi.rh+' px；'+fullFrameNote(full)+note+'</div>';
 $('cameraOutput').innerHTML=cameraSummary(r.active,r.camera,state.roi,fovNote(state.camera,r.optical.effectiveF,state.roi));$('cameraOutput2').innerHTML=stereo?cameraSummary(r.active2,r.camera2,state.roi2,fovNote(r.rightDevice,r.optical2.effectiveF,state.roi2)):'';$('projectorOutput').innerHTML=frameSummary(r.projector)+'<div class="frame-note">'+fovNote(projOptics,projOptics.f,null)+' · 光机沿轴 WD '+fmt(r.projector.axisWD)+' mm'+'</div>';
 for(const [suffix,key] of [['','camera'],['2','camera2']]){const column=$('clearanceColumn'+suffix);column.style.visibility='visible';column.setAttribute('aria-hidden','false');$('cameraClearance'+suffix).innerHTML=clearanceSummary(key);}
 $('overlapOutput').innerHTML=overlapSummary()+'<div class="frame-note">面积 '+fmt(m.area)+' mm²；'+(stereo?'占左 / 右 ROI '+coverage[0]+' / '+coverage[1]:'占相机 ROI '+coverage[0])+'；占光机 '+coverage[coverage.length-1]+'。'+(stereo?'仅单侧相机可见的部分不计入共同 3D 视野。':'')+(pxNote?pxNote+'（顶点按当前姿态反投影到完整画幅计数）。':'')+'</div>'+missingSummary();
 if(stereo){const sm=state.stereoMount;$('baselineInfo').textContent='光机 X=0；左 / 右相机 X='+fmt(-sm.leftGap)+' / '+fmt(sm.rightGap)+' mm；双目光心距离 '+fmt(r.baseline)+' mm。';$('workingInfo').textContent=currentPlane.label+' · 左相机前端沿轴 '+fmt(currentPlane.wd)+' mm；右相机前端沿轴 '+fmt(r.camera2.axisWD-r.optical2.originOffset)+' mm；光机沿光轴 '+fmt(r.projector.axisWD)+' mm。';}
 else{$('baselineInfo').textContent='实际光心距离 B = '+fmt(r.baseline)+' mm；X 分量 '+fmt(r.bx)+' mm，Z 高度差 '+fmt(r.dz)+' mm。';$('workingInfo').textContent=currentPlane.label+' · 相机前端沿轴 '+fmt(currentPlane.wd)+' mm；光机沿光轴 '+fmt(r.projector.axisWD)+' mm（垂直距离 '+fmt(r.projector.normalWD)+' mm）。';}
 $('printParams').innerHTML+='<br>'+escapeText($('baselineInfo').textContent)+'<br>'+escapeText($('workingInfo').textContent)+'<br>'+pixelTextRows().map(escapeText).join('<br>');
 let message=m.area?(stereo?'三者共同覆盖：左 ROI '+coverage[0]+'，右 ROI '+coverage[1]+'，光机 '+coverage[coverage.length-1]+'。':'共同覆盖相机 ROI 的 '+coverage[0]+'，覆盖光机投影的 '+coverage[coverage.length-1]+'。'):'当前没有共同 3D 视野，请调整间距、倾角或焦距。';if(r.baseline<1e-6)message+=' 相机光心重合，没有三角测量基线。';$('status').textContent=message;$('status').classList.toggle('bad',!m.area||r.baseline<1e-6);
 syncRegionChoice();state.setups[state.scene]=setupSnapshot();
 if(saveParameters&&canExport)rememberStructuredState(saveParameters==='view');
 drawFootprint();drawLayout();
}
function csvCell(x){return '"'+String(x===null?'':x).replace(/"/g,'""')+'"';}function csvDownload(name,rows){download(name,'\ufeff'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8');}
function appendDepthCSV(rows,params,cameraName){
 const {values,depthError,spot,spotError}=cameraDepthResults(params);
 const numeric=v=>v===Infinity?'∞':Number.isFinite(v)?v:'';
 rows.push([],['相机景深',cameraName,'距离从物方主面沿光轴计量']);
 rows.push(['方法',...depthMetrics.map(([,label])=>label+' (mm)'),'总景深 (mm)','超焦距 (mm)','状态']);
 depthMethods.forEach(([method],i)=>{
  const value=values[i];
  rows.push([method,...depthMetrics.map(([field])=>numeric(value?.[field])),numeric(value?.total),numeric(value?.hyperfocal),depthError]);
 });
 rows.push(['对焦处衍射斑','第一暗环直径 (μm)','跨越像元数 (px)','状态'],
  [cameraName,numeric(spot?.diameterUm),numeric(spot?.pixels),spotError]);
}

$('csv').onclick=()=>{
 if(!result)return;const r=result,stereo=isStereo(),rows=[['3D 视觉视野规划 V10.6.26'],['系统模式',stereo?'双目':'单目'],['3D视野定义',stereo?'左 ROI ∩ 右 ROI ∩ 光机投影':'相机 ROI ∩ 光机投影'],['参数','值']];
 function flatten(o,p=''){for(const [k,v] of Object.entries(o)){if(k==='setups')continue;const key=p?p+'.'+k:k;if(v&&typeof v==='object')flatten(v,key);else rows.push([key,v]);}}
 const projector=FOV.projectorOptics(state.projector);
 flatten({...state,projector});
 rows.push(['光机倍率定义',projectorConvention],['光机参考倍率',projector.mag],
  ['光机参考沿轴 WD (mm)',projector.magWD],['光机等效投影尺度 (mm)',projector.f],['光机等效 TR',projector.tr],
  ['参考正投影视野宽 (mm)',projector.w/projector.mag],['参考正投影视野高 (mm)',projector.h/projector.mag]);
 rows.push([],['工作截面对照','沿轴 WD (mm)',stereo?'投影覆盖左 / 右 ROI':'投影覆盖 ROI','最小有符号余量 (mm)','对应角点','状态']);
 for(const [key,label] of [['near','近端'],['middle','名义工作平面'],['far','远端']]){
  const plane=workPlanes.find(p=>p.key===key);
  if(!plane){
   if(workPlaneErrors[key])rows.push([label,state.depthRange[key],'','','',workPlaneErrors[key]]);
   continue;
  }
  const comparison=compareCameraCoverage(plane,8);
  rows.push([plane.label,plane.wd,comparison.coverage,comparison.minimum,comparison.locations.join(' / '),'有效']);
 }
 const frames=[[stereo?'左相机完整 Sensor':'相机完整 Sensor',r.camera],[stereo?'左相机 ROI':'相机 ROI',r.active],...(stereo?[['右相机完整 Sensor',r.camera2],['右相机 ROI',r.active2]]:[]),['光机投影',r.projector]];
 rows.push([],['当前截面',currentPlane.label],['当前截面 Z (mm)',currentPlane.z],['当前直线距离','mm'],['左/单目相机前端沿轴',currentPlane.wd],...(stereo?[['右相机前端沿轴',r.camera2.axisWD-r.optical2.originOffset]]:[]),['光机沿光轴',r.projector.axisWD],['光机垂直距离',r.projector.normalWD],[],['范围','X包络 mm','Y包络 mm','面积 mm²']);
 for(const [name,d] of frames)rows.push(d.unbounded?[name+'（边界无有限交点）','','','']:[name,d.metrics.width,d.metrics.height,d.metrics.area]);if(stereo){const pair=FOV.metrics(r.cameraOverlap);rows.push(['左右相机共同视野（未裁光机）',pair.width,pair.height,pair.area]);}rows.push(['3D共同视野',r.metrics.width,r.metrics.height,r.metrics.area]);
 rows.push([],['范围','形状','左侧实长 mm','光轴截长 mm','右侧实长 mm','平行边间距 mm','上边实长 mm','下边实长 mm','光轴截长方向']);for(const [name,d] of frames){if(d.unbounded){rows.push([name,'边界无有限交点']);continue;}const q=FOV.frameDimensions(d);rows.push([name,q.kind,q.left,q.middle,q.right,q.high,q.upper,q.lower,q.horizontalBases?'X':'Y']);}
 rows.push([],['共同视野形状',FOV.overlapDimensions(r.overlap).kind]);for(const v of FOV.overlapDimensions(r.overlap).values)rows.push([v.label,v.value]);
 rows.push([],['未覆盖分区','类别','位置','形状','面积 mm²','各边实长 mm']);for(const q of r.regions.camera)rows.push([q.id,regionTitle(q),q.location,q.kind,q.metrics.area,regionMeasureText(q)]);
 rows.push([],['分区','边标号','起点X mm','起点Y mm','终点X mm','终点Y mm','实长 mm']);for(const q of r.regions.camera)q.edges.forEach((e,k)=>rows.push([q.id,edgeLetter(k),...e.a,...e.b,e.length]));
 rows.push([],['物方像素间距',samplingResult.mode==='normal'?'正视矩形估算':'考虑倾斜影响'],['设备','位置','全幅像素列','X mm/像素','Y mm/像素','全幅像素行']);for(const d of samplingResult.devices)for(const p of d.samples)rows.push([d.name,p.label,p.column||'',p.x,p.y,p.row||'']);
 rows.push([],['视场角（镜头出射角，含偏心与开窗）','X °','Y °']);{const fovRows=[[stereo?'左相机':'2D 相机',state.camera,r.optical.effectiveF,state.roi],...(stereo?[['右相机',r.rightDevice,r.optical2.effectiveF,state.roi2]]:[]),['光机投影',FOV.projectorOptics(state.projector),null,null]];for(const [name,dev,f,roi] of fovRows){const pf=f===null?FOV.projectorOptics(state.projector).f:f;rows.push([name+' 完整画幅',Number(FOV.fovAngles({...dev,f:pf}).x.toFixed(4)),Number(FOV.fovAngles({...dev,f:pf}).y.toFixed(4))]);if(roi){const a=FOV.fovAngles({...dev,f:pf},roi);rows.push([name+' ROI',Number(a.x.toFixed(4)),Number(a.y.toFixed(4))]);}}}
 rows.push([],['共同视野占用像素（顶点反投影到完整画幅）','X px','Y px']);for(const d of overlapPixelSpans())rows.push([d.name,Number(d.x.toFixed(1)),Number(d.y.toFixed(1))]);
 rows.push([],['范围','顶点','X mm','Y mm','Z mm']);for(const [name,d] of frames.concat([['3D共同视野',{points:r.overlap}]]))d.points.forEach((v,k)=>rows.push([name,k+1,...v,currentPlane.z]));rows.push([],['相机四角到投影边界最短距离','mm；正值=余量，负值=超出'],['相机','状态','左上角','右上角','左下角','右下角','最小有符号余量','最大超出']);for(const [key,name] of [['camera',stereo?'左相机':'2D相机'],...(stereo?[['camera2','右相机']]:[])]){const c=r.clearance[key];rows.push([name,c.covered?'完整覆盖':c.outsideCount<4?'部分角点溢出':'四角均在投影外',...clearanceOrder.map(([i])=>c.corners[i].signedDistance),c.minimumSigned,c.maxOverflow]);}
 appendDepthCSV(rows,state.camera.dof,stereo?'左相机':'2D 相机');
 if(stereo)appendDepthCSV(rows,state.camera2.dof,'右相机');
 csvDownload(planeExportName('视野计算结果')+'.csv',rows);
};
const exportStyle='text{font-family:Microsoft YaHei,Arial,sans-serif;font-size:11px;fill:#52677c}.annot{font-weight:600;paint-order:stroke;stroke:white;stroke-width:4px}.tick{font-size:10px;fill:#8291a2}';
function exportText(x,y,value,size=11,color='#62768a',weight=400){return '<text x="'+x+'" y="'+y+'" style="font-size:'+size+'px;fill:'+color+';font-weight:'+weight+'">'+escapeText(value)+'</text>';}
function wrapPlotRows(rows,width,size=11){
 const ctx=document.createElement('canvas').getContext('2d');ctx.font=size+'px "Microsoft YaHei",Arial,sans-serif';const lines=[];
 for(const row of rows){let line='';const tokens=String(row).match(/\d[\d,.]*(?:\s*(?:mm²?|px|%))?|[A-Za-z]+|./gu)||[];for(const token of tokens){if(line&&ctx.measureText(line+token).width>width){lines.push(line.trimEnd());line=token.trimStart();}else line+=token;}lines.push(line.trimEnd());}return lines;
}
function exportValue(x,y,value,width,size=22){
 const ctx=document.createElement('canvas').getContext('2d');ctx.font='650 '+size+'px "Microsoft YaHei",Arial,sans-serif';
 const fitted=Math.min(size,(width-26)/Math.max(1,ctx.measureText(value).width)*size);
 return '<text x="'+x+'" y="'+y+'" style="font-size:'+fitted+'px;fill:#253a50;font-weight:650">'+escapeText(value)+'<tspan style="font-size:11px;font-weight:400"> mm</tspan></text>';
}
function exportClearancePanel(frame,x,y,width,bottom){
 const c=FOV.coverageClearance(frame.points,result.projector.points);let out=exportText(x,y+20,'投影余量  mm',12,'#71717a',600);
 const cell=(width-20)/2;clearanceOrder.forEach(([i,label],n)=>{const corner=c.corners[i],color=corner.inside?'#3a3a3c':'#b66a27',xx=x+(n%2)*(cell+20),yy=y+34+Math.floor(n/2)*38;out+=exportText(xx,yy,label+(corner.inside?'':' · 超出'),10.5,corner.inside?'#8e8e93':color)+exportText(xx,yy+15,clearanceValue(corner),16,color,600);});
 out+=exportText(x,bottom,c.covered?'最小余量':'最大超出',10.5,'#8e8e93')+exportText(x+58,bottom,clearanceDistance(c.covered?c.minimum:c.maxOverflow),10.5,c.covered?'#298368':'#b66a27',600);return '<g class="export-clearance">'+out+'</g>';
}
function exportFrameBlock(name,d,roi,full,x,y,width,color){
 const q=FOV.frameDimensions(d),pad=12,inner=width-2*pad,marginW=roi&&combinedOptions.mode==='both'?176:0,main=marginW?inner-marginW-24:inner;let out=exportText(x+pad,y+20,name,12,color,650),cursor=y+49;
 if(q.rectangle){out+=exportValue(x+pad,cursor,fmt(q.width)+' × '+fmt(q.height),main,22);cursor+=27;}
 else{const values=frameMeasures(q),cell=(main-14)/2;values.forEach(([label,value],i)=>{const xx=x+pad+(i%2)*(cell+14),yy=y+44+Math.floor(i/2)*48;out+=exportText(xx,yy,label,10.5)+exportValue(xx,yy+21,fmt(value),cell,18);});cursor=y+139;}
 const notes=[frameNote(d,q)];for(const row of wrapPlotRows(notes,main,10)){out+=exportText(x+pad,cursor,row,10);cursor+=18;}
 if(roi){const rows=wrapPlotRows(['ROI '+roi.rw+' × '+roi.rh+' px；'+fullFrameNote(full)],main,10),bottom=Math.max(cursor+(rows.length-1)*18,y+134);rows.forEach((row,i)=>out+=exportText(x+pad,bottom-(rows.length-1-i)*18,row,10));if(marginW)out+=exportClearancePanel(d,x+width-pad-marginW,y,marginW,bottom);cursor=bottom+18;}
 return {content:'<g class="export-frame-summary" data-device="'+escapeText(name)+'">'+out+'</g>',height:cursor-y+5};
}
function exportCombinedSummary(W,y){
 const drawing=combinedDrawing();
 const frames=drawing.frames.map(d=>[d.name+'视野'+(drawing.rotate?' · 逆时针旋转 90°':''),d.frame,d.roi,d.full,d.ink]),
  columns=Math.min(frames.length,Math.max(1,Math.floor(W/440))),cell=W/columns;
 let content='',cursor=y,rowHeight=0;
 frames.forEach((f,i)=>{const col=i%columns;if(i&&col===0){cursor+=rowHeight+6;rowHeight=0;}const span=cell;const q=exportFrameBlock(...f.slice(0,4),col*cell,cursor,span,f[4]);content+=q.content;rowHeight=Math.max(rowHeight,q.height);});
 return {content,height:cursor+rowHeight-y};
}
function exportOverlapSummary(W,y){
 const q=FOV.overlapDimensions(result.overlap),r=result;let out=exportText(12,y+20,isStereo()?'双目 3D 共同视野':'3D 重合视野',12,'#00a68a',650),cursor=y+50;
 if(q.trapezoid){const cell=(W-36)/3;q.values.forEach((v,i)=>{out+=exportText(12+i*cell,y+44,v.label,10.5)+exportValue(12+i*cell,y+65,fmt(v.value),cell-12,18);});cursor=y+90;}
 else{out+=exportValue(12,cursor,fmt(q.metrics.width)+' × '+fmt(q.metrics.height),W-24);cursor+=26;}
 const notes=[q.kind+(q.kind!=='矩形'&&q.kind!=='梯形'?' · X/Y 外包络':'')+'；面积 '+fmt(r.metrics.area)+' mm²'];
 const region=r.regions.camera.find(a=>a.id===selectedRegionId);if(region)notes.push(region.id+' · '+region.kind+'：'+regionMeasureText(region)+' mm');
 for(const row of wrapPlotRows(notes,W-24,10.5)){out+=exportText(12,cursor,row,10.5);cursor+=19;}
 return {content:'<g class="export-overlap-summary">'+out+'</g>',height:cursor-y+4};
}
function exportLayoutMarkup(svg){
 // SVG files and the BMP rasterizer have no access to the modal's stylesheet.
 const copy=svg.cloneNode(true),labels=svg.querySelectorAll('text');
 copy.querySelectorAll('text').forEach((node,i)=>{
  const style=getComputedStyle(labels[i]);
  node.style.fontSize=style.fontSize;
  node.style.fontFamily=style.fontFamily;
  node.style.fontWeight=style.fontWeight;
 });
 return copy.innerHTML;
}
function exportDrawing(id){
 const live=$(id);
 const measured=id==='combinedFootprint'&&combinedDrawing().measured;
 const width=Math.max(measured?900:520,live.clientWidth),height=Math.max(measured?480:300,live.clientHeight);
 if(live.viewBox.baseVal.width===width&&live.viewBox.baseVal.height===height){
  return {width,height,markup:id==='layout'?exportLayoutMarkup(live):live.innerHTML};
 }
 // Render compact overview charts at report size so exported labels keep their natural size.
 const svg=live.cloneNode(false);
 svg.removeAttribute('id');
 if(id==='layout'&&live.closest('.expanded-plot'))svg.classList.add('expanded-layout-render');
 svg.setAttribute('aria-hidden','true');
 svg.style.cssText=`position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;width:${width}px;height:${height}px`;
 document.body.append(svg);
 try{
  if(id==='layout')drawLayout(workPlanes,svg);
  else if(id==='footprint')drawOverlapFootprint(svg);
  else drawCombinedFootprint(svg);
  return {width,height,markup:id==='layout'?exportLayoutMarkup(svg):svg.innerHTML};
 }finally{svg.remove();}
}
function buildPlotExport(id){
 const {width:W,height:plotHeight,markup}=exportDrawing(id),inset=22;
 let content=exportText(12,15,planeLabel(currentPlane))+'<g class="export-plot" data-plot="'+id+'" transform="translate(0,'+inset+')">'+markup+'</g>';
 let height=plotHeight+inset;
 if(id==='combinedFootprint'){const summary=exportCombinedSummary(W,height+4);content+=summary.content;height+=4+summary.height;}
 else if(id==='footprint'){const summary=exportOverlapSummary(W,height+4);content+=summary.content;height+=4+summary.height;}
 return {W,H:Math.ceil(height+8),content};
}
function exportDocument(W,H,content){return '<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'"><style>'+exportStyle+'</style><rect width="100%" height="100%" fill="white"/>'+content+'</svg>';}
function encodeBMP(pixels,width,height){
 const stride=Math.ceil(width*3/4)*4,size=stride*height,bytes=new Uint8Array(54+size),v=new DataView(bytes.buffer);
 v.setUint16(0,0x4d42,true);v.setUint32(2,bytes.length,true);v.setUint32(10,54,true);v.setUint32(14,40,true);v.setInt32(18,width,true);v.setInt32(22,height,true);v.setUint16(26,1,true);v.setUint16(28,24,true);v.setUint32(34,size,true);v.setInt32(38,7559,true);v.setInt32(42,7559,true);
 for(let y=0;y<height;y++){let target=54+(height-1-y)*stride,source=y*width*4;for(let x=0;x<width;x++,source+=4){bytes[target++]=pixels[source+2];bytes[target++]=pixels[source+1];bytes[target++]=pixels[source];}}
 return bytes;
}
async function downloadPlotImage(name,W,H,content){
 const source=exportDocument(W,H,content);if($('imageFormat').value==='svg'){download(name+'.svg',source,'image/svg+xml');return;}
 let url;try{
  if(document.fonts)await document.fonts.ready;
  url=URL.createObjectURL(new Blob([source],{type:'image/svg+xml;charset=utf-8'}));const image=new Image();await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('图形载入失败'));image.src=url;});
  const canvas=document.createElement('canvas'),scale=2;canvas.width=Math.ceil(W*scale);canvas.height=Math.ceil(H*scale);const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const bmp=encodeBMP(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height);canvas.width=canvas.height=1;download(name+'.bmp',bmp,'image/bmp');
 }catch(e){toast('图片导出失败：'+e.message);}finally{if(url)URL.revokeObjectURL(url);}
}
function exportPlot(id,title){if(!result)return;const q=buildPlotExport(id);return downloadPlotImage(planeExportName(id==='combinedFootprint'?combinedTitle():title),q.W,q.H,q.content);}
for(const id of ['combinedFootprint','footprint']){
 $(id).addEventListener('click',event=>{
  const region=event.target.closest('[data-region]');
  if(region&&region.dataset.region!==selectedRegionId)selectRegion(region.dataset.region);
 });
}
$('regionChoice').addEventListener('change',e=>selectRegion(e.target.value));
$('overlapOutput').addEventListener('click',e=>{
 const button=e.target.closest('[data-select-region]');if(button)selectRegion(button.dataset.selectRegion);
});document.querySelectorAll('.plot-export').forEach(b=>b.onclick=()=>exportPlot(b.dataset.exportPlot,b.dataset.title));
$('svgExport').onclick=()=>{
 if(!result)return;const items=[['layout','光学系统布局'],['combinedFootprint',combinedTitle()],['footprint','3D 重合视野']],plots=items.map(([id,title])=>({...buildPlotExport(id),title})),W=Math.max(...plots.map(p=>p.W))+24;
 let content='',y=10;for(const q of plots){const x=(W-q.W)/2;content+=exportText(x+12,y+20,q.title,13,'#253a50',650)+'<g transform="translate('+x+','+(y+32)+')">'+q.content+'</g>';y+=q.H+58;}
 return downloadPlotImage(planeExportName('光学系统与视野缺边尺寸'),W,y,content);
};
// Initialize the untouched setup too, so a first save contains both calibrations.
{
 const other=state.scene==='mono'?'stereo':'mono';
 const setup={...state.setups[other],scene:other};
 if(!setup.projector.magWD)FOV.syncProjectorCalibration(setup.projector,'',applyMountDistances(setup).axis);
}
defaultLayoutView();sync();update(false);
const plotObserver=new ResizeObserver(entries=>{
 for(const {target,contentRect} of entries){
  const box=target.viewBox.baseVal;
  if(contentRect.width<=0||contentRect.height<=0||
     (box.width===target.clientWidth&&box.height===target.clientHeight))continue;
  if(target.id==='layout')drawLayout();
  else if(result&&target.id==='combinedFootprint')drawCombinedFootprint(target);
  else if(result)drawOverlapFootprint(target);
 }
});
for(const id of ['layout','combinedFootprint','footprint'])plotObserver.observe($(id));
