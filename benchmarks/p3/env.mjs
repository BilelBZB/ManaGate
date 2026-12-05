export function clientEnv(extra={}){
  const keep=["PATH","SystemRoot","WINDIR","SystemDrive","ComSpec","PATHEXT","HOME","USERPROFILE","LOCALAPPDATA","APPDATA","TEMP","TMP","LANG","JAVA_HOME","CODEX_HOME"];
  const env={};for(const [k,v] of Object.entries(process.env))if(keep.some(s=>s.toUpperCase()===k.toUpperCase()))env[k.toUpperCase()==="PATH"?"PATH":k]=v;
  const clean={...env,...extra};
  for(const name of Object.keys(clean))if(/(?:API_KEY|AUTH_TOKEN|ACCESS_TOKEN)$/i.test(name))delete clean[name];
  return clean;
}
