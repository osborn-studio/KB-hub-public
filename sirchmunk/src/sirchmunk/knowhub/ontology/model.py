"""OWL graph construction and deterministic restaurant demonstration calculations."""
from __future__ import annotations

import json
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path

from rdflib import BNode, Graph, Literal, Namespace, RDF, RDFS, URIRef, XSD
from rdflib.namespace import OWL
from .display import display_text

NS = Namespace('https://example.org/restaurant-demo/ontology/')
MONEY = Namespace('https://spec.edmcouncil.org/fibo/ontology/FND/Accounting/CurrencyAmount/')
CCY = Namespace('https://spec.edmcouncil.org/fibo/ontology/FND/Accounting/ISO4217-CurrencyCodes/')
CLASSES = [
    ('Industry', '行业', '经营场景所对应的行业。'),
    ('Store', '门店', '具有独立损益记录的经营单元，不等同于法人。'),
    ('Period', '经营期间', '损益记录对应的年与月。'),
    ('PnLRecord', '门店月损益记录', '某门店在某月、某个口径下的损益。'),
    ('LineItem', '损益明细', '一条记录中某个科目的金额观测。'),
    ('Account', '损益科目', '定义收入、费用及汇总结果的含义。'),
    ('Evidence', '模拟生成依据', '模拟输入或计算公式，不是原始真实财务证据。'),
    ('Dataset', '模拟数据集', '明确标注模拟性质的一组虚构数据。'),
]
PROPERTIES = [
    ('hasRecord','具有损益记录','Store','PnLRecord'),
    ('inPeriod','所属期间','PnLRecord','Period'),
    ('hasLine','包含明细','PnLRecord','LineItem'),
    ('account','对应科目','LineItem','Account'),
    ('amount','记录金额','LineItem',str(MONEY.MonetaryAmount)),
    ('evidence','生成依据','LineItem','Evidence'),
    ('dataset','属于数据集','PnLRecord','Dataset'),
    ('industry','所属行业','Store','Industry'),
]
METRIC_KEYS = ['revenue','cost','staff','rent','depreciation','promotion','utilities',
               'consumables','other','operating','nonop_income','nonop_expense',
               'ordinary','special','tax','net']
ROLES = ['收入'] + ['经营费用']*8 + ['汇总结果','营业外收入','营业外费用','汇总结果','特别损失','所得税','汇总结果']
FORMULAS = {
    'operating': '营业收入－营业成本－人工费－租金及管理费－折旧费－销售推广费－水电燃气费－消耗品费－其他费用',
    'ordinary': '营业利润＋营业外收入－营业外费用',
    'tax': '正数经常损益×15%，四舍五入保留两位；亏损不确认税收利益。15%仅为演示假设。',
    'net': '经常损益－特别损失－示例所得税',
}


def decimal(value):
    try:
        n = Decimal(str(value))
        if not n.is_finite():
            raise InvalidOperation()
        return n
    except (InvalidOperation, ValueError):
        raise ValueError('金额必须是有限数字')


def graph():
    g = Graph()
    for name, iri in [('餐饮',NS),('货币',MONEY),('币种',CCY),('owl',OWL),('rdfs',RDFS)]:
        g.bind(name, iri)
    return g


def label(g, uri):
    values = list(g.objects(uri, RDFS.label))
    zh = [v for v in values if (v.language or '').lower().startswith('zh')]
    standard={OWL.Class:'本体概念',OWL.ObjectProperty:'对象关系',OWL.DatatypeProperty:'数据属性',
              OWL.NamedIndividual:'具名实例',XSD.string:'文字类型',XSD.decimal:'十进制数值',
              XSD.integer:'整数类型',XSD.date:'日期类型',XSD.boolean:'是或否',URIRef(str(MONEY)):'金融行业业务本体金额定义'}
    return display_text((zh or values or [standard.get(uri,'外部标准对象')])[0])


