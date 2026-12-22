// Runs only inside the trusted plugin document, before upstream code. KnowHub's
// own window and storage API are never patched.
(()=>{
 const scope=window.__KNOWHUB_PLUGIN_SCOPE__;
 if(typeof scope!=='string'||!/^[a-f0-9]+$/.test(scope))throw new Error('Missing plugin storage scope');
 const prefix='kh-dsbot:'+scope+':';
 const originals={localStorage:window.localStorage,sessionStorage:window.sessionStorage};
 const wrappers={};
 for(const kind of Object.keys(originals)){
  const original=originals[kind];
  const keys=()=>Array.from({length:original.length},(_,i)=>original.key(i)).filter(key=>key?.startsWith(prefix));
  const methods={getItem:key=>original.getItem(prefix+String(key)),setItem:(key,value)=>original.setItem(prefix+String(key),String(value)),
   removeItem:key=>original.removeItem(prefix+String(key)),clear:()=>keys().forEach(key=>original.removeItem(key)),
   key:index=>keys()[Number(index)]?.slice(prefix.length)??null};
  wrappers[kind]=new Proxy(original,{
   get:(_target,key)=>key==='length'?keys().length:Object.hasOwn(methods,key)?methods[key]:typeof key==='symbol'?Reflect.get(original,key):methods.getItem(key),
   set:(_target,key,value)=>{methods.setItem(key,value);return true},
   deleteProperty:(_target,key)=>{methods.removeItem(key);return true},
   ownKeys:()=>keys().map(key=>key.slice(prefix.length)),
   getOwnPropertyDescriptor:(_target,key)=>({enumerable:true,configurable:true,value:methods.getItem(key)}),
  });
  Object.defineProperty(window,kind,{configurable:true,get:()=>wrappers[kind]});
 }
 const add=window.addEventListener.bind(window),remove=window.removeEventListener.bind(window),listeners=new WeakMap();
 window.addEventListener=(type,listener,options)=>{
  if(type!=='storage'||!listener)return add(type,listener,options);
  const wrapped=event=>{
   if(event.key!==null&&!event.key.startsWith(prefix))return;
   const mapped=new Event('storage');
   for(const [key,value] of Object.entries({key:event.key?.slice(prefix.length)??null,newValue:event.newValue,oldValue:event.oldValue,url:event.url,storageArea:wrappers.localStorage}))Object.defineProperty(mapped,key,{value});
   if(typeof listener==='function')listener.call(window,mapped);else listener.handleEvent(mapped);
  };
  listeners.set(listener,wrapped);add(type,wrapped,options);
 };
 window.removeEventListener=(type,listener,options)=>remove(type,listeners.get(listener)||listener,options);
})();
