import ts from "typescript";
import {createHash} from "node:crypto";
import {redactSensitiveText} from "../../dist/core/redaction/value.js";

const unwrap=n=>n&&ts.isParenthesizedExpression(n)?unwrap(n.expression):n;
const property=n=>n&&ts.isPropertyAccessExpression(n)&&ts.isIdentifier(n.expression)&&n.expression.text==="tools"?n.name.text:null;
const known=new Set(["exec","apply_patch","read_file","read","search","grep","glob","list_files","exec_command","local_shell","shell_command","shell","bash","wait","write_stdin","js","js_reset","request_user_input_async","send_message_to_user_async","get_file"]);
const opaque=name=>"tool-"+createHash("sha256").update(name).digest("hex").slice(0,12);

/** Only public built-in names leave the reader in clear text. A private MCP server name is an opaque identity. */
export function toolInfo(name,type){
  const n=String(name||(type==="local_shell_call"?"local_shell":"")).toLowerCase().replace(/^functions\./,"");
  const op=n.split(/[./]/).at(-1);
  const mana=/^mcp__mana(?:gate|_gate)?__|^mana_(?:run|lookup|state|result_)/.test(n);
  const category=type==="local_shell_call"||["shell","local_shell","shell_command","exec_command","bash"].includes(n)?"shell-direct":
    n==="apply_patch"?"apply-patch":mana?"mcp-mana":n.startsWith("mcp__")||type==="mcp_tool_call"?"mcp-other":
    ["read_file","read","get_file"].includes(n)?"read-tool":["search","grep","glob","list_files"].includes(n)?"search-tool":n?"other-tool":"unknown";
  return {category,tool:known.has(n)?n:known.has(op)&&!n.startsWith("mcp")?op:n?opaque(n):"unknown",toolType:type};
}
/** Retain only a supported dialect from an explicit client shell override. */
export function recordedShell(value){
  if(value===undefined)return undefined;
  const name=typeof value==="string"?value.toLowerCase().split(/[\\/]/).at(-1)?.replace(/\.exe$/,""):"";
  return ["powershell","pwsh"].includes(name)?"powershell":name==="bash"?"bash":"unknown";
}
function literalCall(node){
  const arg=node.arguments[0];if(!arg||!ts.isObjectLiteralExpression(arg))return null;
  const fields={};let cwdKnown=true,shellSeen=false,replayShell;
  for(const p of arg.properties){
    if(!ts.isPropertyAssignment(p)||!(ts.isIdentifier(p.name)||ts.isStringLiteral(p.name)))return null;
    const k=p.name.text;
    if(k==="shell"){
      if(shellSeen||!ts.isStringLiteralLike(p.initializer))replayShell="unknown";
      else replayShell=recordedShell(p.initializer.text);
      shellSeen=true;continue;
    }
    if(k!=="cmd"&&k!=="workdir")continue;
    if(Object.hasOwn(fields,k))return null;
    if(!ts.isStringLiteralLike(p.initializer)){if(k==="cmd")return null;cwdKnown=false;}
    fields[k]=ts.isStringLiteralLike(p.initializer)?redactSensitiveText(p.initializer.text):"";
  }
  return fields.cmd?{cmd:fields.cmd,workdir:fields.workdir,cwdKnown,replayShell}:null;
}
/** Prove the source of each emitted value only for straight-line awaited calls and const aliases. */
function printPlan(ast,hits){
  const bindings=new Map(),outputs=[];
  function value(n){
    n=unwrap(n);if(!n)return;
    if(ts.isIdentifier(n))return bindings.get(n.text);
    if(ts.isAwaitExpression(n)){
      const v=unwrap(n.expression);
      if(ts.isCallExpression(v)&&hits.has(v)&&hits.get(v))return {node:v,command:hits.get(v),projection:"envelope"};
    }
    if(ts.isPropertyAccessExpression(n)&&n.name.text==="output"){
      const v=value(n.expression);if(v?.projection==="envelope")return {...v,projection:"body"};
    }
    if(ts.isCallExpression(n)&&n.arguments.length===1&&ts.isPropertyAccessExpression(n.expression)&&ts.isIdentifier(n.expression.expression)&&n.expression.expression.text==="JSON"&&n.expression.name.text==="stringify"){
      const v=value(n.arguments[0]);if(v?.projection==="envelope")return v;
    }
  }
  for(const statement of ast.statements){
    if(ts.isVariableStatement(statement)&&(statement.declarationList.flags&ts.NodeFlags.Const)){
      for(const d of statement.declarationList.declarations){
        const v=value(d.initializer);
        if(!ts.isIdentifier(d.name)||["text","tools","JSON"].includes(d.name.text)||bindings.has(d.name.text)||!v)return;
        bindings.set(d.name.text,v);
      }
    }else if(ts.isExpressionStatement(statement)){
      const n=statement.expression;
      if(!ts.isCallExpression(n)||!ts.isIdentifier(n.expression)||n.expression.text!=="text"||n.arguments.length!==1)return;
      const v=value(n.arguments[0]);if(!v)return;outputs.push(v);
    }else return;
  }
  if(outputs.length===hits.size&&new Set(outputs.map(v=>v.node)).size===hits.size)return outputs.map(({command,projection})=>({...command,projection}));
}
export function cellInfo(code){
  const generic={category:"cell-other",tool:"exec",toolType:"custom_tool_call",literals:[]};
  if(typeof code!=="string"||code.length>131072)return {...generic,category:"cell-opaque"};
  const ast=ts.createSourceFile("cell.js",code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  if(ast.parseDiagnostics.length)return {...generic,category:"cell-opaque"};
  const hits=new Map(),names=new Set();
  function visit(n){
    if(ts.isCallExpression(n)){
      const name=property(n.expression);
      if(name){names.add(name);if(name==="exec_command")hits.set(n,literalCall(n));}
    }
    ts.forEachChild(n,visit);
  }
  visit(ast);
  const literals=[...hits.values()].filter(Boolean),dynamic=hits.size-literals.length;
  const inner=names.size===1?toolInfo([...names][0],"nested"):null;
  const category=hits.size>1?"cell-multi-shell":dynamic?"cell-dynamic":hits.size?"cell-literal":
    inner&&inner.category!=="other-tool"?inner.category:"cell-other";
  return {...generic,category,tool:hits.size||!inner?"exec":"exec/"+inner.tool,literals,dynamic,staticCalls:hits.size,
    plan:hits.size?printPlan(ast,hits):undefined};
}
