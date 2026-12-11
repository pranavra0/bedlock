import RAPIER from '@dimforge/rapier3d-compat'
import { Euler, Group, Mesh, MeshBasicMaterial, Object3D, Raycaster, RingGeometry, Vector2, Vector3 } from 'three'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { clone, identity, mapWithDocument, parseDocument, transformPoint, type WorldDocument, type WorldObject } from '../../../packages/content/maps/world-document'
import { groundPosition } from '../../../packages/shared/physics/stage'
import { createCombatWorld, spawnPilot, stepPilot } from '../../../packages/shared/combat/world'
import type { Pilot } from '../../../packages/shared/combat/combatant'
import { resetMovement } from '../../../packages/shared/movement/motor'
import type { Vec3 } from '../../../packages/shared/movement/math'
import { loadScenery, sceneryNames, sceneryModel } from '../assets/scenery'
import { makeStage } from '../environment/stage'
import { addTraversal } from '../environment/traversal-view'
import { documentTraversal } from '../../../packages/content/maps/world-document'
import { Input } from '../input'
import { placement } from '../environment/scenery-view'
import { EditorState } from './state'
import { editorMaps } from './maps'
import { EditorView } from './view'
import { bevelBox, brushTerrain, createObject, objectPath, primitiveNames, setObjectPath, smoothPath, smoothMesh } from './tools'
import { button, element, field, inspector, number, select } from './ui'
import { readDraft, writeDraft, clearDraft } from './draft'
import './style.css'

const xyz=(p:Vec3)=>new Vector3(p.x,p.y,p.z)