def add(g, uri, cls, name, description=''):
    g.add((uri,RDF.type,cls))
    g.add((uri,RDFS.label,Literal(name,lang='zh')))
    if description:
        g.add((uri,RDFS.comment,Literal(description,lang='zh')))
    return uri


def restaurant_graph():
    g = graph()
    ontology=URIRef(str(NS))
    add(g,ontology,OWL.Ontology,'餐饮行业模拟损益本体','虚构门店与金额，用于餐饮行业本体建模演示。')
    for key,name,description in CLASSES:
        add(g,NS[key],OWL.Class,name,description)
    for uri,name in [(MONEY.MonetaryAmount,'货币金额'),(MONEY.Currency,'币种')]:
        add(g,uri,OWL.Class,name)
        g.add((uri,RDFS.isDefinedBy,URIRef(str(MONEY))))
    add(g,MONEY.hasAmount,OWL.DatatypeProperty,'金额数值')
    g.add((MONEY.hasAmount,RDFS.domain,MONEY.MonetaryAmount))
    g.add((MONEY.hasAmount,RDFS.range,XSD.decimal))
    add(g,MONEY.hasCurrency,OWL.ObjectProperty,'使用币种')
    g.add((MONEY.hasCurrency,RDFS.domain,MONEY.MonetaryAmount))
    g.add((MONEY.hasCurrency,RDFS.comment,Literal('本地餐饮演示将使用对象限定为货币金额；这不是FIBO原始属性定义的完整范围。',lang='zh')))
    g.add((MONEY.hasCurrency,RDFS.range,MONEY.Currency))
    add(g,CCY.YuanRenminbi,MONEY.Currency,'人民币')
    # Selected FIBO identifiers with local labels, not a complete FIBO module.
    # Cardinality is checked by the business validator outside the edit subset.
    for key,name,domain,target in PROPERTIES:
        p=add(g,NS[key],OWL.ObjectProperty,name)
        g.add((p,RDFS.domain,NS[domain]))
        g.add((p,RDFS.range,URIRef(target) if target.startswith('https:') else NS[target]))
    for key,name,dtype in [('year','年度',XSD.integer),('month','月份',XSD.integer),
                           ('metricKey','科目标识',XSD.string),('role','科目角色',XSD.string),
                           ('formula','计算或生成说明',XSD.string),('isSynthetic','是否模拟',XSD.boolean)]:
        add(g,NS[key],OWL.DatatypeProperty,name)
        g.add((NS[key],RDFS.range,dtype))
    sample=json.loads(Path(__file__).with_name('restaurant-sample.json').read_text('utf8'))
    dataset=add(g,NS['dataset-sim'],NS.Dataset,'餐饮行业模拟数据集','数据性质：模拟数据；口径：模拟发生数；单位：人民币元。')
    g.add((dataset,NS.isSynthetic,Literal(True)))
    industry=add(g,NS['industry-restaurant'],NS.Industry,'餐饮行业')
    accounts={}
    for i,(name,key) in enumerate(zip(sample['records'][0]['amounts'],METRIC_KEYS)):
        a=add(g,NS['account-'+key],NS.Account,name)
        g.add((a,NS.metricKey,Literal(key)))
        g.add((a,NS.role,Literal(ROLES[i])))
        accounts[key]=a
    for record in sample['records']:
        store=NS[record['storeId']]
        add(g,store,NS.Store,record['storeName'])
        g.add((store,NS.industry,industry))
        period=add(g,NS[f"period-{record['year']}-{record['month']:02d}"],NS.Period,f"{record['year']}年{record['month']}月")
        g.add((period,NS.year,Literal(record['year'],datatype=XSD.integer)))
        g.add((period,NS.month,Literal(record['month'],datatype=XSD.integer)))
        r=add(g,NS[record['id']],NS.PnLRecord,f"{record['storeName']} {record['month']}月模拟损益",record['scenario'])
        g.add((store,NS.hasRecord,r))
        g.add((r,NS.inPeriod,period))
        g.add((r,NS.dataset,dataset))
        for key,(name,value) in zip(METRIC_KEYS,record['amounts'].items()):
            line=add(g,URIRef(str(r)+'/'+key),NS.LineItem,f"{record['storeName']} {record['month']}月{name}")
            amount=add(g,URIRef(str(line)+'/amount'),MONEY.MonetaryAmount,f"{name}金额")
            proof=add(g,URIRef(str(line)+'/evidence'),NS.Evidence,f"{name}的模拟生成依据")
            g.add((amount,MONEY.hasAmount,Literal(decimal(value),datatype=XSD.decimal)))
            g.add((amount,MONEY.hasCurrency,CCY.YuanRenminbi))
            g.add((proof,NS.formula,Literal(FORMULAS.get(key,'人工设定的虚构金额，参考科目结构与经营量级；无真实门店映射。'),lang='zh')))
            for pred,obj in [(NS.account,accounts[key]),(NS.amount,amount),(NS.evidence,proof)]:
                g.add((line,pred,obj))
            g.add((r,NS.hasLine,line))
    return g


