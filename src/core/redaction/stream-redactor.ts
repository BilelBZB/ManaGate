import { Transform, type TransformCallback } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import {recordTime} from "../metrics/profile.js";
import { redactSensitiveText } from "./value.js";

/** BEGIN marker ending its line (plain, RSA, EC, OPENSSH, DSA, ENCRYPTED, PGP … PRIVATE KEY [BLOCK]). */
const PRIVATE_KEY_BEGIN = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[ \t]*\r?$/gm;
const PRIVATE_KEY_END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
/** A PEM body line: base64 only, of any length (the parity contract includes a 780 000-character line). */
const PEM_BODY = /^[A-Za-z0-9+/=]*$/;
/** Headers that legacy encrypted PEM files place before the body. */
const PEM_HEADER = /^(?:Proc-Type|DEK-Info|Comment|Version):/;
/** An END marker is at most this long; a shorter unfinished line may still become one. */
const PEM_END_MAX = 128;

/**
 * Decide whether the BEGIN marker ending at `end` opens a real key, by looking at the next line.
 *
 * Returns `true` for a key, `false` for a mention in prose, `undefined` when more input is needed.
 * A marker quoted in a diagnostic (`expected a PEM block starting with -----BEGIN PRIVATE KEY-----`)
 * is followed by ordinary text, so the rest of the stream is no longer discarded.
 */
function opensPrivateKey(buffer: string, end: number, flush: boolean): boolean | undefined {
  const rest = buffer.slice(end).replace(/^\r?\n/, "");
  const nl = rest.indexOf("\n");
  if (nl < 0 && !flush) {
    // A long unfinished next line decides alone: 64 base64 characters is a standard PEM line.
    const partial = rest.trim();
    if (partial.length >= 64 && PEM_BODY.test(partial)) return true;
    return rest.length > PEM_END_MAX && !PEM_BODY.test(partial) ? false : undefined;
  }
  const line = (nl < 0 ? rest : rest.slice(0, nl)).trim();
  if (nl < 0 && flush) return PEM_BODY.test(line);
  return (line.length >= 16 && PEM_BODY.test(line)) || PEM_HEADER.test(line) || PRIVATE_KEY_END.test(line);
}

/**
 * Streaming secret redactor that is safe across Node chunk boundaries.
 *
 * Bounded secrets are protected using a rolling overlap. PEM private keys use an
 * explicit state machine so an arbitrarily long key is never emitted while Mana
 * waits for the matching END marker. The state is entered only when the line after
 * the BEGIN marker looks like a key body, and it is left as soon as a line appears that
 * cannot belong to a key, even without an END marker, so no output after a key is lost.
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
        if (!this.consumePrivateKey(flush)) return;
        continue;
      }

      PRIVATE_KEY_BEGIN.lastIndex = 0;
      let beginMatch: RegExpExecArray | null;
      let opened = false, waiting = false;
      while ((beginMatch = PRIVATE_KEY_BEGIN.exec(this.buffer))) {
        const end = beginMatch.index + beginMatch[0].length;
        const verdict = opensPrivateKey(this.buffer, end, flush);
        if (verdict === undefined) { waiting = true; break; }
        if (!verdict) continue;
        const safePrefix = this.buffer.slice(0, beginMatch.index);
        if (safePrefix) this.push(redactSensitiveText(safePrefix));
        this.push("[REDACTED PRIVATE KEY]");
        this.buffer = this.buffer.slice(end);
        this.insidePrivateKey = true;
        opened = true;
        break;
      }
      if (opened) continue;
      // Hold the undecided marker until its next line arrives, unless the window is already full.
      if (waiting && this.buffer.length <= this.maxWindow) return;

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
  /**
   * Discard key lines until the END marker. Returns `false` when more input is needed.
   *
   * A line that cannot belong to a key ends the state without an END marker, after a line break,
   * so a `Caused by:` line printed straight after a truncated key survives. A single base64 run of
   * any length is dropped chunk by chunk, so a 780 000-character key costs bounded memory.
   */
  private consumePrivateKey(flush: boolean): boolean {
    while (true) {
      const nl = this.buffer.indexOf("\n");
      const raw = nl < 0 ? this.buffer : this.buffer.slice(0, nl);
      const end = PRIVATE_KEY_END.exec(raw);
      if (end) {
        this.buffer = this.buffer.slice(end.index + end[0].length);
        this.insidePrivateKey = false;
        return true;
      }
      // Body lines may be indented (YAML, properties) and end with CR.
      const line = raw.trim();
      if (nl < 0) {
        // An unfinished line is kept until it is long enough to be judged, so a short
        // prose line split across chunks is never truncated; a long base64 run is key body.
        if (!flush && line.length <= PEM_END_MAX) return false;
        if (PEM_BODY.test(line)) { this.buffer = ""; return false; }
      } else if (PEM_BODY.test(line) || PEM_HEADER.test(line)) {
        this.buffer = this.buffer.slice(nl + 1);
        continue;
      }
      this.push("\n");
      this.insidePrivateKey = false;
      return true;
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
