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

  public constructor(private readonly overlapChars = 65_536) {
    super();
    if (overlapChars < 128) {
      throw new Error("StreamingRedactor overlapChars must be at least 128.");
    }
  }

  public override _transform(chunk: Buffer | string, _encoding: BufferEncoding, callback: TransformCallback): void {
    try {
      this.buffer += typeof chunk === "string" ? chunk : this.decoder.write(chunk);
      this.drain(false);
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
      const emitLength = this.buffer.lastIndexOf("\n", this.buffer.length - this.overlapChars) + 1;
      if (emitLength === 0) return;
      this.push(redactSensitiveText(this.buffer.slice(0, emitLength)));
      this.buffer = this.buffer.slice(emitLength);
      return;
    }
  }
}
