import type { WorldDocument } from '../../../packages/content/maps/world-document'
export interface Draft { revision:string; document:WorldDocument }
async function database() {
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('bedlock-world-editor',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('drafts')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
}
async function operation<T>(mode:IDBTransactionMode, action:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T> {
  const db=await database()
  try {
    return await new Promise<T>((resolve,reject)=>{
      const transaction=db.transaction('drafts',mode)
      const request=action(transaction.objectStore('drafts'))
      transaction.oncomplete=()=>resolve(request.result)
      transaction.onerror=()=>reject(transaction.error)
      transaction.onabort=()=>reject(transaction.error)
    })
  } finally {db.close()}
}
export const readDraft=(mapId:string)=>operation<Draft|undefined>('readonly',store=>store.get(mapId))
export const writeDraft=(draft:Draft)=>operation('readwrite',store=>store.put(draft,draft.document.mapId))
export const clearDraft=(mapId:string)=>operation('readwrite',store=>store.delete(mapId))
