/** Unique shared lines in increasing order (patience diff). Coordinates are byte offsets in the original streams. */
export function lineAnchors(a:Buffer,b:Buffer) {
  function positions(input:Buffer) {
    const map=new Map<string,{start:number;end:number}|null>();
    for(let start=0,count=0;start<input.length;count++){
      if(count>=16384)return;
      const lf=input.indexOf(10,start),end=lf<0?input.length:lf+1;
      const line=input.toString("utf8",start,end);
      map.set(line,map.has(line)?null:{start,end});
      start=end;
    }
    return map;
  }
  const left=positions(a),right=positions(b);
  if(!left||!right)return [];
  const pairs:{a:number;b:number;length:number}[]=[];
  for(const [key,p] of left){
    const q=right.get(key);
    if(p&&q&&a.subarray(p.start,p.end).equals(b.subarray(q.start,q.end)))pairs.push({a:p.start,b:q.start,length:p.end-p.start});
  }
  const tails:number[]=[],previous:number[]=[];
  for(let i=0;i<pairs.length;i++){
    let lo=0,hi=tails.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(pairs[tails[mid]!]!.b<pairs[i]!.b)lo=mid+1;else hi=mid;}
    previous[i]=lo?tails[lo-1]!:-1;tails[lo]=i;
  }
  const result:typeof pairs=[];
  for(let i=tails.at(-1)??-1;i>=0;i=previous[i]!)result.push(pairs[i]!);
  return result.reverse();
}
