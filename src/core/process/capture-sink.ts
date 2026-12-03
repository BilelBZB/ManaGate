import type {FileHandle} from "node:fs/promises";
import {Writable} from "node:stream";
import {storageDenied} from "./evidence-error.js";

/** Only redacted chunks reach this sink. On quota loss replay the committed prefix and then stream live. */
export class CaptureSink extends Writable {
  private written=0;
  public streamed=false;
  constructor(private readonly file:Pick<FileHandle,"write"|"read">,private readonly fallback:NodeJS.WritableStream){super();}
  private emitChunk(chunk:Buffer):Promise<void>{
    return new Promise((resolve,reject)=>this.fallback.write(chunk,error=>error?reject(error):resolve()));
  }
  private async copyPrefix(){
    const page=Buffer.allocUnsafe(32768);
    for(let offset=0;offset<this.written;){
      const size=Math.min(page.length,this.written-offset);
      const {bytesRead}=await this.file.read(page,0,size,offset);
      if(!bytesRead)throw Error("Captured evidence became unreadable before fallback");
      await this.emitChunk(page.subarray(0,bytesRead));offset+=bytesRead;
    }
  }
  private async store(chunk:Buffer){
    let offset=0;
    while(!this.streamed && offset<chunk.length){
      try{
        const {bytesWritten}=await this.file.write(chunk,offset,chunk.length-offset,this.written);
        if(!bytesWritten)throw Error("Evidence write made no progress");
        this.written+=bytesWritten;offset+=bytesWritten;
      }catch(error){
        if(!storageDenied(error))throw error;
        this.streamed=true;
        await this.copyPrefix();
      }
    }
    if(this.streamed && offset<chunk.length)await this.emitChunk(chunk.subarray(offset));
  }
  override _write(chunk:Buffer,_encoding:BufferEncoding,callback:(error?:Error|null)=>void){
    this.store(chunk).then(()=>callback(),callback);
  }
}
