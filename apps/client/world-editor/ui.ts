import { identity, type Transform, type WorldObject } from '../../../packages/content/maps/world-document'
import { objectPath, setObjectPath } from './tools'

export const element = <K extends keyof HTMLElementTagNameMap>(tag:K, text?:string, className?:string) => {
  const node=document.createElement(tag); if(text) node.textContent=text; if(className) node.className=className; return node
}
export function button(text:string, action:()=>void, title=text) {
  const b=element('button',text);b.type='button';b.title=title;b.onclick=action;return b
}
export function select(options:readonly string[],value:string,change:(v:string)=>void) {
  const input=element('select')
  for(const value of options) {const option=element('option',value || 'All regions');option.value=value;input.append(option)}
  input.value=value;input.onchange=()=>change(input.value);return input
}
export function field(label:string,input:HTMLElement) {const root=element('label');root.append(element('span',label),input);return root}
export function number(value:number,change:(value:number)=>void,step=.1) {
  const input=element('input');input.type='number';input.step=String(step);input.value=String(Math.round(value*10000)/10000)
  input.onchange=()=>{const value=Number(input.value);if(Number.isFinite(value)) change(value)};return input
}
export interface InspectorActions {
  change:(label:string,action:()=>void)=>void
  collision:(id:string)=>void
  addCollision:()=>void
  matchCollision:()=>void
  bevel:()=>void
  smoothMesh:()=>void
  smooth:()=>void
  join:()=>void
  points:()=>void
  point:(index:number)=>void
  addPoint:()=>void
  removePoint:()=>void
}
export function inspector(root:HTMLElement,object:WorldObject|undefined,collisionId:string,pointIndex:number,actions:InspectorActions) {
  root.replaceChildren(element('h2','Inspector'))
  if(!object) {root.append(element('p','Select an object in the scene or hierarchy.'));return}
  const change=(label:string,action:()=>void)=>actions.change(label,action)
  const name=element('input');name.value=object.name;name.onchange=()=>change('Rename',()=>{object.name=name.value})
  root.append(field('Name',name),element('small',object.id,'object-id'))
  const collision=object.collisions.find(c=>c.id === collisionId)
  const target=collision?.transform ?? object.transform
  root.append(field('Edit',select(['Object',...object.collisions.map(c=>c.id)],collision?.id ?? 'Object',value=>actions.collision(value === 'Object' ? '' : value))))
  const terrain=object.visual && 'solid' in object.visual && 'heights' in object.visual.solid
  for(const [key,label] of [['position','Position'],['rotation','Rotation °'],['scale','Scale']] as const) {
    const row=element('div',undefined,'vector')
    for(const axis of ['x','y','z'] as const) {
      const value=key === 'rotation' ? target[key][axis]*180/Math.PI : target[key][axis]
      const input=number(value,n=>change(label,()=>{target[key][axis]=key === 'rotation' ? n*Math.PI/180 : key === 'scale' ? Math.max(.01,n) : n}))
      input.setAttribute('aria-label',`${label} ${axis.toUpperCase()}`)
      if(terrain && key === 'rotation') input.disabled=true
      row.append(field(axis.toUpperCase(),input))
    }
    root.append(field(label,row))
  }
  if(collision) {
    if(object.visual && 'solid' in object.visual){
      const follow=element('input');follow.type='checkbox';follow.checked=!!collision.followsVisual
      follow.onchange=()=>change('Collision relationship',()=>{collision.followsVisual=follow.checked;if(follow.checked && object.visual && 'solid' in object.visual)collision.solid=JSON.parse(JSON.stringify(object.visual.solid))})
      root.append(field('Follow visual geometry',follow))
    }
    root.append(button('Match visual',actions.matchCollision),button('Remove collision',()=>change('Remove collision',()=>{object.collisions=object.collisions.filter(c=>c.id!==collision.id);actions.collision('')})))
    const s=collision.solid
    if('size' in s && !('heights' in s)) {
      const row=element('div',undefined,'vector')
      for(const axis of ['x','y','z'] as const) row.append(field(axis,number(s.size[axis],n=>change('Collision size',()=>{s.size[axis]=Math.max(.01,n);collision.followsVisual=false}))))
      root.append(field('Collision dimensions',row))
    }
  } else root.append(button('Add collision',actions.addCollision))
  const visual=object.visual
  if(visual && 'solid' in visual) {
    const solid=visual.solid
    const tones=['floor','bank','steel','deck','ramp','ledge','wall','facade','oxide','terrain','cliff']
    root.append(field('Material',select(tones,solid.tone,t=>change('Material',()=>{solid.tone=t as typeof solid.tone}))))
    if('path' in solid) {
      for(const key of ['width','curl','thickness'] as const) root.append(field(key,number(solid[key] ?? 0,n=>change('Surface shape',()=>{
        solid[key]=Math.max(key === 'curl' ? 0 : .05,n)
        for(const c of object.collisions) if(c.followsVisual) c.solid=JSON.parse(JSON.stringify(solid))
      }))))
      root.append(field('Profile',select(['road','halfpipe','quarterpipe'],solid.profile,p=>change('Profile',()=>{
        solid.profile=p as typeof solid.profile
        for(const c of object.collisions) if(c.followsVisual) c.solid=JSON.parse(JSON.stringify(solid))
      }))))
    }
    if(!terrain) {
      if('vertices' in solid)root.append(button('Smooth mesh geometry',actions.smoothMesh))
      else if(!('path' in solid))root.append(button('Bevel box edges',actions.bevel))
    }
  }
  if(object.rail) root.append(field('Rail type',select(['express','urban','sky','stunt','subway'],object.rail.kind,kind=>change('Rail type',()=>{object.rail!.kind=kind as typeof object.rail.kind}))))
  const path=objectPath(object)
  if(path) {
    root.append(element('h3','Path'),button('Edit path points',actions.points),button('Smooth path',actions.smooth),button('Join nearest endpoint',actions.join))
    const chosen=Math.max(0,Math.min(pointIndex,path.length-1))
    root.append(field(`Point / ${path.length}`,number(chosen+1,n=>actions.point(Math.max(0,Math.min(path.length-1,Math.round(n)-1))),1)))
    const row=element('div',undefined,'vector')
    for(const axis of ['x','y','z'] as const) row.append(field(axis,number(path[chosen][axis],n=>change('Path point',()=>{const next=path.map(p=>({...p}));next[chosen][axis]=n;setObjectPath(object,next)}))))
    root.append(row,button('Insert point after',actions.addPoint),button('Remove point',actions.removePoint))
  }
  if(object.gadget) {
    const gadget=object.gadget
    root.append(element('h3','Traversal'))
    for(const key of ['radius','speed','kick','flight','grip'] as const) if(key in gadget) {
      const record=gadget as unknown as Record<string,number>
      root.append(field(key,number(record[key],n=>change('Traversal tuning',()=>{record[key]=Math.max(.01,n)}))))
    }
    for(const key of ['direction','velocity','axis','target','to'] as const) if(key in gadget) {
      const record=gadget as unknown as Record<string,{x:number;y:number;z:number}>
      const row=element('div',undefined,'vector')
      for(const axis of ['x','y','z'] as const) row.append(field(axis,number(record[key][axis],n=>change('Traversal vector',()=>{record[key][axis]=n}))))
      root.append(field(key,row))
    }
  }
  root.append(button('Reset transform',()=>change('Reset transform',()=>{
    const value:Transform=identity(object.pivot)
    if(collision) collision.transform=value;else object.transform=value
  })))
}
