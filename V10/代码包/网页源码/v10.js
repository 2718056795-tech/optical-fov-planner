'use strict';
// A report always uses the normal panel order, including when the browser prints a modal view.
function managePlotDialog(dialog,getTrigger,restore,redraw){
 let printTrigger=null;
 function restorePanel(focus){
  const trigger=getTrigger();
  if(!trigger)return;
  restore();
  dialog.dispatchEvent(new Event('plotpanelrestored'));
  redraw();
  if(focus)trigger.focus({preventScroll:true});
 }
 dialog.addEventListener('close',()=>{if(!dialog.open)restorePanel(true);});
 window.addEventListener('beforeprint',()=>{
  if(!dialog.open){redraw();return;}
  printTrigger=getTrigger();
  dialog.close();
  restorePanel(false);
 });
 window.addEventListener('afterprint',()=>{
  const trigger=printTrigger;
  printTrigger=null;
  if(trigger?.isConnected)trigger.click();
 });
}
(function(){
const controls=document.createElement('div');controls.className='v10-history';controls.innerHTML='<button id="undoParameters" disabled title="撤销参数修改 · Ctrl+Z">撤销</button><button id="redoParameters" disabled title="重做参数修改 · Ctrl+Y">重做</button>';document.querySelector('.actions').prepend(controls);
// Plane selection is view state, including the copy kept in each scene setup.
function parameterSnapshot(){
 return JSON.stringify(state,(key,value)=>{
  if(key!=='depthRange')return value;
  const {selected,...distances}=value;
  return distances;
 });
}
const snapshots=[parameterSnapshot()];
let historyIndex=0,historyGroup=null,replaying=false;
const isWorkDistanceField=el=>['nearWD','otherWD','farWD'].includes(el?.id);
function hasDraft(){return Boolean(geometryDrafts.size||endpointDraft||nominalDraft);}
function historyButtons(snapshot=parameterSnapshot()){
 const dirty=hasDraft()||snapshot!==snapshots[historyIndex];
 $('undoParameters').disabled=!dirty&&historyIndex===0;
 $('redoParameters').disabled=dirty||historyIndex>=snapshots.length-1;
}
const forwardUpdate=update;
update=function(...args){
 forwardUpdate(...args);
 const next=parameterSnapshot();
 if(!replaying&&!endpointEditing&&result&&next!==snapshots[historyIndex]){
  const el=document.activeElement,group=el?.dataset.path||(isWorkDistanceField(el)?el.id:null);
  snapshots.splice(historyIndex+1);
  if(group&&group===historyGroup&&historyIndex>0)snapshots[historyIndex]=next;
  else{
   snapshots.push(next);
   historyIndex++;
   if(snapshots.length>101){snapshots.shift();historyIndex--;}
  }
  historyGroup=group;
 }
 historyButtons(next);
};
function restoreHistory(snapshot){
 const next=JSON.parse(snapshot);
 for(const mode of ['mono','stereo']){
  const selected=(mode===state.scene?state:state.setups[mode]).depthRange.selected;
  const range=next.setups[mode].depthRange;
  range.selected=range[selected]?selected:'middle';
  if(mode===next.scene)next.depthRange.selected=range.selected;
 }
 historyGroup=null;
 replaying=true;
 try{state=next;sync();update();}
 finally{replaying=false;historyButtons();}
}
$('undoParameters').onclick=()=>{
 if(hasDraft()||parameterSnapshot()!==snapshots[historyIndex])restoreHistory(snapshots[historyIndex]);
 else if(historyIndex>0)restoreHistory(snapshots[--historyIndex]);
 toast('已撤销参数修改');
};
$('redoParameters').onclick=()=>{
 if(historyIndex<snapshots.length-1)restoreHistory(snapshots[++historyIndex]);
 toast('已重做参数修改');
};
document.addEventListener('focusout',()=>historyGroup=null);
document.addEventListener('keydown',e=>{if(!(e.ctrlKey||e.metaKey)||e.altKey)return;const el=e.target;if(el.matches('input,textarea')&&!el.dataset.path&&!isWorkDistanceField(el))return;const k=e.key.toLowerCase();if(k==='z'||k==='y'){e.preventDefault();if(k==='y'||e.shiftKey){if(!$('redoParameters').disabled)$('redoParameters').click();}else if(!$('undoParameters').disabled)$('undoParameters').click();}});
// Move the original panel into a modal, retaining controls and export handlers.
const dialog=document.createElement('dialog');dialog.id='plotDialog';dialog.innerHTML='<div class="plot-dialog-head"><strong id="plotDialogTitle"></strong><button id="closePlotDialog" autofocus>恢复视图 · Esc</button></div><div id="plotDialogBody"></div>';document.body.append(dialog);let expanded=null,placeholder=null,expandTrigger=null;
function redraw(){requestAnimationFrame(()=>{drawFootprint();drawLayout();});}
document.querySelectorAll('.plots>.panel').forEach(panel=>{const button=document.createElement('button');button.className='plot-zoom';button.type='button';button.disabled=!result;button.textContent='放大';button.title='单独放大此图';panel.querySelector('.phead').append(button);button.onclick=()=>{if(expanded||!result)return;expandTrigger=button;placeholder=document.createComment('plot-original-position');panel.before(placeholder);expanded=panel;panel.classList.add('expanded-plot');$('plotDialogTitle').textContent=panel.querySelector('h2').textContent;$('plotDialogBody').append(panel);button.hidden=true;dialog.showModal();redraw();};});
$('closePlotDialog').onclick=()=>dialog.close();
managePlotDialog(dialog,()=>expandTrigger,()=>{
 expanded.classList.remove('expanded-plot');
 placeholder.replaceWith(expanded);
 expandTrigger.hidden=false;
 expanded=placeholder=expandTrigger=null;
},()=>{drawFootprint();drawLayout();});
historyButtons();
})();
