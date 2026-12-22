"""Machine contract for the scoped demonstration API."""
from .model import METRIC_KEYS

def openapi_contract():
    amount={'oneOf':[{'type':'string','pattern':r'^-?\d+(\.\d{1,2})?$'},{'type':'number'}]}
    fields=METRIC_KEYS[:9]+['nonop_income','nonop_expense','special']
    edit={'type':'object','required':['operation','revision'],'properties':{
        'revision':{'type':'integer','minimum':1},
        'operation':{'type':'string','enum':['class','object_property','data_property','instance','rename','relation','value','finance_record']},
        **{k:{'type':'string'} for k in ('label','description','id','class_id','subject','predicate','object','store_id','new_store_label','domain','range','parent','datatype')},
        'value':{'oneOf':[{'type':'string'},{'type':'number'},{'type':'boolean'}]},
        'period':{'type':'string','pattern':r'^\d{4}-(0[1-9]|1[0-2])$'},
        'amounts':{'type':'object','required':fields,'properties':{k:amount for k in fields}}}}
    base='/api/kh/ontology';paths={}
    for method,path,description in [('post','/demo/ensure','准备个人演示模型'),('get','/plugin','插件状态'),
        ('get','/models','列出可见本体'),('post','/models','创建本体'),('get','/models/{mid}','读取模型结构'),
        ('post','/models/{mid}/edit','编辑模型或录入损益'),('get','/models/{mid}/finance','读取损益'),
        ('get','/models/{mid}/entities','查找实例'),('get','/models/{mid}/entity','读取对象关系'),
        ('post','/models/{mid}/query','关系查询'),('get','/models/{mid}/validate','结构与金额检查'),
        ('get','/models/{mid}/export','导出本体'),('get','/reference','标准参考')]:
        operation={'summary':description,'security':[{'knowledgeSession':[]}],
            'responses':{'200':{'description':'成功；结构化接口返回data，导出返回文件'},
                         **{str(c):{'description':d} for c,d in [(401,'知识库会话失效'),(403,'账号或能力不可用'),(404,'对象不存在或无权访问'),(409,'版本或幂等冲突'),(413,'请求过大'),(422,'参数或模型错误'),(429,'引擎忙'),(503,'引擎不可用或超时')]}}}
        if '{mid}' in path:operation['parameters']=[{'name':'mid','in':'path','required':True,'schema':{'type':'string'}}]
        if path.endswith('/entity'):operation.setdefault('parameters',[]).append({'name':'iri','in':'query','required':True,'schema':{'type':'string'}})
        if path.endswith('/entities'):operation.setdefault('parameters',[]).extend([{'name':k,'in':'query','schema':v} for k,v in [('q',{'type':'string','maxLength':200}),('class_id',{'type':'string'}),('limit',{'type':'integer','minimum':1,'maximum':100,'default':100})]])
        if path.endswith('/export'):operation.setdefault('parameters',[]).append({'name':'format','in':'query','schema':{'type':'string','enum':['xml','turtle'],'default':'xml'}})
        if method=='post':
            if path.endswith('/edit'):schema={'$ref':'#/components/schemas/EditRequest'}
            elif path.endswith('/query'):schema={'type':'object','required':['query_id'],'properties':{'query_id':{'type':'string','enum':['losses','trend','expenses']},'period':{'type':'string'},'store_id':{'type':'string'}}}
            elif path=='/models':schema={'type':'object','required':['name'],'properties':{'name':{'type':'string','maxLength':100},'template':{'type':'string','enum':['blank','harris-mini','fibo-mini','restaurant']},'library_id':{'type':['string','null']}}}
            else:schema={'type':'object'}
            operation['requestBody']={'required':path!='/demo/ensure','content':{'application/json':{'schema':schema}}}
            operation.setdefault('parameters',[]).append({'name':'Idempotency-Key','in':'header','description':'同内容24小时内重试不重复提交，适用于新建和编辑','schema':{'type':'string','maxLength':128}})
        paths.setdefault(base+path,{})[method]=operation
    return {'openapi':'3.1.0','info':{'title':'知识库中文本体演示接口','version':'1.0.0'},'paths':paths,
            'components':{'securitySchemes':{'knowledgeSession':{'type':'apiKey','in':'cookie','name':'kh_session'}},'schemas':{'EditRequest':edit}}}
