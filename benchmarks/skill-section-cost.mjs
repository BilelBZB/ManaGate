/** Offline microbenchmark on the reviewed ECC snapshot. Scores verbatim facts at a fixed 256-token context budget. */
import {readSkill} from "../dist/core/tools/skills.js";
import {skillExcerpt} from "../dist/core/tools/skill-sections.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const id="springboot-tdd",body=await readSkill(id);
const cases=[
  ["Workflow",["Write tests first","Implement minimal code","Refactor with tests green","Enforce coverage"]],
  ["Testcontainers",["reusable containers","Postgres/Redis","@DynamicPropertySource","JDBC URLs"]],
  ["Assertions",["AssertJ","assertThat","jsonPath","assertThatThrownBy"]],
  ["CI Commands",["mvn -T 4 test","mvn verify","./gradlew test jacocoTestReport","isolated"]]
];
const cap=256,outline=skillExcerpt(body,"sections",[]),[revision,...headings]=outline.trimEnd().split("\n");
const cost=async(...s)=>(await Promise.all(s.map(countTokens))).reduce((a,b)=>a+b,0);
const fullRequest="mana skills show "+id,listRequest="mana skills sections "+id;
let prefix="";for(const line of body.match(/[^\n]*\n|[^\n]+$/g)??[]){
  if(await cost(fullRequest,prefix+line)>cap)break;prefix+=line;
}
const results=[];
for(const [title,facts] of cases){
  const n=headings.find(s=>s.slice(s.indexOf(" ")+1)===title)?.split(" ")[0];
  const args=["--section",n,revision],passage=skillExcerpt(body,"show",args);
  const tokens=await cost(listRequest,outline,fullRequest+" "+args.join(" "),passage);
  results.push({title,fullFacts:facts.filter(f=>body.includes(f)).length,total:facts.length,prefixFacts:facts.filter(f=>prefix.includes(f)).length,sectionFacts:tokens<=cap?facts.filter(f=>passage.includes(f)).length:0,sectionPathTokens:tokens});
}
console.log(JSON.stringify({id,revision,cap,fullBody:await countTokens(body),fullPath:await cost(fullRequest,body),prefixPath:await cost(fullRequest,prefix),results},null,2));
