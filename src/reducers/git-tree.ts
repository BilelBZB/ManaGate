/** Adapted from RTK git_cmd::render_ls_tree. Only plain, ordered LF path listings are reversible. */
export function foldTreeListing(args:readonly string[], listing:string):string|undefined {
  const end=args.indexOf("--");
  const flags=(end<0?args:args.slice(0,end)).filter(arg=>arg.startsWith("-"));
  if(!flags.some(flag=>flag==="--name-only"||flag==="--name-status"))return;
  if(flags.some(flag=>!/^(-[rdt]+|--(?:name-only|name-status|full-tree|full-name|abbrev(?:=\d+)?))$/.test(flag)))return;
  if(!listing.endsWith("\n")||/[\0\r\uFFFD]/.test(listing))return;
  const paths=listing.slice(0,-1).split("\n");
  if(paths.length<2)return;
  const groups:string[][]=[];
  let run:string[]|undefined;
  for(const name of paths){
    if(!name||name.endsWith("/"))return;
    if(name.startsWith('"')||name.includes(" ")){
      groups.push([name.startsWith('"')?name:'"'+name+'"']);
      run=undefined;
      continue;
    }
    const split=name.lastIndexOf("/")+1,directory=split?name.slice(0,split):"./";
    if(!run||run[0]!==directory){run=[directory];groups.push(run);}
    run.push(name.slice(split));
  }
  const folded=groups.map(group=>group.join(" ")).join("\n")+"\n";
  return Buffer.byteLength(folded)<Buffer.byteLength(listing)?folded:undefined;
}
