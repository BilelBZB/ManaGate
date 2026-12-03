import { Transform, type TransformCallback } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import {recordTime} from "../metrics/profile.js";
import { redactSensitiveText } from "./value.js";

const PRIVATE_KEY_BEGIN = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;
const PRIVATE_KEY_END = /-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;

/**
 * Streaming secret redactor that is safe across Node chunk boundaries.
 *
 * Bounded secrets are protected using a rolling overlap. PEM private keys use an
 * explicit state machine so an arbitrarily long key is never emitted while Mana
 * waits for the matching END marker.
 */
export class StreamingRedactor extends Transform {
  private readonly decoder = new StringDecoder("utf8");
  private buffer = "";
  private insidePrivateKey = false;
  private oversized?: "label"|"value"|"bearer"|"credential"|"uriPassword";
  private readonly maxWindow:number;

  public constructor(private readonly overlapChars = 65_536) {
    super();
    this.maxWindow=Math.max(4096,2*overlapChars);
    if (overlapChars < 128) {
      throw new Error("StreamingRedactor overlapChars must be at least 128.");
    }
  }

  public override _transform(chunk: Buffer | string, _encoding: BufferEncoding, callback: TransformCallback): void {
    try {
      const text=typeof chunk==="string"?chunk:this.decoder.write(chunk);
      for(let i=0;i<text.length;i+=16384){this.buffer+=text.slice(i,i+16384);this.drain(false);}
      callback();
    } catch (error) {
      callback(error as Error);
    }
  }

  public override _flush(callback: TransformCallback): void {
    try {
      this.buffer += this.decoder.end();
      this.drain(true);
      callback();
    } catch (error) {
      callback(error as Error);
    }
  }

  /** Emits all currently safe data while retaining enough overlap for split secrets. */
  private drain(flush:boolean){
    if(!process.env.MANA_PROFILE_FILE)return this.drainBuffer(flush);
    const start=performance.now();try{return this.drainBuffer(flush);}finally{recordTime("redaction",performance.now()-start);}
  }
  private drainBuffer(flush: boolean): void {
    while (true) {
      if(this.oversized && !this.finishField())return;
      if (this.insidePrivateKey) {
        const endMatch = PRIVATE_KEY_END.exec(this.buffer);
        if (!endMatch) {
          // The key body is deliberately discarded. Keep only enough tail to detect
          // an END marker that itself is split across the next stream chunk.
          if (this.buffer.length > 256) this.buffer = this.buffer.slice(-256);
          return;
        }

        this.buffer = this.buffer.slice(endMatch.index + endMatch[0].length);
        this.insidePrivateKey = false;
        continue;
      }

      const beginMatch = PRIVATE_KEY_BEGIN.exec(this.buffer);
      if (beginMatch) {
        const safePrefix = this.buffer.slice(0, beginMatch.index);
        if (safePrefix) this.push(redactSensitiveText(safePrefix));
        this.push("[REDACTED PRIVATE KEY]");
        this.buffer = this.buffer.slice(beginMatch.index + beginMatch[0].length);
        this.insidePrivateKey = true;
        continue;
      }

      if (flush) {
        if (this.buffer) this.push(redactSensitiveText(this.buffer));
        this.buffer = "";
        return;
      }

      if (this.buffer.length <= this.overlapChars) return;
      // Emit complete lines only. Splitting a token at the overlap boundary
      // lets each half appear benign when the redaction expressions run.
      const edge=this.buffer.length-this.overlapChars;
      let cut=this.buffer.lastIndexOf("\n",edge)+1;
      if(!cut && this.buffer.length<=this.maxWindow)return;
      if(!cut){
        const spaces=/\s+/g;let match:RegExpExecArray|null;
        while((match=spaces.exec(this.buffer)) && match.index<edge)cut=Math.min(edge,match.index+match[0].length);
      }
      if(cut){
        const prefix=this.buffer.slice(0,cut);
        const pending=/(?:\bBearer\s+|(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)[=:]\s*)$/i.exec(prefix);
        if(pending){
          this.push(redactSensitiveText(prefix.slice(0,pending.index))+pending[0]);
          this.oversized=pending[0].toLowerCase().startsWith("bearer")?"bearer":"label";
        }else this.push(redactSensitiveText(prefix));
        this.buffer=this.buffer.slice(cut);continue;
      }
      // An unbroken field can exceed the window. Stream plain bytes and mask only credential-shaped fields.
      const marker=/AKIA[0-9A-Z]{16}|(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)[=:]|\b(?:gh[pousr]_[A-Za-z0-9_]{20}|sk-(?:ant-)?[A-Za-z0-9_-]{20}|eyJ[A-Za-z0-9_-]{10})|:\/\//i.exec(this.buffer);
      if(marker && marker.index<edge){
        this.push(redactSensitiveText(this.buffer.slice(0,marker.index)));
        const value=marker[0];
        if(/^AKIA[0-9A-Z]{16}$/.test(value)){this.push("[REDACTED]");}
        else if(value==="://"){this.push("://[REDACTED]");this.oversized="uriPassword";}
        else if(/[=:]$/.test(value)){this.push(value);this.oversized="label";}
        else {this.push("[REDACTED]");this.oversized="credential";}
        this.buffer=this.buffer.slice(marker.index+value.length);continue;
      }
      let safe=edge-Math.min(64,edge-1);
      if(/[\uD800-\uDBFF]/.test(this.buffer[safe-1]??""))safe--;
      this.push(redactSensitiveText(this.buffer.slice(0,safe)));this.buffer=this.buffer.slice(safe);
      return;
    }
  }
  /** Consume the remainder without retaining an arbitrarily large field or publishing a partial secret. */
  private finishField(){
    if(this.oversized==="label"||this.oversized==="bearer"){
      const spaces=/^\s*/.exec(this.buffer)![0];
      if(spaces){this.push(spaces);this.buffer=this.buffer.slice(spaces.length);}
      if(!this.buffer)return false;
      if(this.oversized==="label" && this.buffer.startsWith("&")){this.oversized=undefined;return true;}
      this.push("[REDACTED]");this.oversized=this.oversized==="label"?"value":"credential";
    }
    const delimiter=this.oversized==="value"?/[\s&]/:this.oversized==="uriPassword"?/[@/\s]/:/[^a-zA-Z0-9._~+\/=\-]/;
    const at=this.buffer.search(delimiter);
    if(at<0){this.buffer="";return false;}
    this.buffer=this.buffer.slice(at);
    this.oversized=undefined;return true;
  }
}
