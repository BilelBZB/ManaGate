import fs from "node:fs";
const start=performance.now();
process.env.MANA_BENCH_IMPORT_START=String(start);
process.once("exit",()=>{const r=process.resourceUsage();
 fs.appendFileSync(process.env.MANA_BENCH_SAMPLE,JSON.stringify({bootstrapMs:performance.nodeTiming.bootstrapComplete,preloadReadyMs:start,cpuMs:(r.userCPUTime+r.systemCPUTime)/1000,peakRssBytes:r.maxRSS*1024})+"\n");
});
