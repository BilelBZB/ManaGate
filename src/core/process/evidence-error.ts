/** Only allocation failures raised before spawning may switch to the memory path. */
export class EvidenceUnavailable extends Error {}
export function storageDenied(error:unknown){
  return ["EACCES","EPERM","EROFS","ENOSPC","EDQUOT","ENOTDIR"].includes((error as NodeJS.ErrnoException)?.code??"");
}
export function beforeSpawn(error:unknown):never{
  if(storageDenied(error))throw new EvidenceUnavailable("Evidence storage unavailable",{cause:error});
  throw error;
}
