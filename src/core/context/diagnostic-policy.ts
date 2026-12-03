/** Suppress only identified Maven framework boilerplate when supplementing the canonical reducer. */
export function neededSupplement(line:string,kind:string,goal:string):boolean{
  if(kind!=="MAVEN")return true;
  const s=line.trim().replace(/^\[(?:ERROR|WARNING|INFO)\]\s*/,"");
  if(!s || /^\[?ERROR\]?$/.test(s))return false;
  const relevant=goal.toLowerCase().split(/\s+/).some(t=>t.length>=4&&s.toLowerCase().includes(t));
  if(relevant)return true;
  if(/^at (?:org\.springframework\.(?:test|util)\.|org\.junit\.|org\.apache\.maven\.|org\.apache\.maven\.surefire\.|java\.base\/|java\.lang\.reflect\.|jdk\.internal\.reflect\.)/.test(s))return false;
  if(/^(?:-> \[Help \d+\]|\[Help \d+\] https?:\/\/cwiki\.apache\.org\/|To see the full stack trace of the errors, re-run Maven|Re-run Maven using the -X switch|For more information about the errors and possible solutions|See dump files \(if any exist\)|See .+surefire-reports for the individual test results\.|-{4,}$|BUILD FAILURE$)/.test(s))return false;
  return true;
}
