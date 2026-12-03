type ToolItem={type?:string;command?:string;status?:string;exit_code?:number;aggregated_output?:string;tool?:string};
export function shellCategory(command:string){
  const cmd=command.replace(/^.*?(?:powershell(?:\.exe)?|pwsh(?:\.exe)?)["']?\s+-Command\s+/i,"").replace(/^["']|["']$/g,"").trim();
  if(/[;|&\r\n]/.test(cmd))return "compound";
  if(/\bnode\s+check\.mjs\s+(spring|sql|angular)\b/i.test(cmd))return "benchmark-check";
  if(/\b(?:Get-Content|cat|type)\b/i.test(cmd))return "read";
  if(/\b(?:rg|Get-ChildItem)\b/i.test(cmd))return "search";
  if(/\bgit\b/i.test(cmd))return "git";
  return "other";
}
export class ExecCoverage{
  readonly categories:Record<string,number>={};
  readonly outputTokens:Record<string,number>={};
  readonly seen=new Set<string>();
  shell=0;mcp=0;failedShell=0;failedMcp=0;repeats=0;edits=0;
  async observe(item:ToolItem){
    if(item.type==="file_change"){this.edits++;return;}
    if(item.type==="mcp_tool_call"){this.mcp++;if(item.status==="failed")this.failedMcp++;return;}
    if(item.type!=="command_execution")return;
    this.shell++;if(item.exit_code!=null&&item.exit_code!==0)this.failedShell++;
    const command=item.command??"",category=shellCategory(command);
    this.categories[category]=(this.categories[category]??0)+1;
    if(this.seen.has(command))this.repeats++;else this.seen.add(command);
    if(typeof item.aggregated_output==="string"){
      const {countTokens}=await import("./tokenizer.js");
      this.outputTokens[category]=(this.outputTokens[category]??0)+await countTokens(item.aggregated_output);
    }
  }
  summary(){return {shell:this.shell,mcp:this.mcp,edits:this.edits,failedShell:this.failedShell,failedMcp:this.failedMcp,
    repeatedCommandStrings:this.repeats,shellCategories:this.categories,localOutputTokens:this.outputTokens};}
}
