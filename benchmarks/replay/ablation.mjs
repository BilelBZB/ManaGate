import {registerHooks} from "node:module";

/** Benchmark-only substitutions at the exact candidate boundary. All other production exports are forwarded. */
export function installAblations(){
  const rules=[["/core/context/codec.js","tableCandidates","noCodec"],["/core/context/delivery.js","chooseDelivery","noHistory"]];
  return registerHooks({load(url,context,next){
    const rule=rules.find(([suffix])=>url.endsWith(suffix));
    if(!rule)return next(url,context);
    const original=JSON.stringify(url+"?original-replay-module"),[,name,arm]=rule;
    return {format:"module",shortCircuit:true,source:`export * from ${original};import {${name} as impl} from ${original};
      export function ${name}(...args){if(process.env.MANA_REPLAY_ARM===${JSON.stringify(arm)}){if(${JSON.stringify(arm)}==="noHistory")args[3]=[];else return undefined;}return impl(...args);}`};
  }});
}
