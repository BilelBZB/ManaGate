import assert from "node:assert/strict";
import {StockComponent} from "./dist/stock.component.js";
assert.ok(StockComponent.ɵcmp,"Angular component metadata missing");
const component=new StockComponent();
for(const [available,label] of [[null,"Unknown"],[3,"3"],[0,"0"]]){
  component.available=available;
  assert.equal(component.label,label);
}
console.log("PASS angular compilation and 3 label assertions");
