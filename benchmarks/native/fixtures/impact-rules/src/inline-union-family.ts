export type R6Shape={r6ShapeKind:"a";r6ShapeSize:number}|{r6ShapeKind:"b";r6ShapeSize:string}|{r6ShapeKind:"c";r6ShapeRanges:readonly [number,number][]};
export function r6ShapeIn(shape:R6Shape){
  if("r6ShapeSize" in shape){ return shape.r6ShapeKind; }
  return 0;
}
export function r6ShapeClosure(shape?:R6Shape){
  if(!shape)return 0;
  if(shape.r6ShapeKind==="c")return 1;
  return [1].map(()=>shape.r6ShapeKind==="a" || shape.r6ShapeSize);
}
export const r6ShapeValue:R6Shape={r6ShapeKind:"b",r6ShapeSize:"s"};
