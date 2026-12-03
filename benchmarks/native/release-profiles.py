"""Local Linux experiment. Build from the same lockfile, then interleave equivalent Git calls."""
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

PROFILE = {
    # Cargo's default release uses local thin LTO when applicable.
    "default": ("false", "16"),
    "units1": ("false", "1"),
    "thin": ("thin", "1"),
    "full": ("fat", "1"),
}
REPS = 20
ROOT = Path(__file__).resolve().parents[2]


def timed(args, cwd, env, output):
    start = time.perf_counter_ns()
    proc = subprocess.Popen(args, cwd=cwd, env=env, stdout=output)
    _, status, usage = os.wait4(proc.pid, 0)
    proc.returncode = os.waitstatus_to_exitcode(status)
    if proc.returncode:
        raise subprocess.CalledProcessError(proc.returncode, args)
    return dict(ms=(time.perf_counter_ns()-start)/1e6,
                cpuMs=(usage.ru_utime+usage.ru_stime)*1000, rssKiB=usage.ru_maxrss)


def pct(rows, key, p):
    values = sorted(r[key] for r in rows)
    return round(values[math.ceil(p*len(values))-1], 3)


def main():
    scratch = Path(tempfile.mkdtemp(dir=os.environ.get("MANA_VALIDATION_DIR"),prefix="mana-release-"))
    repo = scratch / "corpus"
    repo.mkdir()
    env = dict(os.environ, LC_ALL="C", GIT_CONFIG_NOSYSTEM="1",
               GIT_CONFIG_GLOBAL=str(scratch/"empty-config"), MANA_HOME=str(scratch/"proofs"))
    subprocess.run(["git","init","-q","-b","main"], cwd=repo, check=True, env=env)
    subprocess.run(["git","config","status.showUntrackedFiles","all"], cwd=repo, check=True, env=env)
    for i in range(48):
        name = f"Invoice detail {i}.java" if i%2 else f"TaxCalculator_{i}.java"
        (repo/name).write_text("class Example {}\n")
    raw = subprocess.check_output(["git","status"], cwd=repo, env=env).decode()
    build = {}
    binaries = {}
    for name,(lto,units) in PROFILE.items():
        if shutil.disk_usage(scratch).free < 10*1024**3:
            raise RuntimeError("10 GiB scratch reserve required")
        target = Path(os.environ.get("CARGO_TARGET_DIR", ROOT/"native"/"target"))
        config = dict(env, CARGO_PROFILE_RELEASE_LTO=lto, CARGO_PROFILE_RELEASE_CODEGEN_UNITS=units,
                      CARGO_PROFILE_RELEASE_OPT_LEVEL="3", CARGO_PROFILE_RELEASE_PANIC="unwind",
                      CARGO_INCREMENTAL="0", CARGO_TARGET_DIR=str(target))
        build[name] = timed(["cargo","build","--manifest-path","native/Cargo.toml",
                             "--release","--locked","--offline","--no-default-features","--features","prebuilt"],
                             ROOT,config,sys.stderr)
        binary = target/"release"/"mana-representation-lab"
        saved = scratch/name
        shutil.copy2(binary, saved)
        binaries[name] = str(saved)
        build[name].update(bytes=binary.stat().st_size,lto=lto,codegenUnits=int(units))
    modes = [
        ("indexed","store","status"), ("fullBpe","store","status"),
        ("indexed","auto","status"), ("indexed","auto","diff"), ("indexed","store","diff"),
    ]
    arms = [(name,tokenizer,policy,cmd) for tokenizer,policy,cmd in modes for name in PROFILE]
    rows = []
    texts = []
    proof_root = Path(env["MANA_HOME"])/"sessions"/"LAB"/"results"
    for i in range(REPS):
        for name,tokenizer,policy,cmd in arms[i%len(arms):]+arms[:i%len(arms)]:
            config = dict(env)
            if tokenizer=="fullBpe":
                config["MANA_LAB_FULL_BPE"]="1"
            before = set(proof_root.iterdir()) if proof_root.exists() else set()
            with tempfile.TemporaryFile() as output:
                row = timed([binaries[name],"capture",policy,"git",cmd],repo,config,output)
                output.seek(0)
                text = output.read().decode()
            fresh = set(proof_root.iterdir())-before if proof_root.exists() else set()
            assert len(fresh)==int(policy=="store" or cmd=="status")
            if fresh:
                directory = fresh.pop()
                meta = json.loads((directory/"metadata.json").read_text())
                expected = raw if cmd=="status" else ""
                assert subprocess.check_output([binaries[name],"recall",meta["id"],"stdout"],env=config).decode()==expected
            if cmd=="status":
                assert re.search(r"result="+re.escape(meta["id"])+r"\n$",text)
                assert "TaxCalculator_" in text and "Invoice detail" in text
            else:
                assert text==""
            row.update(profile=name,tokenizer=tokenizer,policy=policy,command=cmd,iteration=i)
            texts.append(text)
            rows.append(row)
    token_script = """import {encode} from 'gpt-tokenizer/encoding/o200k_base';
import {readFileSync} from 'node:fs';
console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(s=>encode(s,{disallowedSpecial:new Set()}).length)));"""
    counts = json.loads(subprocess.check_output(["node","--input-type=module","-e",token_script],
                        cwd=ROOT,input=json.dumps(texts).encode()))
    for row,count in zip(rows,counts,strict=True):
        row["tokens"]=count
    warm = []
    for name,binary in binaries.items():
        with subprocess.Popen([binary,"batch"],cwd=repo,env=env,stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE,text=True) as proc:
            for i in range(REPS+1):
                start = time.perf_counter_ns()
                proc.stdin.write('["store","git","status"]\n')
                proc.stdin.flush()
                obs = json.loads(proc.stdout.readline())
                ms = (time.perf_counter_ns()-start)/1e6
                assert obs["exit"]==0 and obs["stderr"]==""
                receipt = re.search(r"result=([0-9A-F]{8})\n$",obs["stdout"]).group(1)
                assert subprocess.check_output([binary,"recall",receipt,"stdout"],env=env).decode()==raw
                if i: warm.append(dict(profile=name,ms=ms))
            proc.stdin.close()
            assert proc.wait()==0
    summary = []
    for name,tokenizer,policy,cmd in arms:
        sample = [r for r in rows if (r["profile"],r["tokenizer"],r["policy"],r["command"])==(name,tokenizer,policy,cmd)]
        summary.append(dict(profile=name,tokenizer=tokenizer,policy=policy,command=cmd,
                        p50=pct(sample,"ms",.5),p95=pct(sample,"ms",.95),cpuP50=pct(sample,"cpuMs",.5),
                        rssP50=pct(sample,"rssKiB",.5),tokensP50=pct(sample,"tokens",.5)))
    report=dict(build=build,summary=summary,rows=rows,warm=[dict(profile=n,
                p50=pct([r for r in warm if r["profile"]==n],"ms",.5),
                p95=pct([r for r in warm if r["profile"]==n],"ms",.95)) for n in binaries],
                rawSha256=hashlib.sha256(raw.encode()).hexdigest(),
                scope="Local Linux host, common build target and offline registry. Incremental build timings depend on prior artifacts. One build per profile. Cold means a new process with a warm OS file cache. wait4 includes reaped descendants; recall and exact provider-independent token verification outside timing.")
    Path(sys.argv[1]).write_text(json.dumps(report,indent=2))


if __name__=="__main__":
    main()
