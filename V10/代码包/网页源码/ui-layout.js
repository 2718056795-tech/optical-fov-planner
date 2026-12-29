'use strict';
(function(){
const main=document.getElementById('structuredMain'),content=main.querySelector('.content'),plots=content.querySelector('.plots'),combined=plots.querySelector('.combined-panel'),overlap=plots.querySelector('.overlap-panel');
// Keep the three diagrams together; measurements retain their original controls and events.
const planeBar=document.getElementById('workPlaneBar'),planeControls=document.getElementById('workPlaneControls');
planeBar.after(plots);
planeControls.insertBefore(document.getElementById('activeDepthLabel'),document.getElementById('workPlaneSwitchHint'));
const comparison=document.getElementById('depthComparison');
const measures=document.createElement('section');measures.id='overviewMeasures';measures.className='panel overview-measures';
const measureHead=document.createElement('div');measureHead.className='phead';measureHead.innerHTML='<h2>视野尺寸与投影余量</h2>';
measureHead.append(content.querySelector('.legend'));
const summaries=combined.querySelector('.combined-summaries');summaries.setAttribute('aria-live','polite');measures.append(measureHead,summaries);

const overlapDetails=document.createElement('section');
overlapDetails.className='panel overlap-details';
overlapDetails.innerHTML='<div class="phead"><h2>3D 重合视野尺寸与未覆盖分区</h2></div>';
overlapDetails.append(overlap.querySelector('.region-controls'),document.getElementById('overlapOutput'),overlap.querySelector(':scope>.caption'));
function createQuickReadings(){
 const status=$('modelInfo'),region=overlapDetails.querySelector('#regionChoice'),pickerGroup=region.closest('.region-controls');
 const layout=$('layout'),foot=$('footprint');
 const bar=document.createElement('section');
 bar.className='panel quick-readings';bar.id='quickReadings';bar.setAttribute('aria-label','当前截面读数');
 const sidebarNote=document.createElement('span');
 sidebarNote.className='section-width';sidebarNote.hidden=true;
 layout.closest('section').querySelector('.phead').append(sidebarNote);
 const renderWidth=()=>{
  const text=layout.dataset.sectionLabel||'';
  sidebarNote.textContent=text;
  sidebarNote.title=text;
  sidebarNote.hidden=!text;
 };
 new MutationObserver(renderWidth).observe(layout,{attributes:true,attributeFilter:['data-section-label']});
 renderWidth();
 const regionNote=document.createElement('span');
 regionNote.className='region-note';regionNote.hidden=true;
 const title=foot.closest('section').querySelector('.phead');
 title.append(regionNote);
 const lineTitle={near:'近端',middle:'名义',far:'远端'};
 function heading(title,color,unit=''){
  return '<h3>'+(color?'<i style="background:'+color+'"></i>':'')+title+(unit?'<small>'+unit+'</small>':'')+'</h3>';
 }
 function values(items,extra=''){
  return '<div class="quick-values '+extra+'">'+items.map(([label,value])=>'<div><span>'+label+'</span><strong>'+escapeText(value)+'</strong></div>').join('')+'</div>';
 }
 function sizeText(w,h,extra=''){
  return '<div class="quick-size">'+fmt(w)+' × '+fmt(h)+' <small>mm</small></div>'+(extra?'<div class="quick-note">'+extra+'</div>':'');
 }
 function frame(title,color,frame,info){
  const d=FOV.frameDimensions(frame);
  if(d.rectangle)return heading(title,color)+sizeText(d.width,d.height,info);
  const labels=d.horizontalBases?['上底','光轴截长','下底','总高']:d.sideParallel?['左边','光轴截长','右边','总高']:['上边','下边','左边','右边'];
  return heading(title+' · '+d.kind,color,'mm')+values(frameMeasures(d).map(([,value],i)=>[labels[i],fmt(value)]));
 }
 function margins(c){
  return heading('投影余量','#008c78','mm')+'<div class="quick-corners">'+clearanceOrder.map(([i,label])=>{
   const corner=c.corners[i];
   return '<div><span>'+label+'</span><strong class="'+(corner.inside?'':'outside')+'">'+(corner.inside&&corner.distance>0?'+':'')+escapeText(clearanceValue(corner))+'</strong></div>';
  }).join('')+'</div>';
 }
 function commonSize(r,planeName){
  const d=FOV.overlapDimensions(r.overlap);
  if(!d.metrics.area)return heading(planeName+'视野','#b75030')+'<div class="quick-size">无重合</div>';
  const label=planeName+'重合视野';
  if(d.trapezoid)return heading(label+' · 梯形','#008c78','mm')+values(d.values.map(v=>[v.label,fmt(v.value)]));
  return heading(label+(d.kind==='矩形'?'':' · 包络'),'#008c78')+sizeText(d.metrics.width,d.metrics.height,'沿左相机光轴 '+fmt(currentPlane.wd)+' mm');
 }
 function regionFields(r){
  const name=r.id+' · '+(r.id.startsWith('L')?'左相机':'右相机')+r.location+'未覆盖';
  return heading(escapeText(name),'#b55034','mm')+values(r.edges.map((e,i)=>[edgeLetter(i),fmt(e.length)]),'edge-readings');
 }
 // Keep one native picker for each reachable context, and delegate edits to the original selection.
 const picker=document.createElement('label');
 picker.className='quick-picker';
 picker.innerHTML='切换分区 <span aria-hidden="true">⌄</span><select aria-label="切换未覆盖分区"></select>';
 const select=picker.querySelector('select');
 select.addEventListener('change',()=>selectRegion(select.value));
 const parts=['first','second','third'].map(key=>{
  const block=document.createElement('div');
  block.className='quick-block quick-'+key;
  const inner=document.createElement('div');
  block.append(inner);
  bar.append(block);
  return inner;
 });
 parts[1].after(picker);
 function render(){
  const r=result,stereo=isStereo();
  const regions=r?.regions.camera||[],selected=regions.find(x=>x.id===selectedRegionId);
  const active=!!selected;
  bar.hidden=!r||!currentPlane;
  pickerGroup.hidden=!active;
  picker.hidden=!(stereo&&regions.length>1);
  regionNote.hidden=!active;
  title.querySelector('h2').textContent='3D 重合视野';
  const details=pickerGroup.parentElement;
  details.querySelector('.phead h2').textContent=active?'3D 重合视野尺寸与未覆盖分区':'3D 重合视野尺寸';
  details.querySelector(':scope > .caption').hidden=!active;
  if(bar.hidden){status.textContent='';return;}
  const label=lineTitle[currentPlane.key],cc=compareCameraCoverage(currentPlane),covered=cc.minimum>=0;
  const warn=!covered||!r.metrics.area;
  const clearance=r.clearance.camera;
  const missed=[!clearance.covered?'左':'',r.clearance.camera2&&!r.clearance.camera2.covered?'右':''].join('');
  const name=active?selected.id+' · '+selected.location+'未覆盖':'';
  regionNote.textContent=name;
  regionNote.title=active?selected.id+' · '+regionTitle(selected)+' · '+selected.location+' · '+selected.kind:'';
  const planeCoverage=covered?(stereo?'左右相机 ROI 均已覆盖':'相机 ROI 已完整覆盖')+'　·　最小余量 '+clearanceDistance(Math.max(0,cc.minimum))+' mm'
   :(stereo?label+missed+'相机'+(missed==='左右'?'均':'')+'有溢出':label+'平面相机有溢出')+'　·　最大超出 '+clearanceDistance(-cc.minimum)+' mm';
  const lengths=active?'　 '+selected.edges.map((e,i)=>edgeLetter(i)+' '+fmt(e.length)).join('　')+' mm':'';
  const message=!stereo&&active?name+lengths:planeCoverage;
  status.textContent=(!r.metrics.area?'无重合　·　':'')+message;
  status.classList.toggle('uncovered',warn);
  const middle=stereo&&active?regionFields(selected):frame('光机视野','#ed850f',r.projector,'沿轴 WD '+fmt(r.projector.axisWD)+' mm');
  const content=[
    stereo?commonSize(r,label):frame('2D 相机视野','#0d79e6',r.active,'ROI '+state.roi.rw+' × '+state.roi.rh+' px'),
    middle,
    stereo?heading(label+'投影覆盖',null,'相机 ROI')+values([['左相机',cc.perEye[0]],['右相机',cc.perEye[1]]]):margins(clearance)
  ];
  parts.forEach((el,i)=>{if(el.innerHTML!==content[i])el.innerHTML=content[i];});
  bar.classList.toggle('split-left',parts[0].querySelectorAll('.quick-values>div').length>2);
  bar.classList.toggle('with-picker',!picker.hidden);
  if(!picker.hidden){
   if(select.innerHTML!==region.innerHTML)select.innerHTML=region.innerHTML;
   select.value=selected.id;
  }
 }
 region.addEventListener('readingschange',render);
 render();
 return bar;
}
const quickReadings=createQuickReadings();
plots.after(quickReadings,comparison,overlapDetails,measures);

// A zoomed plot uses the same selected plane and measurements as its overview card.
const plotDialog=document.getElementById('plotDialog'),plotDialogBody=document.getElementById('plotDialogBody');
for(const panel of plots.children){
 panel.querySelector('.plot-zoom').addEventListener('click',()=>{
  if(!plotDialog.contains(panel))return;
  plotDialogBody.prepend(planeControls);
  if(panel===combined)panel.append(comparison,measures);
  if(panel===overlap)panel.append(overlapDetails);
 });
}
plotDialog.addEventListener('plotpanelrestored',()=>{
 document.getElementById('parameterDrawerToggle').after(planeControls);
 plots.after(quickReadings,comparison,overlapDetails,measures);
});

// Both workspaces move their actual inspector into the same native modal.
const laserMain=document.getElementById('lineMain');
const drawer=document.getElementById('structuredParametersDrawer');
const drawerToggle=document.getElementById('parameterDrawerToggle');
const lineDrawerToggle=drawerToggle.cloneNode(true);
lineDrawerToggle.id='lineParameterDrawerToggle';
const lineBar=document.createElement('div'),lineStatus=document.getElementById('lineStatus');
lineBar.className='line-overview-bar';
lineStatus.before(lineBar);
lineBar.append(lineDrawerToggle,lineStatus);
let openInspector=null;
function restoreSidebar(){
 if(!openInspector)return;
 const {workspace,parameters,toggle}=openInspector;
 workspace.insertBefore(parameters,workspace.querySelector('.content'));
 toggle.setAttribute('aria-expanded','false');
 openInspector=null;
}
function closeDrawer(){
 if(!drawer.open)return;
 const focused=document.activeElement,{parameters,workspace}=openInspector;
 const restoreField=parameters.contains(focused)&&!workspace.hidden&&window.innerWidth>(workspace===main?1100:1000);
 drawer.close();
 restoreSidebar();
 if(restoreField)focused.focus({preventScroll:true});
}
for(const [workspace,toggle] of [[main,drawerToggle],[laserMain,lineDrawerToggle]]){
 const parameters=workspace.querySelector('.parameter-grid');
 const width=window.matchMedia(workspace===main?'(max-width:1100px)':'(max-width:1000px)');
 let collapsed=false,scroll=0;
 if(!parameters.id)parameters.id=workspace===main?'structuredInspector':'lineInspector';
 toggle.classList.add('inspector-visibility');
 function syncToggle(){
  const docked=!width.matches;
  workspace.classList.toggle('inspector-hidden',docked&&collapsed);
  toggle.setAttribute('aria-controls',docked?parameters.id:drawer.id);
  toggle.setAttribute('aria-expanded',String(docked?!collapsed:openInspector?.workspace===workspace));
  const name=docked?(collapsed?'展开参数栏':'收起参数栏'):'打开参数';
  toggle.title=name;toggle.setAttribute('aria-label',name);
  if(docked){
   toggle.removeAttribute('aria-haspopup');
   toggle.innerHTML='<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1.75" y="3" width="16.5" height="14" rx="3"/><path d="M7 3v14M4 7h1M4 10h1"/></svg>';
  }else{
   toggle.setAttribute('aria-haspopup','dialog');toggle.textContent='参数';
  }
 }
 width.addEventListener('change',()=>{
  if(openInspector?.workspace===workspace)closeDrawer();
  syncToggle();
  if(!width.matches&&!collapsed)parameters.scrollTop=scroll;
 });
 parameters.addEventListener('scroll',()=>{if(parameters.getClientRects().length)scroll=parameters.scrollTop;},{passive:true});
 syncToggle();
 toggle.addEventListener('click',()=>{
  if(drawer.open||!toggle.getClientRects().length)return;
  if(!width.matches){
   collapsed=!collapsed;
   syncToggle();
   if(!collapsed)parameters.scrollTop=scroll;
   return;
  }
  workspace.prepend(drawer);
  drawer.append(parameters);
  openInspector={workspace,parameters,toggle};
  toggle.setAttribute('aria-expanded','true');
  drawer.showModal();
  parameters.scrollTop=scroll;
 });
 new MutationObserver(()=>{if(workspace.hidden&&openInspector?.workspace===workspace)closeDrawer();})
  .observe(workspace,{attributes:true,attributeFilter:['hidden']});
}
drawer.addEventListener('close',()=>{if(!drawer.open)restoreSidebar();});
document.getElementById('closeParameterDrawer').addEventListener('click',closeDrawer);
drawer.addEventListener('click',event=>{
 if(event.target!==drawer)return;
 const bounds=drawer.getBoundingClientRect();
 if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)closeDrawer();
});

window.addEventListener('beforeprint',closeDrawer);
// Explanatory notes remain available from one compact help button per panel.
let noteIndex=0;for(const panel of main.querySelectorAll('.parameter-grid>.panel')){
 const details=[...panel.querySelectorAll('details.param-help')];if(!details.length)continue;
 const notes=document.createElement('div');notes.className='parameter-notes';notes.id='parameterNotes'+(++noteIndex);notes.hidden=true;
 for(const detail of details){const section=document.createElement('section'),heading=document.createElement('h4');heading.textContent=detail.querySelector('summary').textContent;section.append(heading);for(const child of [...detail.childNodes])if(child.nodeName!=='SUMMARY')section.append(child);notes.append(section);detail.remove();}
 const info=panel.querySelector('[id="sensorInfo"],[id="sensorInfo2"]');if(info)notes.firstElementChild.append(info);
 const hint=panel.querySelector('[id^="originOffsetField"]>.small');if(hint){const p=document.createElement('p');p.textContent='光心后移：'+hint.textContent;notes.append(p);hint.remove();}
 panel.querySelector('.body').append(notes);
 const button=document.createElement('button');button.type='button';button.className='parameter-help-trigger';button.textContent='?';button.title='查看参数与联动说明';button.setAttribute('aria-label','查看'+panel.querySelector('h2').textContent+'说明');button.setAttribute('aria-controls',notes.id);button.setAttribute('aria-expanded','false');button.onclick=()=>{notes.hidden=!notes.hidden;button.setAttribute('aria-expanded',String(!notes.hidden));};panel.querySelector('.phead').append(button);
}
for(const panel of plots.children){
 const head=panel.querySelector('.phead');
 const footer=document.createElement('div');
 footer.className='plot-card-footer';
 const tools=document.createElement('div');
 tools.className='overview-plot-tools';
 for(const child of [...head.children]){
  if(!child.matches('h2,.overview-plot-title,.section-width,.region-note'))tools.append(child);
 }
 const caption=panel.querySelector(':scope>.caption');
 if(caption){
  const help=document.createElement('details');help.className='diagram-help';
  const summary=document.createElement('summary');summary.textContent='图示说明';help.append(summary,caption);footer.append(help);
 }
 footer.append(tools);panel.append(footer);
}
// Keep the display controls in the same card when it moves into the zoom dialog.
function installCombinedDisplay(){
 const trigger=document.createElement('button'),menu=document.createElement('div');
 trigger.type='button';
 trigger.id='combinedDisplayToggle';
 trigger.textContent='显示';
 trigger.title='视野图层与尺寸标注';
 trigger.setAttribute('aria-haspopup','dialog');
 trigger.setAttribute('aria-expanded','false');
 menu.id='combinedDisplayMenu';
 menu.setAttribute('role','dialog');
 menu.setAttribute('aria-label',trigger.title);
 trigger.setAttribute('aria-controls',menu.id);
 function choices(key,title,items){
  return `<div class="display-segments" role="group" aria-label="${title}">${items.map(([value,text])=>`<button type="button" data-combined-option="${key}" data-value="${value}">${text}</button>`).join('')}</div>`;
 }
 function check(key,title){
  return `<label><input type="checkbox" data-combined-option="${key}">${title}</label>`;
 }
 menu.innerHTML=`
  ${choices('eye','双目相机',[['left','左相机'],['both','双相机'],['right','右相机']])}
  <section aria-label="尺寸标注">
   <div class="display-master">
    ${check('cameraDimensions','相机尺寸')}${check('projectorDimensions','光机尺寸')}
   </div>
   <div class="display-checks display-dimensions">
    ${check('edges','四边长度')}${check('section','光轴截长')}
    ${check('splitHeight','分段高度')}${check('totalHeight','总高')}
   </div>
   <div class="alignment-choice">${check('horizontal','底边转为水平')}</div>
  </section>
  <section aria-label="辅助图层">
   <h3>辅助图层</h3>
   <div class="display-checks">
    ${check('axes','光轴位置')}${check('grid','坐标网格')}
    ${check('overlap','重合视野')}${check('regions','未覆盖分区')}
    ${check('sensor','完整 Sensor')}${check('probe','悬停视场')}
   </div>
  </section>`;
 const head=combined.querySelector('.phead');
 head.insertAdjacentHTML('beforeend',choices('mode','显示视野',[['both','叠加'],['camera','相机'],['projector','光机']]));
 const modes=head.querySelector('.display-segments');
 modes.id='viewModes';
 head.append(trigger,menu);
 const segments=head.querySelectorAll('[data-combined-option][type=button]');
 const checks=Object.fromEntries([...menu.querySelectorAll('input')].map(input=>[input.dataset.combinedOption,input]));
 const eyeGroup=menu.querySelector('[data-combined-option="eye"]').parentElement;
 const details=menu.querySelector('.display-dimensions');
 const heading=combined.querySelector('.overview-plot-title h2');
 function syncTitle(){
  const title=combinedTitle();
  const eye=isStereo()&&combinedOptions.mode!=='projector'?combinedOptions.eye:'both';
  const label=eye==='both'?'2D 视野':eye==='left'?'左相机':'右相机';
  if(heading.textContent!==label)heading.textContent=label;
  heading.title=title;
  if(plotDialog.contains(combined))document.getElementById('plotDialogTitle').textContent=title;
 }
 // A scene change can also occur outside this menu, e.g. via a parameter file.
 new MutationObserver(()=>{syncTitle();sync();}).observe(document.getElementById('combinedFootprint'),{attributes:true,attributeFilter:['aria-label']});
 function sync(){
  const o=combinedOptions,stereo=isStereo();
  const singleCamera=o.mode==='camera'&&(!stereo||o.eye!=='both'),singleProjector=o.mode==='projector';
  eyeGroup.hidden=!stereo||singleProjector;
  for(const button of segments)button.setAttribute('aria-pressed',String(o[button.dataset.combinedOption]===button.dataset.value));
  details.parentElement.hidden=!singleCamera&&!singleProjector;
  checks.cameraDimensions.parentElement.hidden=!singleCamera;
  checks.projectorDimensions.parentElement.hidden=!singleProjector;
  checks.overlap.disabled=stereo&&o.eye!=='both';
  checks.overlap.parentElement.hidden=checks.regions.parentElement.hidden=o.mode!=='both';
  checks.sensor.parentElement.hidden=singleProjector;
  const target=!details.parentElement.hidden&&result&&combinedFrames(result)[0];
  const measured=target?.dimensions?FOV.frameAnnotations(target.frame):null;
  details.hidden=!measured;
  checks.section.parentElement.hidden=!measured?.middle;
  checks.splitHeight.parentElement.hidden=!(measured?.heights.length>1);
  checks.totalHeight.parentElement.hidden=!measured?.heights.length;
  checks.horizontal.parentElement.parentElement.hidden=!canAlignCombinedBases();
  for(const [key,input] of Object.entries(checks))input.checked=!input.disabled&&o[key];
 }
 function update(input,value){
  combinedOptions[input.dataset.combinedOption]=value;
  refreshCombinedView();
  syncTitle();
  sync();
  position();
 }
 for(const group of [modes,menu])group.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if(button)update(button,button.dataset.value);
 });
 syncTitle();sync();
 menu.addEventListener('change',event=>update(event.target,event.target.checked));

 // Use the top layer to avoid clipping inside the scrollable workspace and the dialog.
 const native=typeof menu.showPopover==='function';
 if(native)menu.setAttribute('popover','manual');
 menu.hidden=true;
 function position(){
  if(menu.hidden)return;
  const r=trigger.getBoundingClientRect(),w=menu.offsetWidth,h=menu.offsetHeight;
  const roomX=document.documentElement.clientWidth-w-8,roomY=window.innerHeight-h-8;
  const right=r.right+18<=roomX, left=!right&&r.bottom+5>roomY&&r.left-w>=14;
  const x=right?r.right+18:left?r.left-w-6:r.right-w;
  menu.style.left=Math.max(8,Math.min(roomX,x))+'px';
  menu.style.top=Math.max(8,Math.min(roomY,right||left?r.top:r.bottom+5))+'px';
 }
 function close(refocus=false){
  if(menu.hidden)return;
  if(native)menu.hidePopover();
  menu.hidden=true;
  trigger.setAttribute('aria-expanded','false');
  if(refocus)trigger.focus({preventScroll:true});
 }
 trigger.addEventListener('click',()=>{
  if(!menu.hidden)return close(true);
  sync();
  menu.hidden=false;
  if(native)menu.showPopover();
  trigger.setAttribute('aria-expanded','true');
  menu.scrollTop=0;
  position();
  const first=[...menu.querySelectorAll('button[aria-pressed=true],input:enabled')].find(e=>e.getClientRects().length);
  first?.focus({preventScroll:true});
 });
 function dismiss(event){
  if(!menu.hidden&&!menu.contains(event.target)&&event.target!==trigger)close();
 }
 document.addEventListener('pointerdown',dismiss,true);
 document.addEventListener('focusin',dismiss);
 document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!menu.hidden){
   event.preventDefault();
   event.stopPropagation();
   close(true);
  }
 },true);
 document.addEventListener('scroll',event=>{if(!menu.contains(event.target))close();},true);
 window.addEventListener('resize',position);
 window.addEventListener('beforeprint',()=>close());
 plotDialog.addEventListener('plotpanelrestored',()=>close());
}
installCombinedDisplay();
// Readable display values do not round the underlying parameter or export data.
function inputValue(e){if(e.id==='otherWD')return FOV.nominalDistance(state);return get(state,e.dataset.path);}
main.addEventListener('focusin',e=>{const n=e.target;if(!n.matches('input[type="number"]')||n.readOnly||n.dataset.path?.includes('.dof.')||(!n.dataset.path&&n.id!=='otherWD'))return;if(geometryDrafts.has(n))return;const v=inputValue(n);if(Number.isFinite(v)&&n.value!==String(v)){n.value=String(v);n.select();}});
main.addEventListener('focusout',e=>{const n=e.target;if(!n.matches('input[type="number"]')||n.readOnly||n.dataset.path?.includes('.dof.')||(!n.dataset.path&&n.id!=='otherWD'))return;if(!geometryDrafts.has(n))n.value=displayNumber(inputValue(n),n.dataset.path||'');});
// Match the full illustration cards across product lines; keep measurements below them.
const laserPlots=laserMain.querySelector('.laser-plots'),laserMeasures=document.createElement('section');laserMeasures.id='lineOverviewMeasures';laserMeasures.className='panel line-overview-measures';laserMeasures.innerHTML='<div class="phead"><h2>安装与视野尺寸</h2><span class="small">mm · °</span></div><div class="line-measure-columns"></div>';
let laserMeasureSlot=null,laserMeasureGroup=null;
for(const [id,title,caption] of [['lineLayoutInfo','安装关系','X–Z 侧视：实线为视锥边界，虚线为光轴；红线为激光光平面。'],['lineDimensions',document.getElementById('lineFootprint').dataset.shapeTitle||'视野尺寸','尺寸按激光平面内实长计，上高、下高从 Sensor 中心对应位置分别量到上底、下底。']]){
 const info=document.getElementById(id),panel=info.closest('.laser-panel'),group=document.createElement('section'),h=document.createElement('h3');group.className='line-measure-group';h.textContent=title;group.append(h,info);laserMeasures.querySelector('.line-measure-columns').append(group);
 const help=document.createElement('details');help.className='diagram-help';help.innerHTML='<summary>图示说明</summary><p class="caption"></p>';help.querySelector('p').textContent=caption;panel.append(help);
 panel.querySelector('[data-line-zoom]').addEventListener('click',()=>{if(panel.closest('#lineDialog')){laserMeasureSlot=document.createComment('line-measure-position');group.before(laserMeasureSlot);laserMeasureGroup=group;panel.append(group);}});
}
laserPlots.after(laserMeasures);document.getElementById('lineDialog').addEventListener('plotpanelrestored',()=>{if(laserMeasureSlot){laserMeasureSlot.replaceWith(laserMeasureGroup);laserMeasureSlot=laserMeasureGroup=null;}});
for(const status of [document.getElementById('modelInfo'),document.getElementById('lineStatus')]){const title=()=>status.title=status.textContent;title();new MutationObserver(title).observe(status,{childList:true,subtree:true,characterData:true});}

