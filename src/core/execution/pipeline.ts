/** Text classification for an already authorized shell. Never executes, expands or rewrites an argument. */
export type PipelineShell = "powershell" | "bash";
export type PipelineForm = "read" | "windowed-read" | "search" | "git-read" | "filtered-build" | "mixed" | "single";
export interface PipelineVerdict {
    form: PipelineForm;
    head: string;
    reducer?: {
        executable: string;
        args: string[];
    };
    /** Head projection for counterfactual measurement only. Never used to authorize a process. */
    studyHead?: {
        executable: string;
        args: string[];
    };
    write: boolean | null;
    redirect: boolean;
    variable: boolean;
    subexpression: boolean;
    machine: boolean;
    reason: string;
    candidate: boolean;
    /** Only a retained corpus with net benefit may qualify a default route. The current set is empty. */
    enabled: boolean;
}
interface Stage {
    args: string[];
    after: string;
}
const reads = new Set(["get-content", "gc", "cat", "type", "head", "tail", "nl", "sed"]);
const searches = new Set(["rg", "grep", "select-string", "get-childitem", "ls", "find", "fd"]);
const filters = new Set(["rg", "grep", "select-string"]);
const builds = new Set(["mvn", "mvnw", "mvnd", "npm", "ng", "tsc", "cargo", "dotnet", "gradle", "gradlew"]);
const writes = new Set(["set-content", "add-content", "out-file", "tee-object", "tee", "remove-item", "copy-item", "move-item", "new-item", "rm", "mv", "cp", "mkdir", "touch"]);
const gitWrite = new Set(["add", "commit", "push", "merge", "rebase", "restore", "checkout", "switch", "reset", "clean", "apply", "pull"]);
const normal = (s: string) => s.toLowerCase().replace(/\.exe$/, "");
const select = new Set(["select-object", "select"]);
const recognized = (s: string) => reads.has(s) || searches.has(s) || builds.has(s) || writes.has(s) || select.has(s) || s === "git" || s.startsWith("format-") || s === "convertto-json";
/** Preserve quote boundaries and active separators. An unsupported expansion leaves the observation untouched. */
function scan(input: string, shell: PipelineShell) {
    const stages: Stage[] = [];
    let args: string[] = [], word = "", quote = "", started = false, unknown = false;
    let redirect = false, variable = false, subexpression = false;
    const ps = shell === "powershell";
    function emit() {
        if (started) args.push(word);
        word = "";
        started = false;
    }
    function stage(after: string) {
        emit();
        if (args.length) {
            stages.push({ args, after });
            args = [];
        } else if (after !== "\n") {
            unknown = true;
        }
    }
    for (let i = 0; i < input.length; i++) {
        const c = input[i]!, next = input[i + 1];
        if (quote) {
            if (c === quote) {
                if (ps && next === c) {
                    word += c;
                    i++;
                }
                else
                    quote = "";
            }
            else if (quote === '"' && (c === "$" || c === String.fromCharCode(96) || (!ps && c === "\\"))) {
                if (c === "$") {
                    variable = true;
                    if (next === "(")
                        subexpression = true;
                }
                unknown = true;
                word += c;
            }
            else
                word += c;
            continue;
        }
        if (c === "'" || c === '"') {
            quote = c;
            started = true;
            continue;
        }
        if (c === " " || c === "\t") {
            emit();
            continue;
        }
        if (c === "\r" && next === "\n")
            continue;
        if (c === "|" || c === ";" || c === "&" || c === "\n") {
            let op = c;
            if (next === c || c === "|" && next === "&") {
                op += next;
                i++;
            }
            if (!["|", ";", "\n", "&&", "||"].includes(op))
                unknown = true;
            stage(op);
            continue;
        }
        if (c === ">" || c === "<")
            redirect = true;
        if (c === "$")
            variable = true;
        if (c === "(" || c === ")" || c === "{" || c === "}" || c === String.fromCharCode(96) && !ps)
            subexpression = true;
        if (c === String.fromCharCode(96) || !ps && c === "\\" || c === "#" || /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(c) || /[^\S \t]/u.test(c) || /[‘’“”]/u.test(c) || /[*?[\]@]/.test(c))
            unknown = true;
        if ((!ps && c === "\\" || ps && c === String.fromCharCode(96)) && next) {
            word += next;
            i++;
        }
        else
            word += c;
        started = true;
    }
    emit();
    if (args.length)
        stages.push({ args, after: "" });
    if (quote || stages.at(-1)?.after === "|" || stages.some(s => s.after === "&&" || s.after === "||"))
        unknown = true;
    return { stages, unknown, redirect, variable, subexpression };
}
function gitArgs(args: string[]) {
    let i = 0;
    while (i < args.length) {
        if (args[i] === "--no-pager")
            i++;
        else if (args[i] === "-C" && args[i + 1])
            i += 2;
        else if (args[i] === "-c" && /^safe\.directory=.+$/i.test(args[i + 1] ?? ""))
            i += 2;
        else
            break;
    }
    return args.slice(i);
}
function plainGit(args: string[]) {
    const [sub, ...rest] = gitArgs(args);
    if (!sub || !["status", "diff", "log"].includes(sub))
        return false;
    // Positional operands after -- are literal paths. No external diff, format strings, ext-diff drivers or aliases.
    const end = rest.indexOf("--"), flags = rest.slice(0, end < 0 ? undefined : end);
    return flags.every(a => /^(?:--no-color|--no-pager|--no-ext-diff|--cached|--staged|--untracked-files(?:=(?:all|normal|no))?|-n\d+|--max-count=\d+)$/.test(a));
}
function plainSearch(name: string, args: string[]) {
    if (!filters.has(name) || !args.length)
        return false;
    const end = args.indexOf("--");
    const options = args.slice(0, end < 0 ? undefined : end);
    const known = name === "select-string" ? /^(?:-Pattern|-SimpleMatch|-CaseSensitive|-LiteralPath|-Path)$/i :
        /^(?:-[nHiFh]+|--line-number|--with-filename|--ignore-case|--fixed-strings|--no-heading|--color=never|--files)$/;
    for (let i = 0; i < options.length; i++) {
        const flag = options[i]!;
        if (name === "rg" && (flag === "-g" || flag === "--glob")) {
            if (!options[++i])
                return false;
        }
        else if (flag.startsWith("-") && !known.test(flag))
            return false;
    }
    return true;
}
function readBuild(head: string, args: string[]) {
    if (/^mvn(?:w|d)?$/.test(head))
        return args.length > 0 && args.every(a => ["test", "verify", "compile", "package", "-o", "--offline", "-q"].includes(a));
    const signature = args.join(" ");
    return head === "npm" ? /^(test|run (test|build|typecheck))$/.test(signature) : head === "ng" ? /^(build|test|lint)$/.test(signature) :
        head === "tsc" ? signature === "--noEmit" : ["cargo", "dotnet", "gradle", "gradlew"].includes(head) && /^(test|build|check)$/.test(signature);
}
/** Only the final visible stream is considered. A candidate still requires corpus qualification. */
export function classifyPipeline(input: string, shell: PipelineShell): PipelineVerdict {
    if (input.length > 65536)
        return { form: "mixed", head: "other", write: null, redirect: false, variable: false, subexpression: false, machine: false, reason: "size-limit", candidate: false, enabled: false };
    const { stages, unknown, redirect, variable, subexpression } = scan(input, shell);
    const names = stages.map(s => normal(s.args[0] ?? "")), first = names[0] ?? "", head = recognized(first) ? first : "other";
    const machine = stages.some((s, i) => names[i] === "convertto-json" || names[i]!.startsWith("format-") || s.args.slice(1).some((v, j) => /^--(?:json|porcelain|null|format|pretty|csv|name-only|name-status|stat|numstat|raw|short)(?:=|$)|^-z$|^-ojson$/i.test(v) || v === "-o" && s.args[j + 2]?.toLowerCase() === "json"));
    const writing = redirect || stages.some((s, i) => writes.has(names[i]!) || names[i] === "git" && gitWrite.has(gitArgs(s.args.slice(1))[0] ?? "") || names[i] === "find" && s.args.includes("-delete"));
    const window = stages.some((s, i) => ["head", "tail", "sed"].includes(names[i]!) || s.args.some(v => /^(?:-first|-last|-skip|-totalcount|-tail|-head|--max-count(?:=.+)?|-m\d*)$/i.test(v)));
    const hasRead = names.some(n => reads.has(n));
    const seq = stages.slice(0, -1).some(s => s.after !== "|");
    const sourceArgs = stages[0]?.args.slice(1) ?? [];
    let form: PipelineForm = "mixed";
    if (stages.length < 2)
        form = "single";
    else if (hasRead)
        form = window ? "windowed-read" : "read";
    else if (searches.has(first) && names.every(n => searches.has(n) || select.has(n)))
        form = "search";
    else if (first === "git" && names.every(n => n === "git" || filters.has(n) || select.has(n)))
        form = "git-read";
    else if (builds.has(first) && !seq && names.slice(1).every(n => filters.has(n) || select.has(n)))
        form = "filtered-build";
    const literal = stages.every((s, i) => {
        const n = names[i]!, args = s.args.slice(1);
        if (n === "git")
            return plainGit(args);
        if (builds.has(n))
            return i === 0 && readBuild(n, args);
        return plainSearch(n, args);
    });
    const consistent = seq ? names.every((n, i) => n === first && (n !== "git" || gitArgs(stages[i]!.args.slice(1))[0] === gitArgs(sourceArgs)[0])) :
        names.slice(1).every(n => filters.has(n));
    const reason = writing ? "write-or-redirect" : machine ? "explicit-format" : subexpression ? "subexpression" : variable ? "variable" :
        unknown || shell === "bash" && stages.some(s => s.args[0] !== normal(s.args[0] ?? "")) ? "unknown-syntax" : window ? "explicit-window" : hasRead ? "preserve-source" : form === "single" ? "separate-command" :
            !literal || !consistent || form === "mixed" ? "unproven-shape" : "candidate";
    return { form, head, write: writing ? true : unknown || variable || subexpression || !literal ? null : false, redirect, variable, subexpression, machine,
        reason, enabled: false, studyHead: { executable: head === "other" ? "opaque-shell" : head, args: head === "other" ? [] : first === "git" ? gitArgs(sourceArgs) : sourceArgs }, candidate: reason === "candidate", reducer: reason === "candidate" ? { executable: first, args: first === "git" ? gitArgs(sourceArgs) : sourceArgs } : undefined };
}
