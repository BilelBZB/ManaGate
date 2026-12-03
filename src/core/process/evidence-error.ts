import type {CommandExecution} from "../../domain/types.js";
/** Only allocation failures raised before spawning may switch to the memory path. */
export class EvidenceUnavailable extends Error {}
export function storageDenied(error:unknown){
  return ["EACCES","EPERM","EROFS","ENOSPC","EDQUOT","ENOTDIR"].includes((error as NodeJS.ErrnoException)?.code??"");
}
export function beforeSpawn(error:unknown):never{
  if(storageDenied(error))throw new EvidenceUnavailable("Evidence storage unavailable",{cause:error});
  throw error;
}

/** Both redacted streams are complete, but metadata or reduced output could not be committed. */
export class UnpublishedExecution extends Error {
  constructor(readonly execution:CommandExecution, cause:unknown, readonly streamed:{stdout?:boolean;stderr?:boolean}={}){super("Unable to publish captured evidence",{cause});}
}
