import type { parser as java } from "@lezer/java";
import ts from "typescript";
type SyntaxNode=ReturnType<typeof java.parse>["topNode"];

const springPackage="org.springframework.web.bind.annotation.";
const verbs=new Map([["GetMapping","GET"],["PostMapping","POST"],["PutMapping","PUT"],["DeleteMapping","DELETE"],["PatchMapping","PATCH"]]);

function mapping(node:SyntaxNode,source:string,imports:Set<string>) {
  const values:{name:string;path:string}[]=[];
  const mods=node.getChild("Modifiers");
  if(!mods) return values;
  for(let a=mods.firstChild;a;a=a.nextSibling) {
    if(a.name!=="MarkerAnnotation" && a.name!=="Annotation") continue;
    const ident=a.getChild("Identifier");
    if(!ident) continue;
    const name=source.slice(ident.from,ident.to);
    if(!imports.has(springPackage+"*") && !imports.has(springPackage+name)) continue;
    const args=a.getChild("AnnotationArgumentList");
    // Literal shorthand only. Additional conditions or multiple routes require independent resolution.
    const match=args ? /^\(\s*(?:(?:value|path)\s*=\s*)?"(\/?[\w/-]*)"\s*\)$/.exec(source.slice(args.from,args.to)) : ["",""];
    if(match) values.push({name,path:match[1]!});
  }
  return values;
}

/** Extract a single explicit Spring HTTP method mapping and its enclosing class prefix. */
export function springRoute(method:SyntaxNode,source:string,imports:Set<string>) {
  const mappingList=mapping(method,source,imports).filter(m=>verbs.has(m.name));
  if(mappingList.length!==1) return;
  let owner=method.parent;
  while(owner && owner.name!=="ClassDeclaration") owner=owner.parent;
  if(!owner) return;
  const modifiers=owner.getChild("Modifiers");
  const sourceModifiers=modifiers ? source.slice(modifiers.from,modifiers.to) : "";
  const typeLevel=mapping(owner,source,imports).filter(m=>m.name==="RequestMapping");
  if(typeLevel.length>1 || (/@RequestMapping\b/.test(sourceModifiers) && !typeLevel.length)) return;
  const m=mappingList[0]!;
  return verbs.get(m.name)+" /"+[typeLevel[0]?.path,m.path].filter(Boolean).join("/").split("/").filter(Boolean).join("/");
}

/** Recognize literal requests on an explicitly typed Angular HttpClient class member. */
export function angularRoute(call:ts.CallExpression,ast:ts.SourceFile,clientNames:Set<string>) {
  if(!ts.isPropertyAccessExpression(call.expression)) return;
  const verb=call.expression.name.text.toUpperCase();
  if(!["GET","POST","PUT","DELETE","PATCH"].includes(verb)) return;
  const url=call.arguments[0],receiver=call.expression.expression;
  if(!url || !ts.isStringLiteral(url) || !/^\/[\w/-]*$/.test(url.text)) return;
  if(!ts.isPropertyAccessExpression(receiver) || receiver.expression.kind!==ts.SyntaxKind.ThisKeyword) return;
  let owner:ts.Node|undefined=call.parent;
  while(owner && !ts.isClassDeclaration(owner)) owner=owner.parent;
  if(!owner || !ts.isClassDeclaration(owner)) return;
  const name=receiver.name.text;
  const typed=(param:ts.ParameterDeclaration|ts.PropertyDeclaration)=>ts.isIdentifier(param.name) && param.name.text===name
    && param.type && ts.isTypeReferenceNode(param.type) && clientNames.has(param.type.typeName.getText(ast));
  const declared=owner.members.some(m=>ts.isPropertyDeclaration(m) ? typed(m)
    : ts.isConstructorDeclaration(m) && m.parameters.some(p=>ts.isParameterPropertyDeclaration(p,m) && typed(p)));
  if(declared) return verb+" "+url.text;
}
