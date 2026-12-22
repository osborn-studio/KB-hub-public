'use client';

type Item={id:string;label:string;kind:string;parents?:string[];domain?:string[];range?:string[];types?:string[];typeIds?:string[];description?:string};
type Schema={classes:Item[];properties:Item[]};
type Link={id:string|null;value:string;relation:string;predicate:string;literal?:boolean};
type Entity=Item&{outgoing:Link[];incoming:Link[]};
const RDF_TYPE='http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const SUBCLASS='http://www.w3.org/2000/01/rdf-schema#subClassOf';
const datatypes:Record<string,string>={string:'文本',date:'日期',decimal:'十进制数值',integer:'整数',boolean:'是或否'};

function ancestors(schema:Schema,id:string,seen=new Set<string>()):Set<string>{
 if(seen.has(id))return seen;
 seen.add(id);schema.classes.find(c=>c.id===id)?.parents?.forEach(p=>ancestors(schema,p,seen));return seen;
}

export function InstanceList({schema,entities,total,focus,select}:{schema:Schema;entities:Item[];total:number;focus:string;select:(id:string)=>void}){
 const concept=schema.classes.find(c=>c.id===focus);
 const items=concept?entities.filter(e=>e.typeIds?.some(t=>ancestors(schema,t).has(concept.id))):entities;
 return <section className="ont-instance-list" aria-label="具体实例列表"><header><div><h2>{concept?concept.label+'的实例':'具体实例'}</h2><p>点击实例查看实际属性值和对象关系。{concept?'包含其子类的实例。':'概念定义类型，实例记录具体对象。'}</p></div><span>已载入 {items.length} 项{!concept&&total>items.length?` / 共 ${total} 项`:''}</span></header><div className="ont-table-wrap"><table><thead><tr><th>实例名称</th><th>所属概念</th><th>查看内容</th></tr></thead><tbody>{items.map(e=><tr key={e.id}><th>{e.label}</th><td>{e.types?.join('、')||'—'}</td><td><button onClick={()=>select(e.id)} aria-label={'查看实例'+e.label}>查看属性与关系</button></td></tr>)}</tbody></table></div>{!items.length&&<p className="ont-local-hint">当前范围暂无实例，可通过“新增实例”添加具体对象。</p>}</section>;
}

export function ElementDetails({entity,schema,entities,select}:{entity:Entity;schema:Schema;entities:Item[];select:(id:string)=>void}){
 const name=(id:string)=>[...schema.classes,...schema.properties,...entities].find(i=>i.id===id)?.label||datatypes[id.split('#').at(-1)||'']||id;
 const link=(id:string)=><button key={id} onClick={()=>select(id)}>{name(id)}</button>;
 const types=entity.outgoing.filter(l=>l.predicate===RDF_TYPE&&schema.classes.some(c=>c.id===l.id));
 if(entity.kind==='class'){
  const lineage=ancestors(schema,entity.id);
  const properties=schema.properties.filter(p=>!p.domain?.length||p.domain.some(d=>lineage.has(d)));
  const parents=entity.outgoing.filter(l=>l.predicate===SUBCLASS&&l.id);
  return <div className="ont-element-details">
   <h4>上位概念</h4>{parents.length?parents.map(p=>link(p.id!)):<p>顶层概念</p>}
   {(['data_property','object_property'] as const).map(kind=><section key={kind}><h4>{kind==='data_property'?'属性定义':'业务关系定义'}</h4>{properties.filter(p=>p.kind===kind).map(p=>{
    const inherited=p.domain?.length&&!p.domain.includes(entity.id);
    return <article key={p.id}><button onClick={()=>select(p.id)}>{p.label}</button><p>{kind==='data_property'?'数据类型：':'关系终点：'}{p.range?.map(name).join('、')||'不限制'}</p><small>{inherited?'继承自 '+p.domain?.filter(d=>lineage.has(d)).map(name).join('、'):p.domain?.length?'在当前概念上定义':'适用于所有概念'}</small></article>;
   })}{!properties.some(p=>p.kind===kind)&&<p>尚未定义</p>}</section>)}
   <p className="ont-detail-hint">这里显示可填写的字段和可建立的关系；具体值在实例中查看。</p>
  </div>;
 }
 if(entity.kind==='instance'){
  const values=entity.outgoing.filter(l=>schema.properties.some(p=>p.id===l.predicate&&p.kind==='data_property'));
  const outgoing=entity.outgoing.filter(l=>schema.properties.some(p=>p.id===l.predicate&&p.kind==='object_property'));
  const incoming=entity.incoming.filter(l=>schema.properties.some(p=>p.id===l.predicate&&p.kind==='object_property'));
  return <div className="ont-element-details"><h4>所属概念</h4>{types.map(t=>link(t.id!))}<h4>属性值</h4>{values.map((v,i)=><article key={i}><small>{v.relation}</small><strong>{v.value==='true'?'是':v.value==='false'?'否':v.value}</strong></article>)}{!values.length&&<p>尚未填写属性值</p>}<h4>对象关系</h4>{outgoing.map((r,i)=><article key={'out'+i}><small>{r.relation} →</small>{r.id?link(r.id):<strong>{r.value}</strong>}</article>)}{incoming.map((r,i)=><article key={'in'+i}><small>被关联：{r.relation} ←</small>{r.id?link(r.id):<strong>{r.value}</strong>}</article>)}{!outgoing.length&&!incoming.length&&<p>尚未连接其他实例</p>}</div>;
 }
 const prop=schema.properties.find(p=>p.id===entity.id);
 return <div className="ont-element-details"><h4>适用概念（起点）</h4>{prop?.domain?.length?prop.domain.map(link):<p>不限制</p>}<h4>{entity.kind==='data_property'?'数据类型':'终点概念'}</h4>{prop?.range?.map(id=>entity.kind==='data_property'?<p key={id}>{name(id)}</p>:link(id))}<p className="ont-detail-hint">{entity.kind==='data_property'?'数据属性保存文字、日期或数字等值。':'对象关系连接两个具体实例；起点和终点由概念定义。'}</p></div>;
}