// Reuse the existing controls so their shortcuts, file handlers and export settings stay bound.
const header=document.querySelector('header'),headerRight=header.children[1],structuredActions=headerRight.querySelector(':scope>.actions'),lineActions=header.querySelector('.line-actions'),toolbarSlot=document.createElement('div');
header.classList.add('fov-toolbar');
header.insertBefore(header.querySelector('.product-selector'),headerRight);
structuredActions.classList.add('structured-actions');
toolbarSlot.className='header-toolbar-slot';
headerRight.insertBefore(toolbarSlot,structuredActions);
toolbarSlot.append(structuredActions,lineActions);

function toolbarGroup(label){
 const group=document.createElement('div');
 group.className='toolbar-pair';
 group.setAttribute('role','group');
 group.setAttribute('aria-label',label);
 return group;
}
function arrangeActions(actions, {load,save,undo,redo,format,exportImage,more}){
 const undoButton=document.getElementById(undo),redoButton=document.getElementById(redo);
 const history=toolbarGroup('编辑历史');
 const previousGroup=undoButton.closest('.v10-history');
 (previousGroup||undoButton).before(history);
 history.classList.add('toolbar-history');
 history.append(undoButton,redoButton);
 if(previousGroup)previousGroup.remove();
 for(const [button,label,shortcut] of [[undoButton,'撤销','Ctrl+Z'],[redoButton,'重做','Ctrl+Y']]){
  button.setAttribute('aria-label',label);
  button.title=label+' · '+shortcut;
  button.innerHTML='<svg aria-hidden="true" focusable="false" width="17" height="17" viewBox="0 0 20 20"><path d="M7.6 4 3.5 8.1l4.1 4.1M4.1 8.1h7c3.3 0 5.2 1.7 5.2 4.6 0 1.3-.5 2.5-1.4 3.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
 }
 redoButton.classList.add('toolbar-redo');
 const loadLabel=document.getElementById(load).closest('label');
 const saveButton=document.getElementById(save);
 const files=toolbarGroup('方案文件');
 saveButton.before(files);
 files.append(loadLabel,saveButton);
 loadLabel.tabIndex=0;
 loadLabel.setAttribute('role','button');
 loadLabel.addEventListener('keydown',event=>{
  if(event.key==='Enter'||event.key===' '){event.preventDefault();document.getElementById(load).click();}
 });
 const exportButton=document.getElementById(exportImage);
 const exportGroup=document.createElement('div');
 exportGroup.className='toolbar-export-group';
 exportButton.before(exportGroup);
 exportGroup.append(exportButton,document.getElementById(format));

 const menu=document.createElement('details');
 menu.className='toolbar-more';
 const trigger=document.createElement('summary');
 trigger.textContent='⋯';
 trigger.setAttribute('aria-label','更多操作');
 trigger.title='更多操作';
 const items=document.createElement('div');
 items.className='toolbar-more-items';
 for(const id of more)items.append(document.getElementById(id));
 menu.append(trigger,items);
 actions.append(menu);
 items.addEventListener('click',event=>{
  if(!event.target.closest('button'))return;
  menu.open=false;
  trigger.focus();
 });
 menu.addEventListener('focusout',event=>{
  if(event.relatedTarget&&!menu.contains(event.relatedTarget))menu.open=false;
 });
 const fitMenu=()=>{
  if(menu.open)menu.classList.toggle('align-start',trigger.getBoundingClientRect().right-items.offsetWidth<8);
 };
 menu.addEventListener('toggle',fitMenu);
 window.addEventListener('resize',fitMenu);
 return menu;
}
const moreMenus=[
 arrangeActions(structuredActions,{load:'load',save:'save',format:'imageFormat',exportImage:'svgExport',undo:'undoParameters',redo:'redoParameters',more:['reset','csv','print']}),
 arrangeActions(lineActions,{load:'lineLoad',save:'lineSave',format:'lineFormat',exportImage:'lineExportAll',undo:'lineUndo',redo:'lineRedo',more:['lineReset','lineCSV']})
];
document.addEventListener('click',event=>{
 for(const menu of moreMenus)if(!menu.contains(event.target))menu.open=false;
});
document.addEventListener('keydown',event=>{
 if(event.key!=='Escape')return;
 const menu=moreMenus.find(item=>item.open);
 if(menu){menu.open=false;menu.querySelector('summary').focus();}
});
const toolbarNotice=document.getElementById('toast');
let noticeTimer;
const updateNoticeTitle=()=>{
 clearTimeout(noticeTimer);
 const value=toolbarNotice.textContent;
 toolbarNotice.title=value;
 // Use the active status row so notifications never float over controls or warnings.
 if(value){
  const host=document.body.classList.contains('line-mode')?lineBar:planeBar;
  if(toolbarNotice.parentElement!==host)host.append(toolbarNotice);
 }
 if(value)noticeTimer=setTimeout(()=>{if(toolbarNotice.textContent===value)toolbarNotice.textContent='';},value.length>28?8500:3500);
};
updateNoticeTitle();
new MutationObserver(updateNoticeTitle).observe(toolbarNotice,{childList:true,characterData:true,subtree:true});
const style=document.createElement('style');style.id='overview-first-style';style.textContent=`
#structuredMain .content{gap:10px}
#structuredMain .content>#modelInfo{background:transparent;border:0;padding:0 3px;border-radius:0;color:#8e8e93;line-height:18px;font-size:11px}
.diagram-help{margin:0;flex:none;border-top:1px solid #f3f3f6;border-radius:0}.diagram-help>summary{padding:5px 12px;font-size:10px;line-height:15px}.diagram-help>.caption{margin:0;padding:0 12px 10px;font-size:10px}.plots .layout-panel,.plots .combined-panel{justify-content:flex-start}.plots .diagram-help{margin-top:auto}
.overview-measures>.phead{padding:10px 14px;flex-wrap:wrap;gap:8px}.overview-measures h2{font-size:13px}.overview-measures .legend{font-size:10px;padding:0;gap:10px}.overview-measures>.combined-summaries,.stereo-mode .overview-measures>.combined-summaries{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:6px}.overview-measures>.combined-summaries>div:last-child{grid-column:auto}
#structuredMain .pixel-panel .phead{padding:10px 14px}
#structuredMain .parameter-grid .body{padding:9px 12px 11px}#structuredMain .parameter-grid .phead{gap:7px}#structuredMain .parameter-grid .phead h2{flex:1}
#structuredMain .parameter-grid .fields{row-gap:8px}.parameter-help-trigger{flex:none;width:20px;height:20px;padding:0;border:1px solid #e6e6ec;border-radius:50%;background:#f7f7fa;color:#8e8e93;font-size:11px;line-height:18px}.parameter-help-trigger[aria-expanded="true"]{color:#007aff;border-color:#b9d6ff;background:#f1f7ff}
.parameter-notes{margin-top:10px;border-top:1px solid #efeff4;padding-top:4px;font-size:11px;color:#8e8e93;line-height:1.7}.parameter-notes[hidden]{display:none!important}.parameter-notes h4{font-size:11px;font-weight:600;color:#6e6e78;margin:7px 0 3px}.parameter-notes p,.parameter-notes .small{font-size:11px;line-height:1.7;margin:4px 0}.parameter-notes .caption{padding:0}.parameter-notes>section+section{margin-top:8px}
.expanded-plot>.overview-measures{border:0;border-radius:0;box-shadow:none}.expanded-plot>.overview-measures>.combined-summaries{grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr))}
@media(max-width:760px){#structuredMain .overview-measures .camera-summary-row{grid-template-columns:minmax(0,1fr) 140px;gap:14px}#structuredMain .overview-measures .clearance-grid{gap:8px 10px}}
@media print{#structuredMain .plots .plot,#structuredMain .plots .layout-panel>#layout{height:300px}.diagram-help{display:none}.overview-measures{break-inside:avoid}.parameter-help-trigger{display:none}}
/* One overview canvas and card height, shared by both product lines. */
#structuredMain,#lineMain{--overview-plot-height:clamp(260px,44dvh,470px)}
#lineMain .content{gap:10px}#lineMain .laser-plots{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;align-items:stretch}
#structuredMain .content>#modelInfo,#lineMain .line-overview-bar>#lineStatus:not(.bad){height:18px;min-height:18px;line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:transparent;border:0;padding:0 3px;font-size:11px;color:#8e8e93;border-radius:0}
#lineMain .laser-panel{display:flex;flex-direction:column;min-width:0}
#lineMain .line-plot{height:var(--overview-plot-height);min-height:0;flex:none}#lineMain .laser-panel>.diagram-help{margin-top:auto}
.line-overview-measures>.phead{padding:10px 14px}.line-overview-measures h2{font-size:13px}.line-measure-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.line-measure-group{min-width:0}.line-measure-group>h3{font-size:12px;line-height:16px;font-weight:600;color:#71717a;margin:10px 16px 0}.line-measure-group>.laser-info{gap:9px;padding:10px 16px 13px}.line-measure-group .laser-info strong{font-size:19px}
.line-expanded>.line-measure-group{width:100%;align-self:stretch}
@media(max-width:1100px){#lineMain .laser-info{min-height:0}}
@media(max-width:760px){#structuredMain,#lineMain{--overview-plot-height:300px}#lineMain .laser-plots{grid-template-columns:1fr}.line-measure-columns{grid-template-columns:1fr}.line-measure-columns{gap:0}}
@media print{#structuredMain .plots .plot,#structuredMain .plots .layout-panel>#layout,#lineMain .line-plot{height:300px;min-height:0}.line-overview-measures{break-inside:avoid}}
@media screen and (min-width:721px){
 #lineMain .laser-plots{grid-template-columns:repeat(2,minmax(0,1fr))}
}

`;document.head.append(style);
// Reserve the larger toolbar height using their actual shared width, independent of the active product.
let toolbarWidth=-1;
function sizeToolbars(){const width=toolbarSlot.getBoundingClientRect().width;if(width<1)return;header.classList.add('toolbar-measuring');const height=Math.ceil(Math.max(structuredActions.getBoundingClientRect().height,lineActions.getBoundingClientRect().height));header.classList.remove('toolbar-measuring');toolbarSlot.style.height=height+'px';toolbarWidth=width;}
// Account for wrapped toolbars and status messages without tying chart size to scrolling.
function fitOverviewHeight(){
 if(main.hidden||!plots.getClientRects().length)return;
 const top=plots.getBoundingClientRect().top+window.scrollY+content.scrollTop;
 const room=Math.floor(window.innerHeight-top-10);
 plots.style.setProperty('--overview-room',Math.max(0,room)+'px');
}
const chromeObserver=new ResizeObserver(fitOverviewHeight);
for(const node of [header,planeBar,document.getElementById('error')])chromeObserver.observe(node);
window.addEventListener('resize',fitOverviewHeight);
new MutationObserver(()=>{if(!main.hidden)fitOverviewHeight();}).observe(main,{attributes:true,attributeFilter:['hidden']});
fitOverviewHeight();
sizeToolbars();new ResizeObserver(()=>{if(Math.abs(toolbarSlot.getBoundingClientRect().width-toolbarWidth)>.25)sizeToolbars();}).observe(toolbarSlot);
if(document.fonts?.ready)document.fonts.ready.then(sizeToolbars);
requestAnimationFrame(()=>{drawFootprint();drawLayout();});
})();
// Independent inspector sections keep their position and disclosure state across product switches.
(function(){
 const shortNumber=(value,field='')=>Number.isFinite(value)?displayNumber(value,field):'—';
 function lensSummary(camera){
  if(camera.model==='magnification')return '倍率 '+shortNumber(camera.mag,'camera.mag')+'×';
  return (camera.model==='thin'?'薄透镜':'针孔')+' '+shortNumber(camera.f)+' mm';
 }
 function installChoices(select,title,names,caption=''){
  const wrapper=select.closest('label'),row=document.createElement('div'),group=document.createElement('div');
  row.className='inspector-choice wide'+(caption?' compact-choice':'');
  group.className='inspector-segments';
  group.setAttribute('role','radiogroup');group.setAttribute('aria-label',title);
  if(caption){
   const label=document.createElement('span');label.textContent=caption;row.append(label);
  }
  wrapper.replaceWith(row);
  // Keep the original select and event handlers as the single source for edits and history.
  select.hidden=true;select.setAttribute('aria-label',title);
  row.append(select,group);
  const buttons=[...select.options].map((opt,i)=>{
   const b=document.createElement('button');
   b.type='button';b.textContent=names[i];b.title=opt.textContent;
   b.dataset.choice=opt.value;b.setAttribute('role','radio');
   b.addEventListener('click',()=>{
    if(select.value!==opt.value){
     select.value=opt.value;
     select.dispatchEvent(new Event('input',{bubbles:true}));
     select.dispatchEvent(new Event('change',{bubbles:true}));
    }
    sync();
   });
   group.append(b);return b;
  });
  function sync(){
   buttons.forEach(b=>{
    const selected=b.dataset.choice===select.value;
    b.setAttribute('aria-checked',String(selected));b.tabIndex=selected?0:-1;
   });
  }
  group.addEventListener('keydown',e=>{
   const n=buttons.length,i=buttons.indexOf(e.target);
   const idx=({ArrowRight:i+1,ArrowDown:i+1,ArrowLeft:i-1,ArrowUp:i-1,Home:0,End:n-1})[e.key];
   if(idx===undefined)return;
   e.preventDefault();
   const b=buttons[(idx+n)%n];b.focus();b.click();
  });
  sync();
  return sync;
 }
 function inspectorIcon(anchor){
  const glyphs={
   sceneMode:['#606875','M3 5h5m4 0h5M3 10h9m4 0h1M3 15h2m4 0h8 M8 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M12 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0M5 15a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
   cameraFields:['#0674db','M4 6h2l1.6-2.3h5L14 6h2a2 2 0 0 1 2 2v6.5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM6.7 11a3.3 3.3 0 1 0 6.6 0 3.3 3.3 0 1 0-6.6 0'],
   projectorFields:['#ce7000','M4 5h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM10.2 10a2.6 2.6 0 1 0 5.2 0 2.6 2.6 0 1 0-5.2 0M4.8 9h2.6M4.8 11.5h2.6M5 15v1.5m10-1.5v1.5'],
   lineMountFormula:['#cb4252','M7 3h6v4H7zM10 7v10m-5-1h10M7 8l-4 6m10-6 4 6'],
   lineModelInfo:['#0674db','M2 10a8 8 0 1 0 16 0 8 8 0 1 0-16 0M5.6 10a4.4 4.4 0 1 0 8.8 0 4.4 4.4 0 1 0-8.8 0M9 8.2l-.8.8'],
   lineSensorInfo:['#087e76','M3 3h14v14H3zM3 7.7h14M3 12.3h14M7.7 3v14m4.6-14v14']
  };
  glyphs.cameraFields2=['#9251bc',glyphs.cameraFields[1]];
  const [color,path]=glyphs[anchor.id];
  return `<svg aria-hidden="true" class="inspector-icon" viewBox="0 0 20 20" width="18" height="18" stroke="${color}" stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round" fill="none"><path d="${path}"/></svg>`;
 }
 function subpanel(id,title,content,read){
  const details=document.createElement('details'),summary=document.createElement('summary');
  const name=document.createElement('span'),value=document.createElement('span');
  details.id=id;details.className='inspector-subpanel wide';
  name.textContent=title;value.className='subpanel-value';
  summary.append(name,value);
  content.before(details);details.append(summary,content);
  return ()=>{
   const text=read();if(value.textContent!==text)value.textContent=text;
  };
 }
 function configureInspector(){
  const field=path=>document.querySelector(`[data-path="${path}"]`);
  const modelNames=['针孔近似','薄透镜','参考倍率'];
  const sync=[
   installChoices(group('sceneMode'),'系统模式',['单目','双目'],'系统模式'),
   installChoices(field('wdMode'),'相机前端参考 WD 的定义',['垂直距离','沿光轴'],'相机前端 WD'),
   installChoices(field('projector.model'),'修改光机参考 WD 时保持的参数',['保持倍率','保持 TR'],'改参考 WD 时'),
   installChoices(document.querySelector('[data-line="camera.model"]'),'沙姆镜头成像模型',modelNames)
  ];
  for(const suffix of ['','2']){
   const cp='camera'+suffix,rp='roi'+suffix;
   sync.push(installChoices(field(cp+'.model'),suffix?'右相机成像模型':'相机成像模型',modelNames));
   const body=group('cameraFields'+suffix);
   const f=field(cp+'.f').closest('label');
   f.before(group('singleMag'+suffix));
   sync.push(subpanel('sensorPanel'+suffix,'Sensor 与 ROI',body.querySelector('.sensor-roi-row'),()=>{
    const r=state[rp];
    return (r.rw===r.nx&&r.rh===r.ny?'全幅 ':'开窗 ')+r.rw+' × '+r.rh+' px';
   }));
  }
  const dmd=group('projectorFields').querySelector(':scope > .projector-field-list');
  const tilt=field('projector.yaw').closest('label');
  const pose=document.createElement('div');
  pose.className='projector-pose';
  dmd.before(pose);
  pose.append(tilt,group('projectorCalibration').parentNode);
  sync.push(subpanel('dmdPanel','DMD 与分辨率',dmd,()=>{
   const p=state.projector;
   return shortNumber(p.w,'projector.w')+' × '+shortNumber(p.h,'projector.h')+' mm';
  }));
  const laserROI=document.querySelector('[data-line="heightROI"]').closest('label');
  const laserPitch=document.querySelector('[data-line="camera.pixelPitch"]').closest('label');
  laserPitch.after(laserROI);
  const lineAxis=document.querySelector('[data-line="heightAxis"]').closest('label');
  laserPitch.before(lineAxis);
  const update=()=>sync.forEach(refresh=>refresh());
  update();
  const changes=new MutationObserver(update);
  for(const id of ['cameraTitle','lineStatus','lineModelInfo'])changes.observe(group(id),{childList:true});
 }
 function attachInspector(groups,readState,updateSignal){
  const entries=groups.map(([anchor,summary])=>{
   const panel=anchor.closest('section.panel'),head=panel.querySelector(':scope > .phead');
   const heading=head.querySelector('h2'),body=panel.querySelector(':scope > .body');
   const title=document.createElement('span');
   title.textContent=heading.textContent;
   if(heading.id){title.id=heading.id;heading.removeAttribute('id');}
   const stem='inspector-'+anchor.id;
   title.id=title.id||stem+'-name';
   body.id=body.id||stem+'-fields';
   const button=document.createElement('button');
   button.type='button';button.className='inspector-toggle';
   button.setAttribute('aria-controls',body.id);button.setAttribute('aria-labelledby',title.id);
   const value=document.createElement('span');
   value.className='inspector-summary';value.id=stem+'-summary';
   button.innerHTML=inspectorIcon(anchor);
   button.append(title,value);heading.replaceChildren(button);panel.classList.add('inspector-group');
   return {panel,button,body,title,value,summary,help:head.querySelector('.parameter-help-trigger')};
  });
  function setOpen(entry,open){
   entry.panel.classList.toggle('inspector-closed',!open);
   entry.body.hidden=!open;
   entry.value.hidden=open;
   entry.button.setAttribute('aria-expanded',String(open));
   if(open)entry.button.removeAttribute('aria-describedby');
   else entry.button.setAttribute('aria-describedby',entry.value.id);
  }
  function refresh(){
   const s=readState();
   for(const entry of entries){
    const pending=entry.body.querySelector('[aria-invalid="true"]');
    const name=pending?.closest('label')?.firstChild?.textContent.trim();
    const summary=pending?'待确认'+(name?' · '+name:''):entry.summary(s);
    if(entry.value.textContent!==summary){entry.value.textContent=summary;entry.value.title=summary;}
    if(entry.help)entry.help.setAttribute('aria-label','查看'+entry.title.textContent+'说明');
   }
  }
  const validation=new MutationObserver(refresh);
  for(const entry of entries){
   setOpen(entry,true);
   validation.observe(entry.body,{attributes:true,subtree:true,attributeFilter:['aria-invalid']});
   entry.button.addEventListener('click',()=>{
    setOpen(entry,entry.body.hidden);
    entry.button.scrollIntoView({block:'nearest',inline:'nearest'});
   });
  }
  refresh();
  // These labels are refreshed on edit, undo, reset, file load and scene changes.
  new MutationObserver(refresh).observe(updateSignal(),{childList:true});
 }
 const group=id=>document.getElementById(id);
 const cameraSummary=d=>lensSummary(d)+' · '+shortNumber(d.yaw)+'°';
 attachInspector([
  [group('sceneMode'),s=>(s.scene==='stereo'?'双目':'单目')+' · 名义沿轴 WD '+shortNumber(FOV.nominalDistance(s))+' mm'],
  [group('cameraFields'),s=>cameraSummary(s.camera)],
  [group('cameraFields2'),s=>cameraSummary(s.camera2)],
  [group('projectorFields'),s=>{
   const d=s.projector;
   const model=d.model==='magnification'
    ? '倍率 '+shortNumber(d.mag,'projector.mag')+'×'
    : 'TR '+shortNumber(d.tr,'projector.tr');
   return model+' · '+shortNumber(d.yaw)+'°';
  }]
 ],()=>state,()=>group('cameraTitle'));
 attachInspector([
  [group('lineMountFormula'),s=>'WD '+shortNumber(s.camera.wd)+' mm · '+shortNumber(s.theta)+'°'],
  [group('lineModelInfo'),s=>lensSummary(s.camera)],
  [group('lineSensorInfo'),()=>group('lineROILabel').textContent.replace(' (px)','')+' · '+(document.querySelector('[data-line="heightROI"]').value||'—')+' px']
 ],()=>window.LineLaserApp.getState(),()=>group('lineStatus'));
 configureInspector();
})();
