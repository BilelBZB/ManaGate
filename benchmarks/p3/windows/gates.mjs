/** Require OS denials, positive controls and the treatment-specific client inventory. */
export function readyProbe(client,arm,b,g,f) {
  if(arm==="R"&&!/\b0\.49\.0\b/.test(b?.rtk??""))return false;
  if(!b?.boundary?.passed||!g?.boundary?.passed||b.connection!=="connected"||!["EACCES","EPERM"].includes(g.connection)||f!==true)return false;
  const servers=arm.startsWith("H")?["mana"]:[];
  return client==="codex"&&b.sandbox?.passed===true&&JSON.stringify(b.servers)===JSON.stringify(servers)&&(!servers.length||b.mcp?.works===true);
}
