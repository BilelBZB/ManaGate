import {parser} from "@lezer/java";
import {frameworkAnnotations} from "./spring.js";
import {springRoute} from "./routes.js";
import type {GraphNode,ManaGraph} from "./validate.js";

type Ast=ReturnType<typeof parser.parse>["topNode"];
const types=new Map([["ClassDeclaration","class"],["InterfaceDeclaration","interface"],["RecordDeclaration","record"],["EnumDeclaration","enum"]]);
const methods=new Set(["MethodDeclaration","ConstructorDeclaration","CompactConstructorDeclaration"]);
const typeSyntax=new Set(["TypeName","ScopedTypeName","GenericType","ArrayType","PrimitiveType","AnnotatedType","void"]);
function children(n:Ast|null){const out:Ast[]=[];for(let c=n?.firstChild;c;c=c.nextSibling)out.push(c);return out;}
function enclosing(n:Ast|null,predicate:(x:Ast)=>boolean){for(let c=n;c;c=c.parent)if(predicate(c))return c;return null;}

/** Per-file syntax saved with the existing graph cache. Offsets and line numbers refer to the hashed file. */
export interface JavaInfo {
  kind:string;
  annotations?:string[];
  qualified?:string;
  headerEndLine?:number;
  owner?:string;
  callable?:string;
  declared?:string;
  params?:{name:string;type:string}[];
  signature?:string;
  package?:string;
  imports?:string[];
  receiver?:string;
  argumentTypes?:string[];
  relation?:string;
  static?:boolean;
  incomplete?:boolean;
  local?:boolean;
  scopeStart?:number;
  scopeEnd?:number;
}

