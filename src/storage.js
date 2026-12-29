const DB='docoffice-files';
function database(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore('files',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
export async function files(){const db=await database();return new Promise((resolve,reject)=>{const r=db.transaction('files').objectStore('files').getAll();r.onsuccess=()=>{resolve(r.result);db.close();};r.onerror=()=>reject(r.error);});}
export async function save(file){const db=await database();return new Promise((resolve,reject)=>{const t=db.transaction('files','readwrite');t.objectStore('files').put(file);t.oncomplete=()=>{db.close();resolve();};t.onerror=()=>reject(t.error);});}
export async function remove(id){const db=await database();return new Promise((resolve,reject)=>{const t=db.transaction('files','readwrite');t.objectStore('files').delete(id);t.oncomplete=()=>{db.close();resolve();};t.onerror=()=>reject(t.error);});}
