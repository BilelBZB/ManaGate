export function goalTerms(goal:string):string[] {
  return [...new Set(goal.toLowerCase().match(/[\p{L}\d_]{3,}/gu) ?? [])]
      .filter(word => !/^(?:the|with|for|and|les|des|pour|avec|latest|last|recent|newest|dernier|récente?)$/.test(word)).slice(0,12);
}

interface Anchor { position:number; mask:number; shape:string; excerpt:string; score:number }

/** Bounded shortlist for noncritical stdout. Critical lines remain in the independent paginated inventory. */
export class GoalAnchors {
  private readonly words: string[];
  private readonly recent: boolean;
  private readonly pool: Anchor[] = [];
  constructor(goal:string) {
    this.recent = /\b(?:latest|last|recent|newest|dernier|récente?)\b/i.test(goal);
    this.words = goalTerms(goal);
  }
  add(line:string, position:number) {
    if (!this.words.length) return;
    const lower = line.toLowerCase();
    let mask=0, first=Infinity, score=0;
    for (const [i,word] of this.words.entries()) {
      const index = lower.indexOf(word);
      if (index >= 0) {mask |= 1 << i; first=Math.min(first,index); score++;}
    }
    if (!mask) return;
    const start = Math.max(0, first-56);
    const excerpt = (start ? "…" : "") + line.slice(start,start+320);
    const shape = excerpt.toLowerCase().replace(/[\d]+/g,"#").replace(/\s+/g," ").trim();
    const previous = this.pool.findIndex(a => a.mask === mask && a.shape === shape);
    if (previous >= 0) {
      if (!this.recent) return;
      this.pool.splice(previous,1);
    }
    this.pool.push({position, mask, shape, excerpt, score});
    this.pool.sort((a,b) => b.score-a.score || (this.recent ? b.position-a.position : a.position-b.position));
    if (this.pool.length > 12) this.pool.pop();
  }
  render(): string[] {
    const unused = this.pool.slice(), result:Anchor[]=[];
    let covered = 0;
    while (unused.length && result.length<3) {
      let best = 0, highest = -1;
      for (const [i,a] of unused.entries()) {
        let fresh = a.mask & ~covered, gain = 0;
        while (fresh) {fresh &= fresh-1; gain++;}
        const weight = a.score + 2 * gain;
        if (weight > highest) {best=i; highest=weight;}
      }
      const selected=unused.splice(best,1)[0]!;
      result.push(selected);
      covered |= selected.mask;
    }
    return result.sort((a,b) => a.position-b.position).map(a => "stdout:"+a.position+" "+a.excerpt);
  }
}