/** One Lezer traversal. Resolution deliberately happens after all visible files are indexed. */
export function extractJava(file:string,source:string,graph:ManaGraph){
  const tree=parser.parse(source),root=graph.nodes[0]!,lines=[0],ids=new Map<string,GraphNode>();
  for(let i=0;i<source.length;i++)if(source[i]==="\n")lines.push(i+1);
  function line(pos:number){let lo=0,hi=lines.length;while(lo+1<hi){const mid=(lo+hi)>>>1;if(lines[mid]!<=pos)lo=mid;else hi=mid;}return lo+1;}
  const text=(n:Ast|null|undefined)=>n?source.slice(n.from,n.to):"";
  const typeText=(n:Ast|null|undefined)=>text(n).replace(/\s+/g,"");
  const declared=(n:Ast|null)=>typeText(children(n).find(c=>typeSyntax.has(c.name)));
  const byAst=(n:Ast|null)=>n?ids.get(n.name+':'+n.from):undefined;
  const ownerOf=(n:Ast)=>{
    const owner=enclosing(n.parent,x=>types.has(x.name)||x.name==="ClassBody"&&x.parent?.name==="ObjectCreationExpression");
    return owner&&types.has(owner.name)?byAst(owner):undefined;
  };
  const methodOf=(n:Ast)=>byAst(enclosing(n.parent,x=>methods.has(x.name)||types.has(x.name)));
  const declarations=children(tree.topNode);
  const pkg=declarations.find(n=>n.name==="PackageDeclaration");
  const packageName=text(pkg?.getChild("ScopedIdentifier")??pkg?.getChild("Identifier"));
  const imports=declarations.filter(n=>n.name==="ImportDeclaration"&&!n.getChild("static")).map(n=>
    text(n.getChild("ScopedIdentifier")??n.getChild("Identifier"))+(n.getChild("Asterisk")?".*":""));
  root.java={kind:"unit",package:packageName,imports};root.startLine=1;root.endLine=lines.length;
  const importSet=new Set(imports);
  function add(label:string,at:number,node:Ast,relation:string,parent:string,java?:JavaInfo){
    const id=root.id+"#"+relation+":"+at;
    const value:GraphNode={id,label,source_file:file,file_type:"code",source_location:line(at),startLine:line(node.from),endLine:line(Math.max(node.from,node.to-1)),java};
    graph.nodes.push(value);
    graph.edges.push({source:parent,target:id,relation,confidence:"EXTRACTED",status:"extracted",source_file:file,source_location:line(at)});
    return value;
  }
  function parameters(n:Ast){
    const group=n.getChild("FormalParameters")??n.getChild("RecordHeader");
    return children(group).filter(p=>/^(?:FormalParameter|SpreadParameter|RecordComponent|ReceiverParameter)$/.test(p.name)).map(p=>({
      name:text(p.getChild("Definition")??p.getChild("VariableDeclarator")?.getChild("Definition")),
      type:declared(p)+(p.name==="SpreadParameter"?"...":"")+children(p).filter(c=>c.name==="Dimension").map(typeText).join("")
    }));
  }
  tree.iterate({enter(cursor){
    const n=cursor.node;
    if(n.type.isError){root.java!.incomplete=true;return;}
    const owner=ownerOf(n),scope=methodOf(n),name=n.getChild("Definition");
    if(name){
      const label=text(name);
      const parent=byAst(enclosing(n.parent,x=>!!x.getChild("Definition")));
      let info:JavaInfo|undefined;
      if(types.has(n.name)){
        const outer=owner?.java?.qualified??packageName;
        const body=children(n).find(c=>/Body$/.test(c.name));
        info={kind:types.get(n.name)!,headerEndLine:line(body?.from??name.to),qualified:outer?outer+"."+label:label,owner:owner?.id,local:!!scope?.java?.callable||["method","constructor"].includes(scope?.java?.kind??"")||owner?.java?.local,params:parameters(n)};
      }else if(methods.has(n.name)){
        const params=n.name==="CompactConstructorDeclaration"?owner?.java?.params??[]:parameters(n);
        info={kind:n.name==="MethodDeclaration"?"method":"constructor",owner:owner?.id,qualified:owner?.java?.qualified?owner.java.qualified+"#"+label:undefined,
          params,signature:label+"("+params.map(p=>p.type).join(",")+")",declared:declared(n),static:!!n.getChild("Modifiers")?.getChild("static")};
      }else if(n.name==="VariableDeclarator"||n.name==="FormalParameter"||n.name==="RecordComponent"||n.name==="TypeParameter"){
        const field=n.parent?.name==="FieldDeclaration"||n.name==="RecordComponent";
        const lexical=enclosing(n.parent,x=>["Block","ForStatement","EnhancedForStatement","CatchClause","LambdaExpression"].includes(x.name)||methods.has(x.name));
        info={scopeStart:field?undefined:name.to,scopeEnd:field?undefined:lexical?.to,kind:field?"field":"binding",owner:owner?.id,callable:scope?.id,declared:declared(n.name==="VariableDeclarator"?n.parent:n)};
      }
      if(info){
        const modifiers=(n.parent?.name==="FieldDeclaration"?n.parent:n).getChild("Modifiers");
        const annotations=children(modifiers).filter(a=>a.name==="MarkerAnnotation"||a.name==="Annotation")
          .map(a=>text(a.getChild("ScopedIdentifier")??a.getChild("Identifier")));
        const known=frameworkAnnotations(annotations,imports);if(known.length)info.annotations=known;
      }
      const value=add(label,name.from,n,"declares",parent?.id??root.id,info);
      ids.set(n.name+':'+n.from,value);
      if(n.name==="MethodDeclaration"){
        const route=springRoute(n,source,importSet);
        if(route)add(route,n.from,n,"handles_http",value.id);
      }
    }
    if(n.name==="PackageDeclaration"||n.name==="ImportDeclaration"){
      const target=n.getChild("ScopedIdentifier")??n.getChild("Identifier");
      if(target)add(text(target),target.from,n,n.name==="PackageDeclaration"?"package":"imports",root.id);
    }
    if((n.name==="TypeName"||n.name==="ScopedTypeName")&&n.parent?.name!=="ScopedTypeName"){
      const base=enclosing(n.parent,x=>["Superclass","SuperInterfaces","ExtendsInterfaces","TypeArguments"].includes(x.name)||types.has(x.name));
      const relation=base?.name==="Superclass"||base?.name==="ExtendsInterfaces"?"extends":base?.name==="SuperInterfaces"?"implements":"type_ref";
      add(typeText(n),n.from,n,"type_site",scope?.id??root.id,{kind:"type-site",owner:owner?.id,callable:scope?.id,relation});
    }
    if(n.name==="MethodInvocation"){
      const method=n.getChild("MethodName");if(!method)return;
      const receiver=method.prevSibling?.name==="."?method.prevSibling.prevSibling:null;
      const recv=receiver?["Identifier","this","FieldAccess","TypeName"].includes(receiver.name)?text(receiver):"?":"this";
      const args=children(n.getChild("ArgumentList")).filter(c=>!["(",")",","].includes(c.name));
      const literals:Record<string,string>={StringLiteral:"String",CharacterLiteral:"char",true:"boolean",false:"boolean"};
      const argumentTypes=args.map(c=>c.name==="IntegerLiteral"?(/[lL]$/.test(text(c))?"long":"int"):c.name==="Identifier"?"@"+text(c):literals[c.name]??"?");
      add(text(method),method.from,n,"call_site",scope?.id??root.id,{kind:"call",owner:owner?.id,callable:scope?.id,receiver:recv,argumentTypes});
    }
  }});
}
