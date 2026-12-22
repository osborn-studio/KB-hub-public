"""Permission-scoped, versioned OWL models. No remote import dereferencing."""
from __future__ import annotations

import os
from urllib.parse import urlsplit

from defusedxml.ElementTree import fromstring
from rdflib import Graph, Literal, RDF, RDFS, URIRef, XSD
from rdflib.namespace import OWL, SKOS, DCTERMS

from ..store import ApiError, now, uid
from .model import NS, MONEY, add, decimal, finance, graph, label, restaurant_graph
from .display import display_text

KINDS={'class':OWL.Class,'object_property':OWL.ObjectProperty,
       'data_property':OWL.DatatypeProperty,'instance':OWL.NamedIndividual}
TYPE_LABELS={'class':'概念','object_property':'对象关系','data_property':'数据属性','instance':'实例'}
DATATYPES={'text':XSD.string,'decimal':XSD.decimal,'integer':XSD.integer,'date':XSD.date,'boolean':XSD.boolean}


def text(value, name='名称', limit=100):
    if not isinstance(value,str) or not value.strip() or len(value)>limit:
        raise ApiError('INVALID_INPUT',f'{name}须为1至{limit}个字符',422)
    return value.strip()


def uri(value):
    value=text(value,'对象标识',2048)
    try:
        parsed=urlsplit(value)
        if parsed.scheme not in ('http','https','urn') or any(c.isspace() for c in value) or any(c in value for c in '<>"{}|^`\\'):
            raise ValueError()
    except ValueError:
        raise ApiError('INVALID_INPUT','对象标识须为有效的完整网址或统一资源名称',422)
    return URIRef(value)