export async function startWorldEditor(canvas:HTMLCanvasElement) {
  const mapId=new URLSearchParams(location.search).get('map') ?? 'paradiso'
  const definition=editorMaps[mapId]
  if(!definition)throw new Error(`No world editor definition for ${mapId}`)
  document.title=`${definition.baseMap().name} · Bedlock World Editor`
  const storageURL=`/__world-editor/${mapId}`
  document.body.classList.add('world-editor')
  for(const child of document.querySelectorAll('#game > :not(canvas)')) (child as HTMLElement).hidden=true
  const shell=element('section',undefined,'editor-shell')
  const top=element('header'), left=element('aside',undefined,'editor-left'), right=element('aside',undefined,'editor-right')
  const footer=element('footer'), status=element('span','Loading map…')
  footer.append(status)
  shell.append(top,left,right,footer);document.body.append(shell)
  await Promise.all([RAPIER.init(),loadScenery(definition.scenery)])
  let revision=''
  let loaded=clone(definition.document)
  let diskAvailable=false
  try {
    const response=await fetch(storageURL)
    if(response.ok && response.headers.get('content-type')?.includes('application/json')) {
      const value=await response.json();loaded=parseDocument(value.document);revision=value.revision;diskAvailable=true
    }
  } catch { /* Export/import remains available on static previews. */ }
  const state=new EditorState(loaded)
  const renderTier=new URLSearchParams(location.search).get('quality') === 'low' ? 'low' : 'medium'
  const stage=makeStage(canvas,kit=>{
    for(const object of state.document.objects) definition.drawObject(kit,object,state.document)
    addTraversal(kit,documentTraversal(state.document));definition.drawBackground(kit,state.document)
    // Bake the existing map once, then replace the batched meshes with selectable groups below.
    return root=>{
      for(const child of [...root.children]) {
        child.removeFromParent()
        child.traverse(node=>{if(node instanceof Mesh) node.geometry.dispose()})
      }
    }
  },[0,0,0],renderTier,definition.shadowSpan,1024)
  const view=new EditorView(state.document,stage.materials,definition.drawObject)
  stage.scene.add(view.root)
  const water=new Group()
  stage.scene.add(water)
  // The landscape water is drawn through the same kit as the game.
  const { EnvironmentKit }=await import('../environment/kit')
  const rebuildBackground=()=>{
    for(const child of [...water.children]){child.removeFromParent();child.traverse(node=>{if(node instanceof Mesh && node.geometry.type!=='BoxGeometry')node.geometry.dispose()})}
    const kit=new EnvironmentKit(water,stage.materials)
    definition.drawBackground(kit,state.document);kit.build({bakeShadow:false,drawInk:false})
  }
  rebuildBackground()
  view.update()
  const camera=view.camera
  const spawn=definition.baseMap().practice.spawn
  camera.position.set(spawn.x+18,spawn.y+16,spawn.z+24);camera.lookAt(spawn.x,spawn.y+2,spawn.z-12)
  camera.rotation.order='YXZ'
  const input=new Input(canvas,locked=>{if(!locked && player)stopPlay()},()=>{})
  const syncLook=()=>{const e=new Euler().setFromQuaternion(camera.quaternion,'YXZ');input.yaw=e.y;input.pitch=e.x}
  syncLook()
  const gizmo=new TransformControls(camera,canvas)
  gizmo.setSize(.85)
  stage.scene.add(gizmo.getHelper())
  const proxyMount=new Group(), proxy=new Object3D()
  proxyMount.add(proxy);stage.scene.add(proxyMount)
  const ray=new Raycaster(),mouse=new Vector2(),held=new Set<string>()
  const brush=new Mesh(new RingGeometry(.97,1,64),new MeshBasicMaterial({color:0xffcf78,transparent:true,opacity:.9,depthTest:false,depthWrite:false}))
  brush.rotation.x=-Math.PI/2;brush.renderOrder=30;brush.visible=false;stage.scene.add(brush)
  let selected='',collisionId='',pointIndex=-1,tool='move',dragging=false,painting=false,flatten=0
  let brushRadius=8,brushStrength=8,brushMode='raise',brushHit:{object:WorldObject;point:Vector3}|undefined
  let player:Pilot|undefined, accumulator=0, savedCamera:Vector3|undefined, region='', filter='', snap=false, snapSize=1
  let notice='',saveTimer:ReturnType<typeof setTimeout>|undefined,dirty=false, shadowTimer:ReturnType<typeof setTimeout>|undefined
  const selectedObject=()=>state.document.objects.find(o=>o.id===selected)
  const tell=(text:string)=>{notice=text;status.textContent=text}
  const clearKeys=()=>{held.clear();input.clear()}
  const isTyping=(target:EventTarget|null)=>target instanceof HTMLElement && !!target.closest('input,select,textarea,[contenteditable]')
  const detach=()=>{gizmo.detach();gizmo.getHelper().visible=false}
  const attach=()=>{
    detach()
    const o=selectedObject()
    if(!o || player || tool === 'terrain' || !view.groups.get(o.id)?.visible) return
    proxyMount.position.set(0,0,0);proxyMount.rotation.set(0,0,0);proxyMount.scale.set(1,1,1)
    const c=o.collisions.find(c=>c.id===collisionId),path=objectPath(o)
    if(pointIndex>=0 && path) {
      proxy.position.copy(transformPoint(path[pointIndex],o.transform,o.pivot));proxy.rotation.set(0,0,0);proxy.scale.set(1,1,1)
    } else if(c) {
      proxyMount.position.copy(o.transform.position);proxyMount.rotation.set(o.transform.rotation.x,o.transform.rotation.y,o.transform.rotation.z);proxyMount.scale.copy(o.transform.scale)
      proxy.position.copy(c.transform.position).sub(xyz(o.pivot));proxy.rotation.set(c.transform.rotation.x,c.transform.rotation.y,c.transform.rotation.z);proxy.scale.copy(c.transform.scale)
    } else {
      proxy.position.copy(o.transform.position);proxy.rotation.set(o.transform.rotation.x,o.transform.rotation.y,o.transform.rotation.z);proxy.scale.copy(o.transform.scale)
    }
    proxyMount.updateMatrixWorld(true)
    const terrain=o.visual && 'solid' in o.visual && 'heights' in o.visual.solid
    gizmo.setMode(pointIndex>=0 ? 'translate' : tool === 'rotate' && !terrain ? 'rotate' : tool === 'scale' ? 'scale' : 'translate')
    gizmo.setSpace('world');gizmo.attach(proxy);gizmo.getHelper().visible=true
  }
  const hierarchy=element('div',undefined,'hierarchy'),inspect=element('div')
  right.append(inspect)
  const selection=(id:string,cid='')=>{
    selected=id;collisionId=cid;pointIndex=-1;view.selected=id;view.selectedCollision=cid
    view.visibility();view.selection();drawInspector();drawHierarchy();attach()
  }
  const afterMutation=(ids?:string[],landscapeChanged=false)=>{
    if(landscapeChanged){
      rebuildBackground()
      if(ids)ids=[...new Set([...ids,...state.document.objects.filter(o=>o.visual && 'solid' in o.visual && o.visual.style==='ground').map(o=>o.id)])]
    }
    view.update(ids)
    if(!selectedObject()) {selected=ids?.find(id=>state.document.objects.some(o=>o.id===id)) ?? '';collisionId='';pointIndex=-1}
    view.selected=selected;view.visibility();view.selection();attach();drawInspector();drawHierarchy()
    dirty=state.dirty
    undoButton.disabled=!state.canUndo;redoButton.disabled=!state.canRedo
    saveButton.textContent=dirty ? 'Save map •' : 'Save map'
    notice=dirty ? 'Unsaved edits' : 'Map saved'
    if(saveTimer) clearTimeout(saveTimer)
    saveTimer=setTimeout(()=>{
      void writeDraft({revision,document:clone(state.document)}).then(()=>{restoreButton.hidden=false}).catch(()=>tell('Browser draft storage is unavailable. Save to disk or export your map.'))
    },500)
    if(shadowTimer) clearTimeout(shadowTimer)
    shadowTimer=setTimeout(()=>stage.refreshShadows(),250)
  }
  state.onChange=afterMutation
  const edit=(label:string,action:()=>void)=>state.edit(label,action)
  const drawInspector=()=>inspector(inspect,selectedObject(),collisionId,pointIndex,{
    change:edit,
    collision:id=>{collisionId=id;pointIndex=-1;view.collisions=true;view.visibility();drawInspector();attach()},
    addCollision:()=>{const o=selectedObject();if(!o)return;edit('Add collision',()=>{
      let solid=o.visual && 'solid' in o.visual ? clone(o.visual.solid) : {center:clone(o.pivot),size:{x:6,y:6,z:6},tone:'wall' as const}
      if(o.visual && 'model' in o.visual){
        const model=sceneryModel(o.visual.model.model)
        if(model){const bounds=model.bounds.clone().applyMatrix4(placement(model,o.visual.model))
          const center=bounds.getCenter(new Vector3()),size=bounds.getSize(new Vector3())
          solid={center:{x:center.x,y:center.y,z:center.z},size:{x:Math.max(.1,size.x),y:Math.max(.1,size.y),z:Math.max(.1,size.z)},tone:'wall'}
        }
      }
      const id=`${o.id}/collision-${crypto.randomUUID()}`
      o.collisions.push({id,solid,transform:identity(o.pivot),followsVisual:!!o.visual && 'solid' in o.visual});collisionId=id;view.collisions=true
    })},
    matchCollision:()=>{const o=selectedObject(),c=o?.collisions.find(c=>c.id===collisionId);if(!o || !c)return
      if(o.visual && 'solid' in o.visual) edit('Match collision',()=>{c.solid=clone((o.visual as {solid:typeof c.solid}).solid);c.transform=identity(o.pivot);c.followsVisual=true})
      else tell('Choose a geometry object to copy its visual surface.')
    },
    bevel:()=>{const o=selectedObject();if(!o?.visual || !('solid' in o.visual))return
      const visual=o.visual,rounded=bevelBox(visual.solid,.4)
      if(!rounded){tell('Bevel works on boxes. Use Smooth path for roads and rails.');return}
      edit('Bevel edges',()=>{visual.solid=rounded;visual.smooth=true
        for(const c of o.collisions)if(c.followsVisual)c.solid=clone(rounded)
      })
    },
    smoothMesh:()=>{const o=selectedObject();if(!o?.visual || !('solid' in o.visual))return
      const visual=o.visual,smoothed=smoothMesh(visual.solid);if(!smoothed)return
      edit('Smooth mesh',()=>{visual.solid=smoothed;visual.smooth=true
        for(const c of o.collisions)if(c.followsVisual)c.solid=clone(smoothed)
      })
    },
    smooth:()=>{const o=selectedObject(),path=o && objectPath(o);if(o && path)edit('Smooth path',()=>setObjectPath(o,smoothPath(path,!!o.rail?.loop)))},
    join:()=>joinNearest(),
    points:()=>{view.points=!view.points;pointIndex=view.points ? 0 : -1;view.selection();drawInspector();attach()},
    point:i=>{pointIndex=i;view.points=true;view.selection();drawInspector();attach()},
    addPoint:()=>{const o=selectedObject(),path=o && objectPath(o);if(!o || !path)return
      edit('Insert point',()=>{const p=clone(path),i=Math.max(0,pointIndex),a=p[i],b=p[Math.min(i+1,p.length-1)]
        p.splice(i+1,0,{x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:(a.z+b.z)/2+(i===p.length-1 ? 2 : 0)});setObjectPath(o,p);pointIndex=i+1
      })},
    removePoint:()=>{const o=selectedObject(),path=o && objectPath(o);if(!o || !path || path.length<=2)return
      edit('Remove point',()=>{const p=clone(path);p.splice(Math.max(0,pointIndex),1);setObjectPath(o,p);pointIndex=Math.min(pointIndex,p.length-1)})
    },
  })
  const openRegions=new Map<string,boolean>()
  function drawHierarchy() {
    const scroll=hierarchy.scrollTop
    hierarchy.replaceChildren()
    const objects=state.document.objects.filter(o=>(!region || o.region===region) && (!filter || `${o.name} ${o.id}`.toLowerCase().includes(filter)))
    const fragment=document.createDocumentFragment()
    const groups=new Map<string,HTMLDetailsElement>()
    for(const o of objects) {
      let group=groups.get(o.region)
      if(!group){
        group=element('details');group.open=openRegions.get(o.region) ?? true
        group.append(element('summary',o.region));group.ontoggle=()=>openRegions.set(o.region,group!.open)
        groups.set(o.region,group);fragment.append(group)
      }
      const row=element('div',undefined,'hierarchy-row')
      const visible=button(o.hidden ? '○' : '●',()=>edit('Visibility',()=>{o.hidden=!o.hidden}),o.hidden ? 'Show in editor' : 'Hide in editor')
      const item=button(`${o.rail ? '↝ ' : o.gadget ? '↑ ' : ''}${o.name}`,()=>selection(o.id),o.id)
      item.classList.toggle('selected',o.id===selected)
      item.ondblclick=()=>{view.focus(o.id);syncLook()}
      row.append(visible,item);group.append(row)
    }
    hierarchy.append(fragment);hierarchy.scrollTop=scroll
    objectCount.textContent=`${objects.length} objects`
  }
  function joinNearest() {
    const o=selectedObject(),path=o && objectPath(o);if(!o || !path)return
    let best:{other:WorldObject;a:number;b:number;distance:number}|undefined
    for(const other of state.document.objects) {
      const p=objectPath(other)
      if(other.id===o.id || !p || !!other.rail!==!!o.rail)continue
      for(const a of [0,path.length-1]) for(const b of [0,p.length-1]) {
        const distance=xyz(transformPoint(path[a],o.transform,o.pivot)).distanceTo(xyz(transformPoint(p[b],other.transform,other.pivot)))
        if(!best || distance<best.distance)best={other,a,b,distance}
      }
    }
    if(!best || best.distance>30){tell('No compatible endpoint within 30 units. Move the paths closer first.');return}
    const {other,a,b}=best,otherPath=objectPath(other)!
    edit('Join paths',()=>{
      const p=path.map(p=>xyz(transformPoint(p,o.transform,o.pivot)))
      const q=otherPath.map(p=>xyz(transformPoint(p,other.transform,other.pivot)))
      const join=p[a].clone().add(q[b]).multiplyScalar(.5)
      const ai=a===0 ? 1 : a-1,bi=b===0 ? 1 : b-1
      const tangent=q[bi].clone().sub(p[ai]).normalize()
      const reach=Math.max(.25,Math.min(p[a].distanceTo(p[ai]),q[b].distanceTo(q[bi]))*.5)
      p[a].copy(join);q[b].copy(join);p[ai].copy(join).addScaledVector(tangent,-reach);q[bi].copy(join).addScaledVector(tangent,reach)
      const local=(points:Vector3[],object:WorldObject)=>{
        const group=view.groups.get(object.id)!;group.updateMatrixWorld(true)
        return points.map(v=>{group.worldToLocal(v);v.add(xyz(object.pivot));return {x:v.x,y:v.y,z:v.z}})
      }
      setObjectPath(o,local(p,o));setObjectPath(other,local(q,other))
    })
  }
  const undoButton=button('Undo',()=>state.undo(),'Undo · Ctrl Z'),redoButton=button('Redo',()=>state.redo(),'Redo · Ctrl Shift Z')
  undoButton.disabled=redoButton.disabled=true
  const saveButton=button('Save map',()=>void save(),`Write packages/content/maps/edits/${mapId}.json · Ctrl S`)
  const exportMap=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(state.document,null,2)+'\n'],{type:'application/json'}))
    const a=element('a');a.href=url;a.download=`${mapId}.json`;a.click();URL.revokeObjectURL(url);tell('Map exported')
  }
  let saving=false
  async function save() {
    if(saving)return
    if(!diskAvailable){exportMap();tell(`Static preview: exported map. Replace packages/content/maps/edits/${mapId}.json to apply it.`);return}
    saving=true;saveButton.disabled=true
    try {
      parseDocument(state.document)
      const savedText=JSON.stringify(state.document)
      const response=await fetch(storageURL,{method:'PUT',headers:{'Content-Type':'application/json','X-Bedlock-Editor':'1'},body:JSON.stringify({revision,document:state.document})})
      const result=await response.json();if(!response.ok)throw new Error(result.error ?? 'Save failed')
      revision=result.revision;state.saved=savedText;dirty=state.dirty;saveButton.textContent=dirty ? 'Save map •' : 'Save map'
      if(saveTimer)clearTimeout(saveTimer)
      if(!dirty){void clearDraft(mapId).catch(()=>{});restoreButton.hidden=true}
      else void writeDraft({revision,document:clone(state.document)}).catch(()=>{})
      tell('Saved map to the repository. Restart the game server to load this revision.')
    } catch(error) {tell(error instanceof Error ? error.message : 'Save failed')}
    finally{saving=false;saveButton.disabled=false}
  }
  const replaceDocument=(document:WorldDocument,label:string)=>{
    if(document.mapId!==mapId)throw new Error(`Expected a ${mapId} document`)
    edit(label,()=>{state.document.objects=document.objects;state.document.landscape=document.landscape})
  }
  const importInput=element('input');importInput.type='file';importInput.accept='.json,application/json';importInput.hidden=true
  importInput.onchange=async()=>{const file=importInput.files?.[0];if(!file)return
    try{replaceDocument(parseDocument(JSON.parse(await file.text())),'Import map');tell('Imported. Save map to apply it to the game.')}
    catch(error){tell(error instanceof Error ? error.message : 'Import failed')}
    importInput.value=''
  }
  const restoreButton=button('Recover draft',()=>void (async()=>{
    try {
      const draft=await readDraft(mapId)
      if(!draft)return
      replaceDocument(parseDocument(draft.document),'Recover draft')
      tell(draft.revision===revision ? 'Recovered browser draft' : 'Recovered an older browser draft. Review it before saving over the disk map.')
    } catch {tell('Could not recover browser draft')}
  })())
  restoreButton.hidden=true
  void readDraft(mapId).then(draft=>{restoreButton.hidden=!draft}).catch(()=>{})
  const tools=element('div',undefined,'tool-buttons')
  const toolButtons=new Map<string,HTMLButtonElement>()
  const setTool=(value:string)=>{tool=value;pointIndex=-1;brush.visible=false
    for(const [key,b] of toolButtons)b.classList.toggle('active',key===value)
    attach()
  }
  for(const [value,label] of [['move','Move · W'],['rotate','Rotate · E'],['scale','Scale · R'],['terrain','Terrain']]) {
    const b=button(label,()=>setTool(value));tools.append(b);toolButtons.set(value,b)
  }
  const duplicate=()=>{const o=selectedObject();if(!o)return
    const copy=clone(o);copy.id=`object/${crypto.randomUUID()}`;copy.name+=' copy';copy.transform.position.x+=snap ? snapSize : 2
    for(const c of copy.collisions){delete c.order;c.id=`${copy.id}/collision-${crypto.randomUUID()}`}
    if(copy.rail)copy.rail.id=copy.id;if(copy.gadget)copy.gadget.id=copy.id
    edit('Duplicate',()=>state.document.objects.push(copy));selection(copy.id)
  }
  const remove=()=>{if(selected)edit('Delete object',()=>{state.document.objects=state.document.objects.filter(o=>o.id!==selected)})}
  const playButton=button('▶ Play here · F5',()=>togglePlay())
  top.append(element('strong','BEDLOCK / WORLD'),tools,button('Duplicate',duplicate,'Duplicate · Ctrl D'),button('Delete',remove),undoButton,redoButton,saveButton,button('Export',exportMap),button('Import',()=>importInput.click()),restoreButton,playButton,importInput)
  const search=element('input');search.type='search';search.placeholder='Find objects…';search.oninput=()=>{filter=search.value.toLowerCase();drawHierarchy()}
  const objectCount=element('small')
  const regionSelect=select(['',...new Set(state.document.objects.map(o=>o.region))].sort(),'',value=>{region=value;view.region=value;view.visibility();attach();drawHierarchy()})
  const checks=element('div',undefined,'view-controls')
  const check=(label:string,value:boolean,change:(v:boolean)=>void)=>{
    const input=element('input');input.type='checkbox';input.checked=value;input.onchange=()=>change(input.checked);return field(label,input)
  }
  checks.append(check('Collisions',false,v=>{view.collisions=v;view.visibility()}),check('Collision only',false,v=>{view.onlyCollisions=v;view.visibility()}),
    check('Isolate selected',false,v=>{view.isolate=v;view.visibility();view.selection();attach()}),check('Snap',false,v=>{snap=v;updateSnap()}),field('Grid size',number(snapSize,n=>{snapSize=Math.max(.1,n);updateSnap()})))
  function updateSnap(){gizmo.setTranslationSnap(snap ? snapSize : null);gizmo.setRotationSnap(snap ? Math.PI/12 : null);gizmo.setScaleSnap(snap ? .1 : null)}
  left.append(element('h2','Scene'),search,field('Region',regionSelect),checks,button('Focus selected · F',()=>{view.focus(selected);syncLook()}),objectCount,hierarchy)
  const library=element('details');library.open=true;library.append(element('summary','Asset library'))
  const assetSelect=select([...primitiveNames,...sceneryNames().sort()],primitiveNames[0],()=>{})
  const create=()=>{
    const direction=camera.getWorldDirection(new Vector3())
    const position=camera.position.clone().addScaledVector(direction,12)
    if(snap)for(const axis of ['x','y','z'] as const)position[axis]=Math.round(position[axis]/snapSize)*snapSize
    const o=createObject(assetSelect.value,position,region || 'custom')
    edit('Create object',()=>state.document.objects.push(o));selection(o.id)
  }
  library.append(assetSelect,button('Create in front of camera',create));left.append(library)
  const terrainPanel=element('details');terrainPanel.open=true;terrainPanel.append(element('summary','Terrain brush'))
  terrainPanel.append(field('Mode',select(['raise','lower','flatten','smooth'],brushMode,v=>{brushMode=v;setTool('terrain')})),
    field('Radius',number(brushRadius,v=>{brushRadius=Math.max(1,v)})),field('Strength / second',number(brushStrength,v=>{brushStrength=Math.max(.1,v)})),
    button('Use terrain brush',()=>setTool('terrain')),element('p','Paint on ground. Flatten samples height at stroke start. Shift lowers.'))
  left.append(terrainPanel)
  const help=element('details');help.append(element('summary','Controls'),element('p','Right mouse + WASD: fly. Q/E: down/up. Shift: faster. Wheel: fly speed. Click: select. Double-click: focus. W/E/R: move/rotate/scale. F: focus. Delete: remove. Ctrl D: duplicate. Ctrl Z / Shift Z: undo/redo. F5: play here. Esc: return to editing. Visibility and isolation affect only the editor.'))
  left.append(help)
  async function requestLock(){try{await canvas.requestPointerLock()}catch{tell('Click the viewport to capture the mouse.')}}
  function togglePlay() {
    if(player){stopPlay();return}
    try {
      const map=mapWithDocument(definition.baseMap(),state.document,definition.fallDeath)
      const world=createCombatWorld(map)
      savedCamera=camera.position.clone()
      const feet=camera.position.clone();feet.y-=1.6
      player=spawnPilot(world,feet,{spawnYaw:input.yaw,spawnPitch:input.pitch})
      view.root.visible=true
      for(const group of view.groups.values()) {group.visible=true;group.getObjectByName('Visual')!.visible=true;group.getObjectByName('Collision')!.visible=false;const marker=group.getObjectByName('Marker');if(marker)marker.visible=false}
      view.handles.visible=false;view.outline.visible=false;brush.visible=false;detach()
      shell.classList.add('playing');playButton.textContent='■ Return to editor · Esc';clearKeys();accumulator=0
      tell('Playtesting current edits · Esc returns to editor');void requestLock()
    } catch(error){tell(error instanceof Error ? error.message : 'Could not start playtest')}
  }
  function stopPlay() {
    if(!player)return
    camera.position.copy(player.movement.position).add(new Vector3(0,1.6,0));player.world.terrain.free();player=undefined;savedCamera=undefined
    document.exitPointerLock();clearKeys();shell.classList.remove('playing');playButton.textContent='▶ Play here · F5'
    view.handles.visible=true;view.visibility();view.selection();attach();tell('Editing at playtest location')
  }
  gizmo.addEventListener('dragging-changed',event=>{
    dragging=!!event.value
    if(dragging)state.begin(pointIndex>=0 ? 'Move path point' : collisionId ? 'Adjust collision' : 'Transform object')
    else state.commit()
  })
  gizmo.addEventListener('objectChange',()=>{
    const o=selectedObject();if(!o || !dragging)return
    const path=objectPath(o)
    if(pointIndex>=0 && path) {
      const p=proxy.position.clone(),group=view.groups.get(o.id)!
      group.worldToLocal(p);p.add(xyz(o.pivot));const points=clone(path);points[pointIndex]={x:p.x,y:p.y,z:p.z};setObjectPath(o,points);view.update([o.id])
    } else {
      const c=o.collisions.find(c=>c.id===collisionId),target=c?.transform ?? o.transform
      target.position={x:proxy.position.x+(c ? o.pivot.x : 0),y:proxy.position.y+(c ? o.pivot.y : 0),z:proxy.position.z+(c ? o.pivot.z : 0)}
      target.rotation={x:proxy.rotation.x,y:proxy.rotation.y,z:proxy.rotation.z}
      target.scale={x:Math.max(.01,proxy.scale.x),y:Math.max(.01,proxy.scale.y),z:Math.max(.01,proxy.scale.z)}
      if(c)view.update([o.id]);else{view.pose(o);view.selection()}
    }
  })
  const pointerRay=(event:PointerEvent)=>{
    const rect=canvas.getBoundingClientRect();mouse.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1)
    ray.setFromCamera(mouse,camera)
  }
  const objectHit=(event:PointerEvent,terrainOnly=false)=>{
    pointerRay(event)
    const candidates=[...view.groups].filter(([id,g])=>g.visible && (!terrainOnly || (()=>{const o=state.document.objects.find(o=>o.id===id);return !!o?.visual && 'solid' in o.visual && 'heights' in o.visual.solid})())).map(([,g])=>g)
    for(const hit of ray.intersectObjects(candidates,true)) {
      let visible=true
      for(let ancestor:Object3D|null=hit.object;ancestor;ancestor=ancestor.parent) if(!ancestor.visible) {visible=false;break}
      if(!visible)continue
      let node:Object3D|null=hit.object,cid=''
      while(node && !node.userData.objectId){cid=node.userData.collisionId ?? cid;node=node.parent}
      if(node){const object=state.document.objects.find(o=>o.id===node!.userData.objectId);if(object)return{object,point:hit.point,collisionId:cid}}
    }
    return undefined
  }
  const updateBrush=(event:PointerEvent)=>{
    brushHit=objectHit(event,true)
    brush.visible=!!brushHit
    if(brushHit){brush.position.copy(brushHit.point).add(new Vector3(0,.08,0));brush.scale.setScalar(brushRadius)}
  }
  let flySpeed=26,lastBrush=0
  canvas.addEventListener('pointerdown',event=>{
    if(player){if(!input.locked)void requestLock();return}
    if(event.button===2){clearKeys();syncLook();void requestLock();return}
    if(event.button!==0 || dragging || gizmo.axis || input.locked)return
    if(tool==='terrain'){
      updateBrush(event)
      if(!brushHit)return
      selection(brushHit.object.id);painting=true;state.begin('Terrain stroke')
      const local=brushHit.point.clone(),group=view.groups.get(selected)!
      group.worldToLocal(local);local.add(xyz(brushHit.object.pivot));flatten=local.y;lastBrush=0;canvas.setPointerCapture(event.pointerId);paint(.08);return
    }
    pointerRay(event)
    const handle=ray.intersectObjects(view.handles.children)[0]
    if(handle){pointIndex=handle.object.userData.pointIndex;drawInspector();attach();return}
    const hit=objectHit(event)
    if(hit)selection(hit.object.id,hit.collisionId)
    else selection('')
  })
  canvas.addEventListener('pointermove',event=>{if(!player && tool==='terrain' && !input.locked)updateBrush(event)})
  window.addEventListener('pointerup',event=>{
    if(event.button===2 && !player && input.locked)document.exitPointerLock()
    if(painting){painting=false;state.commit()}
  })
  canvas.addEventListener('dblclick',()=>{if(!player && selected){view.focus(selected);syncLook()}})
  canvas.addEventListener('wheel',event=>{if(!player){event.preventDefault();flySpeed=Math.max(2,Math.min(240,flySpeed*(event.deltaY>0 ? .8 : 1.25)))}},{passive:false})
  function paint(dt:number) {
    if(!brushHit)return
    const o=brushHit.object,point=brushHit.point.clone(),group=view.groups.get(o.id)!
    group.worldToLocal(point);point.add(xyz(o.pivot))
    brushTerrain(state.document,o,point,brushRadius/Math.max(.01,o.transform.scale.x),brushStrength*dt,held.has('ShiftLeft') ? 'lower' : brushMode,flatten)
    view.update([o.id])
  }
  window.addEventListener('keydown',event=>{
    if(isTyping(event.target))return
    held.add(event.code)
    if(event.code==='Escape'){if(player)stopPlay();else{document.exitPointerLock();if(painting){painting=false;state.commit()}};return}
    if(event.code==='F5'){event.preventDefault();if(!event.repeat)togglePlay();return}
    if(player || input.locked || event.repeat)return
    const mod=event.ctrlKey || event.metaKey
    if(mod && event.code==='KeyS'){event.preventDefault();void save()}
    else if(mod && event.code==='KeyZ'){event.preventDefault();if(event.shiftKey)state.redo();else state.undo()}
    else if(mod && event.code==='KeyY'){event.preventDefault();state.redo()}
    else if(mod && event.code==='KeyD'){event.preventDefault();duplicate()}
    else if(event.code==='Delete' || event.code==='Backspace'){event.preventDefault();remove()}
    else if(event.code==='KeyF'){view.focus(selected);syncLook()}
    else if(event.code==='KeyW')setTool('move')
    else if(event.code==='KeyE')setTool('rotate')
    else if(event.code==='KeyR')setTool('scale')
  })
  window.addEventListener('keyup',event=>held.delete(event.code))
  window.addEventListener('blur',()=>{clearKeys();if(painting){painting=false;state.commit()}})
  window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue=''}})
  const resize=()=>{const w=innerWidth,h=innerHeight;stage.resize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix()}
  window.addEventListener('resize',resize);resize();drawHierarchy();drawInspector();setTool('move')
  tell('Right mouse + WASD to fly · Click an object to edit · F5 to play here')
  let previous=performance.now(),lastStatus=0
  const frame=(now:number)=>{
    const dt=Math.min(.1,(now-previous)/1000);previous=now
    if(input.locked)camera.rotation.set(input.pitch,input.yaw,0,'YXZ')
    if(player){
      accumulator+=dt
      while(accumulator>=1/60){
        stepPilot(player,{movement:input.sample(),combat:input.sampleCombat(),aim:input.sampleAim()});accumulator-=1/60
      }
      if(player.movement.position.y<definition.fallDeath){
        const ground=groundPosition(player.world.terrain,{x:savedCamera?.x ?? spawn.x,y:180,z:savedCamera?.z ?? spawn.z},260)
        resetMovement(player.movement,ground ?? spawn)
      }
      camera.position.copy(player.movement.position).add(new Vector3(0,player.movement.height*.9,0))
      player.world.events.length=0
    } else if(input.locked && !dragging && !painting){
      const move=new Vector3(Number(held.has('KeyD'))-Number(held.has('KeyA')),0,Number(held.has('KeyS'))-Number(held.has('KeyW')))
      move.applyQuaternion(camera.quaternion);move.y+=Number(held.has('KeyE'))-Number(held.has('KeyQ'))
      if(move.lengthSq()>0)camera.position.addScaledVector(move.normalize(),dt*flySpeed*(held.has('ShiftLeft') ? 3 : 1))
    }
    if(painting && now-lastBrush>70){paint(Math.min(.12,lastBrush ? (now-lastBrush)/1000 : .07));lastBrush=now}
    if(now-lastStatus>250){
      if(player)status.textContent=`PLAY · ${player.movement.mode} · ${Math.hypot(player.movement.velocity.x,player.movement.velocity.z).toFixed(1)} u/s · Fuel ${Math.round(player.movement.rocket.fuel)} · Esc: return`
      else status.textContent=`${notice}  |  XYZ ${camera.position.x.toFixed(1)}, ${camera.position.y.toFixed(1)}, ${camera.position.z.toFixed(1)}`
      lastStatus=now
    }
    stage.render(camera,now/1000);requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