def finance(g):
    """Query graph relationships, without dependence on seed store names or IDs."""
    query='''SELECT ?store ?record ?period ?year ?month WHERE {
      ?store <%(n)shasRecord> ?record . ?record <%(n)sinPeriod> ?period .
      ?period <%(n)syear> ?year ; <%(n)smonth> ?month .
    }''' % {'n':NS}
    result=[]
    for row in g.query(query):
        try:
            year,month=int(row.year),int(row.month)
            if not 1<=year<=9999 or not 1<=month<=12:
                continue
        except (ValueError,TypeError):
            continue
        values,lines={},[]
        for line in g.objects(row.record,NS.hasLine):
            account=g.value(line,NS.account)
            amount=g.value(line,NS.amount)
            key=g.value(account,NS.metricKey)
            value=g.value(amount,MONEY.hasAmount)
            if key is None or value is None:
                continue
            try:
                number=decimal(value)
            except ValueError:
                continue
            values[str(key)]=number
            proof=g.value(line,NS.evidence)
            lines.append({'id':str(line),'account':label(g,account),'key':str(key),
                          'role':str(g.value(account,NS.role) or ''),'amount':float(number),
                          'evidence':display_text(g.value(proof,NS.formula) or ''),'currency':label(g,g.value(amount,MONEY.hasCurrency))})
        if not values:
            continue
        expected={}
        if all(k in values for k in METRIC_KEYS):
            expected['operating']=values['revenue']-sum(values[k] for k in METRIC_KEYS[1:9])
            expected['ordinary']=values['operating']+values['nonop_income']-values['nonop_expense']
            expected['tax']=(max(values['ordinary'],Decimal(0))*Decimal('.15')).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)
            expected['net']=values['ordinary']-values['special']-values['tax']
        checks=[{'name':{'operating':'营业利润','ordinary':'经常损益','tax':'所得税测算','net':'净利润'}[k],
                 'difference':float(values[k]-v),'passed':abs(values[k]-v)<=Decimal('.005')} for k,v in expected.items()]
        datasets=list(g.objects(row.record,NS.dataset))
        simulated=bool(datasets) and all(g.value(d,NS.isSynthetic)==Literal(True) for d in datasets)
        result.append({'id':str(row.record),'storeId':str(row.store),'storeName':label(g,row.store),
                       'period':f'{year:04d}-{month:02d}','periodLabel':label(g,row.period),
                       'industry':label(g,g.value(row.store,NS.industry)) if g.value(row.store,NS.industry) else '行业待确认',
                       'datasetIds':[str(d) for d in datasets],
                       'isSynthetic':simulated,'dataNature':'演示数据' if simulated else '导入数据，性质待核实',
                       'lines':sorted(lines,key=lambda x:METRIC_KEYS.index(x['key']) if x['key'] in METRIC_KEYS else len(METRIC_KEYS)),
                       'amounts':{k:float(v) for k,v in values.items()},'checks':checks})
    return sorted(result,key=lambda r:(r['storeName'],r['period']))