class ReadViews:
    def schema(self,g):
        classes={s for cls in (OWL.Class,RDFS.Class) for s in g.subjects(RDF.type,cls) if isinstance(s,URIRef)}
        def item(s,kind):
            source=str(g.value(s,DCTERMS.source) or '')
            return {'id':str(s),'label':label(g,s),'kind':kind,
                    'description':display_text(g.value(s,RDFS.comment) or ''),
                    'definition':str(g.value(s,SKOS.definition) or ''),
                    'source':source,'origin':'FIBO' if source and str(s).startswith('https://spec.edmcouncil.org/fibo/') else 'OMG Commons' if source and str(s).startswith('https://www.omg.org/spec/Commons/') else '本地定义',
                    'parents':[str(v) for v in g.objects(s,RDFS.subClassOf) if isinstance(v,URIRef)],
                    'domain':[str(v) for v in g.objects(s,RDFS.domain)],
                    'range':[str(v) for v in g.objects(s,RDFS.range)]}
        result={'classes':[item(s,'class') for s in classes],'properties':[]}
        for kind in ('object_property','data_property'):
            result['properties'] += [item(s,kind) for s in set(g.subjects(RDF.type,KINDS[kind])) if isinstance(s,URIRef)]
        for values in result.values():
            values.sort(key=lambda x:x['label'])
        return result

    def kind(self,g,s):
        for kind,t in KINDS.items():
            if (s,RDF.type,t) in g or (kind=='class' and (s,RDF.type,RDFS.Class) in g):
                return kind
        return 'instance'

    def entities(self,g,search='',class_id='',limit=100):
        candidates=set(g.subjects(RDF.type,uri(class_id))) if class_id else set(g.subjects(RDF.type,None))
        values=[]
        for s in candidates:
            if not isinstance(s,URIRef) or (s,RDF.type,OWL.Ontology) in g:
                continue
            if not class_id and self.kind(g,s)!='instance':
                continue
            if (s,RDF.type,OWL.AnnotationProperty) in g or (s,RDF.type,RDFS.Datatype) in g:
                continue
            name=label(g,s)
            if search and search.casefold() not in name.casefold():
                continue
            values.append({'id':str(s),'label':name,'kind':self.kind(g,s),
                           'typeIds':[str(t) for t in g.objects(s,RDF.type) if t!=OWL.NamedIndividual],
                           'types':[label(g,t) for t in g.objects(s,RDF.type) if t!=OWL.NamedIndividual]})
        return {'items':sorted(values,key=lambda x:x['label'])[:limit],'total':len(values)}

    def entity(self,g,identifier):
        s=uri(identifier)
        if not any(g.triples((s,None,None))):
            raise ApiError('UNAVAILABLE','该对象不存在',404)
        outgoing=[]
        incoming=[]
        for pred,obj in g.predicate_objects(s):
            if isinstance(obj,(URIRef,Literal)):
                outgoing.append({'predicate':str(pred),'relation':label(g,pred) if (pred,RDFS.label,None) in g else {
                    RDF.type:'属于概念',RDFS.subClassOf:'上位概念',RDFS.label:'中文名称',RDFS.comment:'定义说明',
                    RDFS.domain:'关系起点类型',RDFS.range:'关系终点类型',RDFS.isDefinedBy:'定义来源'}.get(pred,'标准属性'),
                    'id':str(obj) if isinstance(obj,URIRef) and any(g.triples((obj,None,None))) else None,'value':label(g,obj) if isinstance(obj,URIRef) else display_text(obj),
                    'literal':isinstance(obj,Literal)})
        for subject,pred in g.subject_predicates(s):
            if isinstance(subject,URIRef):
                incoming.append({'id':str(subject),'value':label(g,subject),'predicate':str(pred),'relation':label(g,pred)})
        return {'id':str(s),'label':label(g,s),'kind':self.kind(g,s),'description':display_text(g.value(s,RDFS.comment) or ''),
                'definition':str(g.value(s,SKOS.definition) or ''),'source':str(g.value(s,DCTERMS.source) or ''),
                'outgoing':sorted(outgoing,key=lambda x:x['relation']),'incoming':incoming[:100],
                'incomingTotal':len(incoming)}

    def typed(self,g,s,expected):
        return any(expected in set(g.transitive_objects(t,RDFS.subClassOf)) for t in g.objects(s,RDF.type))

    def validate(self,g):
        issues=[]
        for subject in set(g.subjects(RDF.type,OWL.Class)):
            for parent in g.objects(subject,RDFS.subClassOf):
                if isinstance(parent,URIRef) and subject in set(g.transitive_objects(parent,RDFS.subClassOf)):
                    issues.append({'label':label(g,subject),'message':'概念继承存在循环'})
        amount_properties={MONEY.hasAmount}|{p for p in g.subjects(RDFS.domain,MONEY.MonetaryAmount) if (p,RDF.type,OWL.DatatypeProperty) in g and (p,RDFS.range,XSD.decimal) in g}
        currency_properties={MONEY.hasCurrency}|{p for p in g.subjects(RDFS.domain,MONEY.MonetaryAmount) if (p,RDF.type,OWL.ObjectProperty) in g and (p,RDFS.range,MONEY.Currency) in g}
        for amount in set(g.subjects(RDF.type,MONEY.MonetaryAmount)):
            vals=[v for p in amount_properties for v in g.objects(amount,p)]
            currencies=[v for p in currency_properties for v in g.objects(amount,p)]
            if len(vals)!=1 or len(currencies)!=1:
                issues.append({'label':label(g,amount),'message':'金额需恰好一个数值和一个币种'})
            elif vals[0].datatype!=XSD.decimal:
                issues.append({'label':label(g,amount),'message':'金额数值必须使用十进制类型'})
            else:
                try:
                    decimal(vals[0])
                except ValueError:
                    issues.append({'label':label(g,amount),'message':'金额不是有效的有限数值'})
            if len(currencies)==1 and not self.typed(g,currencies[0],MONEY.Currency):
                issues.append({'label':label(g,amount),'message':'币种对象必须属于币种概念'})
        rows=finance(g)
        for period in set(g.subjects(RDF.type,NS.Period)):
            try:
                year,month=int(g.value(period,NS.year)),int(g.value(period,NS.month))
                if not 1<=year<=9999 or not 1<=month<=12:
                    raise ValueError()
            except (ValueError,TypeError):
                issues.append({'label':label(g,period),'message':'经营期间需有有效的年度和月份'})
        for r in rows:
            if len(r['checks'])!=4:
                issues.append({'label':r['storeName']+' '+r['periodLabel'],'message':'损益记录缺少完整的勾稽字段'})
            for check in r['checks']:
                if not check['passed']:
                    issues.append({'label':r['storeName']+' '+r['periodLabel'],'message':check['name']+'勾稽不平'})
        return {'passed':not issues,'issues':issues,'triple_count':len(g),'finance_records':len(rows),
                'scope':('概念继承、金额结构与损益勾稽检查' if (NS.PnLRecord,RDF.type,OWL.Class) in g else '概念继承与货币金额结构检查' if (MONEY.MonetaryAmount,RDF.type,OWL.Class) in g else '概念继承结构检查')+'；未执行完整描述逻辑推理'}
