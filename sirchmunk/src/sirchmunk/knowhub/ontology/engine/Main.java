import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.stream.Collectors;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.model.*;
import org.semanticweb.owlapi.io.StringDocumentSource;
import org.semanticweb.owlapi.formats.*;
import org.semanticweb.owlapi.profiles.OWL2DLProfile;

/** One request, one candidate. No database, networking, filesystem inputs or listeners. */
public class Main {
  static final ObjectMapper JSON=new ObjectMapper();
  static final String NS="https://example.org/restaurant-demo/ontology/";
  static final String MONEY="https://spec.edmcouncil.org/fibo/ontology/FND/Accounting/CurrencyAmount/";
  static final String CCY="https://spec.edmcouncil.org/fibo/ontology/FND/Accounting/ISO4217-CurrencyCodes/";
  static OWLOntologyManager m; static OWLDataFactory f; static OWLOntology o;
  static String entityId="";
  static String text(JsonNode n,String key){String s=n.path(key).asText("").trim();if(s.isEmpty()||s.length()>4000)throw new IllegalArgumentException("缺少有效字段："+key);return s;}
  static IRI iri(String s){if(!s.matches("(https?://|urn:).+")||s.matches(".*[\\s<>\"{}|^`\\\\].*"))throw new IllegalArgumentException("对象标识不正确");return IRI.create(s);}
  static IRI id(JsonNode n,String key){return iri(text(n,key));}
  static OWLClass cls(IRI i){return f.getOWLClass(i);}
  static OWLNamedIndividual ind(IRI i){return f.getOWLNamedIndividual(i);}
  static void add(OWLAxiom a){m.addAxiom(o,a);}
  static void check(boolean ok,String msg){if(!ok)throw new IllegalArgumentException(msg);}
  static void exists(IRI i){check(o.containsEntityInSignature(i),"对象不存在");}
  static void declared(IRI i,String kind){exists(i);check(kind.equals("class")?o.containsClassInSignature(i):kind.equals("object")?o.containsObjectPropertyInSignature(i):kind.equals("data")?o.containsDataPropertyInSignature(i):o.containsIndividualInSignature(i),"对象类型不匹配");}
  static void annotation(IRI i,OWLAnnotationProperty p,String value){add(f.getOWLAnnotationAssertionAxiom(p,i,f.getOWLLiteral(value,"zh")));}
  static void named(IRI i,String type,String name){
    OWLEntity e=type.equals("class")?cls(i):type.equals("object_property")?f.getOWLObjectProperty(i):type.equals("data_property")?f.getOWLDataProperty(i):ind(i);
    add(f.getOWLDeclarationAxiom(e));annotation(i,f.getRDFSLabel(),name);
  }
  static void obj(IRI s,IRI p,IRI v){add(f.getOWLObjectPropertyAssertionAxiom(f.getOWLObjectProperty(p),ind(s),ind(v)));}
  static void val(IRI s,IRI p,String value,IRI dt){add(f.getOWLDataPropertyAssertionAxiom(f.getOWLDataProperty(p),ind(s),f.getOWLLiteral(value,f.getOWLDatatype(dt))));}
  static IRI n(String name){return IRI.create(NS+name);}
  static IRI xsd(String name){return IRI.create("http://www.w3.org/2001/XMLSchema#"+name);}
  static boolean typed(IRI individual,IRI expected){
    Set<OWLClass> seen=new HashSet<>();Deque<OWLClass> q=new ArrayDeque<>();
    o.classAssertionAxioms(ind(individual)).filter(a->!a.getClassExpression().isAnonymous()).forEach(a->q.add(a.getClassExpression().asOWLClass()));
    while(!q.isEmpty()){OWLClass c=q.remove();if(!seen.add(c))continue;if(c.getIRI().equals(expected))return true;o.subClassAxiomsForSubClass(c).filter(a->!a.getSuperClass().isAnonymous()).forEach(a->q.add(a.getSuperClass().asOWLClass()));}return false;
  }
  static void edit(JsonNode d){
    String op=text(d,"operation");IRI s;
    if(Arrays.asList("class","object_property","data_property","instance").contains(op)){
      s=IRI.create("urn:knowhub:entity:"+UUID.randomUUID());named(s,op,text(d,"label"));
      if(!d.path("description").asText("").isBlank())annotation(s,f.getRDFSComment(),text(d,"description"));
      if(op.equals("class")&&!d.path("parent").asText("").isBlank()){IRI p=id(d,"parent");declared(p,"class");add(f.getOWLSubClassOfAxiom(cls(s),cls(p)));}
      if(op.equals("instance")){IRI c=id(d,"class_id");declared(c,"class");add(f.getOWLClassAssertionAxiom(cls(c),ind(s)));}
      if(op.endsWith("property")){
        if(!d.path("domain").asText("").isBlank()){IRI c=id(d,"domain");declared(c,"class");add(op.equals("object_property")?f.getOWLObjectPropertyDomainAxiom(f.getOWLObjectProperty(s),cls(c)):f.getOWLDataPropertyDomainAxiom(f.getOWLDataProperty(s),cls(c)));}
        if(op.equals("object_property")&&!d.path("range").asText("").isBlank()){IRI c=id(d,"range");declared(c,"class");add(f.getOWLObjectPropertyRangeAxiom(f.getOWLObjectProperty(s),cls(c)));}
        if(op.equals("data_property")){Map<String,String> types=Map.of("text","string","decimal","decimal","integer","integer","boolean","boolean","date","date");String dt=types.get(d.path("datatype").asText("text"));check(dt!=null,"不支持的数据类型");add(f.getOWLDataPropertyRangeAxiom(f.getOWLDataProperty(s),f.getOWLDatatype(xsd(dt))));}
      }
    }else if(op.equals("rename")){
      s=id(d,"id");exists(s);List<OWLAxiom> remove=new ArrayList<>();
      o.annotationAssertionAxioms(s).forEach(a->{if((a.getProperty().isLabel()||d.has("description")&&a.getProperty().equals(f.getRDFSComment()))&&a.getValue() instanceof OWLLiteral){OWLLiteral l=(OWLLiteral)a.getValue();if(!l.hasLang()||l.getLang().startsWith("zh"))remove.add(a);}});
      m.removeAxioms(o,new HashSet<>(remove));annotation(s,f.getRDFSLabel(),text(d,"label"));if(!d.path("description").asText("").isBlank())annotation(s,f.getRDFSComment(),text(d,"description"));
    }else if(op.equals("relation")||op.equals("value")){
      s=id(d,"subject");IRI p=id(d,"predicate");declared(s,"instance");declared(p,op.equals("relation")?"object":"data");
      if(op.equals("relation")){
        IRI v=id(d,"object");declared(v,"instance");
        o.objectPropertyDomainAxioms(f.getOWLObjectProperty(p)).forEach(a->{check(!a.getDomain().isAnonymous()&&typed(s,a.getDomain().asOWLClass().getIRI()),"起点实例不属于关系声明的概念");});
        o.objectPropertyRangeAxioms(f.getOWLObjectProperty(p)).forEach(a->{check(!a.getRange().isAnonymous()&&typed(v,a.getRange().asOWLClass().getIRI()),"终点实例不属于关系声明的概念");});obj(s,p,v);
      }else{
        o.dataPropertyDomainAxioms(f.getOWLDataProperty(p)).forEach(a->{check(!a.getDomain().isAnonymous()&&typed(s,a.getDomain().asOWLClass().getIRI()),"起点实例不属于属性声明的概念");});
        String raw=d.path("value").asText();check(!raw.isBlank()&&raw.length()<=4000,"属性值为空或过长");
        IRI dt=o.dataPropertyRangeAxioms(f.getOWLDataProperty(p)).map(a->a.getRange().asOWLDatatype().getIRI()).findFirst().orElse(xsd("string"));
        String type=dt.getShortForm();if(type.equals("decimal"))raw=new java.math.BigDecimal(raw).toPlainString();else if(type.equals("integer"))raw=new java.math.BigDecimal(raw).toBigIntegerExact().toString();else if(type.equals("boolean"))check(raw.equals("true")||raw.equals("false"),"布尔值须为是或否");else if(type.equals("date"))raw=java.time.LocalDate.parse(raw).toString();
        final IRI subject=s;Set<OWLAxiom> remove=o.dataPropertyAssertionAxioms(ind(s)).filter(a->a.getProperty().asOWLDataProperty().getIRI().equals(p)).collect(Collectors.toSet());m.removeAxioms(o,remove);val(subject,p,raw,dt);
      }
    }else if(op.equals("finance_record")){
      IRI store;
      if(d.path("store_id").asText("").isBlank()){
        store=IRI.create("urn:knowhub:store:"+UUID.randomUUID());named(store,"instance",text(d,"new_store_label"));add(f.getOWLClassAssertionAxiom(cls(n("Store")),ind(store)));obj(store,n("industry"),n("industry-restaurant"));
      }else{store=id(d,"store_id");declared(store,"instance");check(typed(store,n("Store")),"请选择门店实例");}
      String period=text(d,"period");java.time.YearMonth ym=java.time.YearMonth.parse(period);check(ym.getYear()>0&&ym.getYear()<10000,"年份不正确");
      IRI pi=n("period-"+period);named(pi,"instance",ym.getYear()+"年"+ym.getMonthValue()+"月");add(f.getOWLClassAssertionAxiom(cls(n("Period")),ind(pi)));val(pi,n("year"),""+ym.getYear(),xsd("integer"));val(pi,n("month"),""+ym.getMonthValue(),xsd("integer"));
      check(!o.objectPropertyAssertionAxioms(ind(store)).filter(a->a.getProperty().asOWLObjectProperty().getIRI().equals(n("hasRecord"))).anyMatch(a->o.objectPropertyAssertionAxioms(a.getObject().asOWLNamedIndividual()).anyMatch(b->b.getProperty().asOWLObjectProperty().getIRI().equals(n("inPeriod"))&&b.getObject().equals(ind(pi)))),"该门店该月份已有记录，请选择新月份");
      s=IRI.create("urn:knowhub:record:"+UUID.randomUUID());named(s,"instance",text(d,"label"));add(f.getOWLClassAssertionAxiom(cls(n("PnLRecord")),ind(s)));obj(store,n("hasRecord"),s);obj(s,n("inPeriod"),pi);obj(s,n("dataset"),n("dataset-sim"));
      Iterator<String> keys=d.path("amounts").fieldNames();while(keys.hasNext()){
        String key=keys.next();IRI account=n("account-"+key);exists(account);IRI line=IRI.create(s+"/"+key), amount=IRI.create(line+"/amount"),proof=IRI.create(line+"/evidence");
        named(line,"instance",d.path("labels").path(key).asText(key));add(f.getOWLClassAssertionAxiom(cls(n("LineItem")),ind(line)));named(amount,"instance","金额");add(f.getOWLClassAssertionAxiom(cls(IRI.create(MONEY+"MonetaryAmount")),ind(amount)));named(proof,"instance","手工录入的模拟生成依据");add(f.getOWLClassAssertionAxiom(cls(n("Evidence")),ind(proof)));
        val(amount,IRI.create(MONEY+"hasAmount"),new java.math.BigDecimal(d.path("amounts").path(key).asText()).toPlainString(),xsd("decimal"));obj(amount,IRI.create(MONEY+"hasCurrency"),IRI.create(CCY+"YuanRenminbi"));obj(s,n("hasLine"),line);obj(line,n("account"),account);obj(line,n("amount"),amount);obj(line,n("evidence"),proof);val(proof,n("formula"),d.path("formulas").path(key).asText("用户手工录入的虚构金额；无真实门店映射。"),xsd("string"));
      }
    }else throw new IllegalArgumentException("不支持的建模操作");
    entityId=s.toString();
  }
  static boolean supported(){
    Set<AxiomType<?>> allowed=Set.of(AxiomType.DECLARATION,AxiomType.ANNOTATION_ASSERTION,AxiomType.SUBCLASS_OF,AxiomType.OBJECT_PROPERTY_DOMAIN,AxiomType.OBJECT_PROPERTY_RANGE,AxiomType.DATA_PROPERTY_DOMAIN,AxiomType.DATA_PROPERTY_RANGE,AxiomType.CLASS_ASSERTION,AxiomType.OBJECT_PROPERTY_ASSERTION,AxiomType.DATA_PROPERTY_ASSERTION);
    return o.importsDeclarations().count()==0&&o.axioms().allMatch(a->allowed.contains(a.getAxiomType())&&a.nestedClassExpressions().noneMatch(OWLClassExpression::isAnonymous));
  }
  static String hash(byte[] b)throws Exception{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b));}
  public static void main(String[] args)throws Exception{
    PrintStream protocolOut=System.out;System.setOut(System.err);
    ObjectNode out=JSON.createObjectNode();try{
      byte[] input=System.in.readNBytes(2*1024*1024+1);check(input.length<=2*1024*1024,"请求超过大小限制");JsonNode req=JSON.readTree(input);check(req.path("protocol").asInt()==1,"不支持的协议版本");
      m=OWLManager.createOWLOntologyManager();f=m.getOWLDataFactory();m.getIRIMappers().clear();
      String content=req.path("content").asText("");check(!content.toUpperCase(Locale.ROOT).contains("<!DOCTYPE")&&!content.toUpperCase(Locale.ROOT).contains("<!ENTITY"),"不支持文档类型声明和外部实体");
      if(content.isBlank()){o=m.createOntology(IRI.create("urn:knowhub:model:"+UUID.randomUUID()));}else{m.getIRIMappers().add(i->{throw new IllegalArgumentException("不允许加载外部依赖");});o=m.loadOntologyFromOntologyDocument(new StringDocumentSource(content),new OWLOntologyLoaderConfiguration().setMissingImportHandlingStrategy(MissingImportHandlingStrategy.THROW_EXCEPTION).setConnectionTimeout(1).setRetriesToAttempt(0));}
      check(o.getAxiomCount()<=5000,"模型超过5000条公理");boolean editable=supported();String action=req.path("action").asText("snapshot");
      if(action.equals("edit")){check(editable,"该模型包含超出首版范围的结构，只能只读查看");edit(req.path("edit"));check(supported(),"操作超出受控建模范围");}
      check(o.getAxiomCount()<=5000,"模型超过5000条公理");ByteArrayOutputStream bytes=new ByteArrayOutputStream();m.saveOntology(o,action.equals("export_xml")?new RDFXMLDocumentFormat():new TurtleDocumentFormat(),bytes);check(bytes.size()<=1048576,"模型超过1兆字节限制");
      out.put("protocol",1);out.put("ok",true);out.put("content",bytes.toString(StandardCharsets.UTF_8));out.put("sha256",hash(bytes.toByteArray()));out.put("entity_id",entityId);out.put("axioms",o.getAxiomCount());out.put("editable",supported());out.put("owlapi","5.1.16");out.put("java",System.getProperty("java.version"));out.put("owl2dl",new OWL2DLProfile().checkOntology(o).isInProfile());
    }catch(Throwable e){out.removeAll();out.put("protocol",1);out.put("ok",false);out.put("message",e instanceof NumberFormatException||e instanceof ArithmeticException||e instanceof java.time.DateTimeException?"数值或日期格式不正确，请检查输入":e instanceof IllegalArgumentException?e.getMessage():"本体解析或建模失败，请检查结构与数据类型");}
    protocolOut.print(JSON.writeValueAsString(out));
  }
}
