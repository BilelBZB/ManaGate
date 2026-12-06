import path from "node:path";

/** Decode Codex's printable argv, without interpreting shell syntax or expanding data. */
export function displayedPowerShell(text){
  if(typeof text!=="string"||text.length>128*1024)return null;
  const words=[];let word="",quote="",started=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quote && c===quote){quote="";continue;}
    if(!quote && (c==="'"||c==='"')){quote=c;started=true;continue;}
    if(c==="\\" && quote!=="'" && (!quote||/["\\$`\n]/.test(text[i+1]??""))){
      if(++i>=text.length)return null;
      if(text[i]!=="\n")word+=text[i];started=true;continue;
    }
    if(!quote && /\s/.test(c)){if(started)words.push(word);word="";started=false;continue;}
    if(!quote && /[;&|<>$`]/.test(c))return null;
    started=true;word+=c;
  }
  if(quote)return null;
  if(started)words.push(word);
  if(words.length!==3||words[1].toLowerCase()!=="-command")return null;
  const executable=path.win32.normalize(words[0]).toLowerCase();
  const expected=path.win32.join(process.env.SystemRoot??"C:\\Windows","System32","WindowsPowerShell","v1.0","powershell.exe").toLowerCase();
  return executable===expected?words[2]:null;
}

/** Separate ripgrep's literal pattern, which may look like an absolute path, from its file operands. */
export function searchTargets(args){
  let files=false,end=false;const operands=[];
  for(let i=0;i<args.length;i++){
    const a=args[i];
    if(!end && a==="--"){end=true;continue;}
    if(!end && ["--files","-n","-i","-l","-F","-S","--line-number","--no-heading"].includes(a)){files||=a==="--files";continue;}
    if(!end && (a==="-g"||a==="--glob")){if(!args[++i]||args[i].startsWith("-"))return null;continue;}
    if(!end && a.startsWith("-"))return null;
    operands.push(a);
  }
  if(!files&&!operands.length)return null;
  const targets=files?operands:operands.slice(1);
  return targets.length?targets:["."];
}

/** Enter the narrow Git metadata path only for simple read operations on the cell's own repository. */
export function fixtureGit(args){
  let cwd;
  if(args[0]==="-C"){cwd=args[1];if(!cwd)return null;args=args.slice(2);}
  const [cmd,...flags]=args,options={status:["--short","-s","--branch","-b","--porcelain","--porcelain=v1"],
    log:["--oneline","--no-decorate"],"ls-files":["-z","--cached"]};
  if(!Object.hasOwn(options,cmd))return null;
  for(let i=0;i<flags.length;i++){
    if(cmd==="log"&&flags[i]==="-n" && /^\d+$/.test(flags[i+1]??"")){i++;continue;}
    if(!options[cmd].includes(flags[i]))return null;
  }
  return {cwd:cwd??"."};
}
