import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {O200K_TOKEN_SPLIT_REGEX} from "gpt-tokenizer/encodingParams/constants";

class IndexedRanks {
  private constructor(private readonly data:Buffer,private readonly count:number) {}

  static async load(){
    const file=await readFile(new URL("o200k-ranks.bin",import.meta.url));
    const data=file.subarray(0,-32);
    if(data.length<12 || data.toString("ascii",0,4)!=="MGT1")throw Error("Invalid token index");
    const count=data.readUInt32LE(4);
    if(data.length!==12+8*count+data.readUInt32LE(8) ||
      !createHash("sha256").update(data).digest().equals(file.subarray(-32)))throw Error("Invalid token index");
    return new IndexedRanks(data,count);
  }

  rank(word:string) {
    let lo=0,hi=this.count;
    while(lo<hi){
      const mid=(lo+hi)>>>1,entry=12+mid*8;
      const start=this.data.readUInt32LE(entry);
      const end=mid+1===this.count?this.data.length:this.data.readUInt32LE(entry+8);
      const probe=this.data.toString("latin1",start,end);
      if(probe===word)return this.data.readUInt32LE(entry+4);
      if(probe<word)lo=mid+1;else hi=mid;
    }
    return Infinity;
  }

  countPiece(piece:string,budget:{lookups:number;visits:number}) {
    if(piece.length===1||this.rank(piece)!==Infinity)return 1;
    const parts=piece.split(""),pairs=new Map<string,number>();
    for(;;){
      budget.visits-=parts.length-1;
      if(budget.visits<0)return undefined;
      let lowest=Infinity,at=-1;
      for(let i=0;i+1<parts.length;i++){
        const pair=parts[i]!+parts[i+1]!;
        let rank=pairs.get(pair);
        if(rank===undefined){
          if(--budget.lookups<0)return undefined;
          rank=this.rank(pair);pairs.set(pair,rank);
        }
        if(rank<lowest){lowest=rank;at=i;}
      }
      if(at<0)return parts.length;
      parts.splice(at,2,parts[at]!+parts[at+1]!);
    }
  }
}

let index:Promise<IndexedRanks|undefined>|undefined;
/** Count ordinary UTF-8 bytes with the installed encoder’s boundary regex and merge ranks. The full encoder handles oversized work. */
export async function countIndexedTokens(text:string){
  if(text.length>131072)return;
  if(!text)return 0;
  index??=IndexedRanks.load().catch(()=>undefined);
  const ranks=await index;
  if(!ranks)return;
  const counts=new Map<string,number>(),budget={lookups:8192,visits:65536};
  let total=0;
  for(const [piece] of text.matchAll(O200K_TOKEN_SPLIT_REGEX)){
    if(piece.length>128)return;
    const known=counts.get(piece);
    if(known!==undefined){total+=known;continue;}
    const bytes=/[^\x00-\x7f]/.test(piece)?Buffer.from(piece,"utf8").toString("latin1"):piece;
    if(bytes.length>128)return;
    const size=ranks.countPiece(bytes,budget);
    if(size===undefined)return;
    if(counts.size<4096)counts.set(piece,size);
    total+=size;
  }
  return total;
}
