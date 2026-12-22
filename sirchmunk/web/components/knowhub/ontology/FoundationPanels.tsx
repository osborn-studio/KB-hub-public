'use client';

type Item={id:string;label:string;kind:string;types?:string[]};
type Model={id:string;name:string;template?:string};

export function HarrisLearning({schema,entities,total,select}:{schema:{classes:Item[];properties:Item[]};entities:Item[];total:number;select:(id:string)=>void}){
 const retail=schema.classes.find(c=>c.id.endsWith('/RetailDepositAccount'));
 const customer=schema.classes.find(c=>c.id.endsWith('/CustomerLegalEntity'));
 return <section className="ont-learning">
  <header><span className="ont-eyebrow">从定义到具体数据</span><h2>用一个账户理解四要素</h2><p>概念说明类型，关系连接对象，属性定义字段，实例填写具体值。</p></header>
  <ol className="ont-learning-steps">
   <li><span>01</span><div><h3>概念：这是什么类型</h3><p>“零售存款账户”是一种“存款账户”；“客户法人”是一种“法人实体”。当前有 {schema.classes.length} 个概念。</p>{retail&&<button onClick={()=>select(retail.id)}>查看零售存款账户及继承属性</button>}{customer&&<button onClick={()=>select(customer.id)}>查看客户法人</button>}</div></li>
   <li><span>02</span><div><h3>关系：它与谁有关</h3><p>继承表达“是一种”。业务关系连接对象，例如“存款账户 → 账户持有人 → 法人实体”，在实例中体现为具体账户连接到具体公司。</p>{schema.properties.filter(p=>p.kind==='object_property').map(p=><button key={p.id} onClick={()=>select(p.id)}>查看{p.label}关系定义</button>)}</div></li>
   <li><span>03</span><div><h3>属性：可以填写什么信息</h3><p>账户编号为文本、开户日期为日期、法定名称为文本。子类沿用适用于上位概念的属性，具体值在实例中查看。</p><div className="ont-learning-property-links">{schema.properties.filter(p=>p.kind==='data_property').map(p=><button key={p.id} onClick={()=>select(p.id)}>查看{p.label}定义</button>)}</div></div></li>
   <li><span>04</span><div><h3>实例：实际是什么对象</h3><p>预置教学示例：测试存款账户 A 的编号为 DEMO-001，开户日期为 2026-01-15，持有人为测试客户公司 B。编辑后的实际值以对象详情为准。</p></div></li>
  </ol>
  <div className="ont-learning-instances"><h3>当前实例 <small>{total} 个</small></h3><p>点击账户查看属性值，再点击持有人跳转到公司；公司详情也显示关联它的账户。</p><ul>{entities.map(e=><li key={e.id}><div><strong>{e.label}</strong><span>{e.types?.join('、')}</span></div><button onClick={()=>select(e.id)}>查看属性与关系</button></li>)}</ul>{!entities.length&&<p>当前暂无实例，可在基础本体页新增。</p>}</div>
  <p className="ont-learning-note">账户和公司均为模拟数据。子类、关系、属性和实例均为本地教学扩展；法人持有零售账户是简化教学假设，真实准入与约束需按业务定义。未加载完整标准公理。</p>
 </section>;
}

export function MiniLearning({entities,total,schema,select}:{entities:Item[];total:number;schema:{classes:Item[]};select:(id:string)=>void}){
 const account=schema.classes.find(c=>c.id.endsWith('/DepositAccount'));
 const retail=schema.classes.find(c=>c.id.endsWith('/RetailDepositAccount'));
 return <section className="ont-learning">
  <header><span className="ont-eyebrow">从类型到具体对象</span><h2>用一个账户理解本体</h2><p>概念说明“这是什么”，属性说明“它与谁有关、有哪些值”，实例表示一个具体对象。</p></header>
  <ol className="ont-learning-steps">
   <li><span>01</span><div><h3>先认识标准概念</h3><p>存款账户、法律主体、法人实体、货币金额和币种是本例选取的基础概念。标准标识与原文定义可在“标准定义”中核对。</p>{account&&<button onClick={()=>select(account.id)}>查看{account.label}</button>}</div></li>
   <li><span>02</span><div><h3>再扩展自己的子类</h3><p>本地定义“零售存款账户”，并声明它是一种“存款账户”。“是一种”表示类别继承；“账户持有人”则是连接两个对象的业务关系。</p>{retail&&<button onClick={()=>select(retail.id)}>查看{retail.label}</button>}</div></li>
   <li><span>03</span><div><h3>最后连接实例、填写属性</h3><p>甲的零售账户 → 账户持有人 → 演示客户甲；该账户 → 开户机构 → 演示银行；该账户 → 账户余额 → 12,000元 → 使用币种 → 人民币。账户编号和金额数值是数据属性的值。</p><p>这些是预置教学例子。修改后的当前名称、值和关联，以对象详情为准。</p></div></li>
  </ol>
  <div className="ont-learning-instances"><h3>当前本体的实例 <small>{total} 个</small></h3><p>点击对象可回到关系图。你也可以通过“新增实例”和“连接实例”创建自己的例子。</p><ul>{entities.map(e=><li key={e.id}><div><strong>{e.label}</strong><span>{e.types?.join('、')}</span></div><button onClick={()=>select(e.id)}>查看关系</button></li>)}</ul></div>
  <p className="ont-learning-note">所有客户、银行、账户和余额均为演示数据。Mini 是本地教学摘录，不是完整 FIBO，也不是 FIBO 官方发行版本的名称。</p>
 </section>;
}

export function BusinessExtension({models,choose,create,harris=false}:{models:Model[];choose:(id:string)=>void;create:()=>void;harris?:boolean}){
 const business=models.filter(m=>m.template==='restaurant');
 return <section className="ont-learning">
  <header><span className="ont-eyebrow">理解基础以后</span><h2>把业务接到通用概念上</h2><p>先明确金融对象的含义，再补充场景中的概念、关系与规则，最后接入具体项目数据。</p></header>
  <ol className="ont-learning-steps">
   <li><span>01</span><div><h3>通用概念</h3><p>复用适用的标准标识和定义，例如主体、账户、货币金额与币种。当前 Mini 展示少量概念，完整标准还包含更多定义和约束。</p></div></li>
   <li><span>02</span><div><h3>财务场景扩展</h3><p>按需要增加财务报表、报告期间、指标或门店月损益。会计科目属于具体场景的内容；顶层对象从通用金融概念出发。</p></div></li>
   <li><span>03</span><div><h3>项目实例与数据</h3><p>在定义清楚后，再加入某家公司、某份报表、某个账户与具体金额，并记录期间、口径和来源。</p></div></li>
  </ol>
  {harris&&<p className="ont-learning-note">先理解两组标准概念与演示子类，再扩展具体业务。以下餐饮模型为独立示例，尚未与基础 Mini 建立业务映射。</p>}
  <div className="ont-business-example"><div><h3>后续业务示例：餐饮损益</h3><p>查看门店、期间、损益明细和金额如何组成一个业务模型。该示例独立保存，可用于后续学习。</p></div>{business.length?<div className="ont-business-links">{business.map(m=><button key={m.id} onClick={()=>choose(m.id)}>打开{m.name}</button>)}</div>:<button onClick={create}>新建餐饮业务示例</button>}</div>
 </section>;
}
