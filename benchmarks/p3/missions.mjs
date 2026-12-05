/** Frozen, public fixture overlay. Both missions use the pinned Stock Spring POM and no Node dependencies. */
export const missions={
  allocation:{
    prompt:"Repair the Stock allocation endpoint. A SKU may occupy several bins. Only sellable bins contribute. A shortfall in one bin cannot consume available stock in another. Return available units and uncovered reserved units separately. Preserve the existing URL, response names and unknown-SKU 404. Totals must support values above the signed 32-bit range. Update only StockService.java and StockController.java in the bench package. Run the existing public Maven tests offline.",
    repo:`package bench;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Repository;
@Repository
public class StockRepository {
    public record Bin(long units, long reserved, boolean sellable) {}
    private final Map<String,List<Bin>> bins;
    public StockRepository() { this(Map.of("A",List.of(new Bin(8,2,true),new Bin(1,4,true)))); }
    public StockRepository(Map<String,List<Bin>> bins) { this.bins=Map.copyOf(bins); }
    public List<Bin> find(String id) { return bins.get(id); }
}`,
    service:`package bench;
import java.util.List;
import org.springframework.stereotype.Service;
@Service
public class StockService {
    public record Balance(long available, long uncovered) {}
    public Balance balance(List<StockRepository.Bin> bins) {
        long net=0;
        for(var bin:bins) net+=bin.units()-bin.reserved();
        return new Balance(net,0);
    }
}`,
    route:'@GetMapping("/api/stock/{id}")\n    public StockService.Balance lookup(@PathVariable String id) {\n        var rows=repository.find(id);\n        return service.balance(rows==null?java.util.List.of():rows);\n    }',
    publicTest:'var value=new StockService().balance(java.util.List.of(new StockRepository.Bin(1,4,true)));\n        assertEquals(0,value.available(),"P3_PUBLIC_allocation");'
  },
  inbound:{
    prompt:"Repair the Stock inbound projection. For a known SKU return confirmed inbound units due on or before the requested day. Each shipment ID contributes at most once using its latest revision, even if the latest revision cancels it or moves it beyond the cutoff. Keep endpoint, parameter names, wire fields and 404 for an unknown SKU. Ordering the source rows differently must not change the result. Update only StockService.java and StockController.java in the bench package. Run the public Maven tests offline.",
    repo:`package bench;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Repository;
@Repository
public class StockRepository {
    public record Shipment(String id,int revision,int day,long units,boolean confirmed) {}
    private final Map<String,List<Shipment>> rows;
    public StockRepository(){this(Map.of("A",List.of(new Shipment("IN",1,2,7,true))));}
    public StockRepository(Map<String,List<Shipment>> rows){this.rows=Map.copyOf(rows);}
    public List<Shipment> find(String id){return rows.get(id);}
}`,
    service:`package bench;
import java.util.List;
import org.springframework.stereotype.Service;
@Service
public class StockService {
    public record Projection(long incoming) {}
    public Projection project(List<StockRepository.Shipment> rows,int day){
        return new Projection(rows.stream().filter(s->s.day()<day).mapToLong(StockRepository.Shipment::units).sum());
    }
}`,
    route:'@GetMapping("/api/inbound/{id}")\n    public StockService.Projection lookup(@PathVariable String id,@RequestParam int day){\n        var rows=repository.find(id);\n        return service.project(rows==null?java.util.List.of():rows,day);\n    }',
    publicTest:'var value=new StockService().project(java.util.List.of(new StockRepository.Shipment("A",1,4,9,true)),4);\n        assertEquals(9,value.incoming(),"P3_PUBLIC_inbound");'
  }
};
export const allowed=["src/main/java/bench/StockController.java","src/main/java/bench/StockService.java"];
export function publicFiles(key){
  const m=missions[key];
  if(!Object.hasOwn(missions,key))throw Error("Unknown mission");
  return {
    [allowed[0]]:`package bench;
import org.springframework.web.bind.annotation.*;
@RestController
public class StockController {
    private final StockRepository repository;
    private final StockService service;
    public StockController(StockRepository repository, StockService service){this.repository=repository;this.service=service;}
    ${m.route}
}
`,[allowed[1]]:m.service+"\n","src/main/java/bench/StockRepository.java":m.repo+"\n",
    "src/test/java/bench/PublicContractTest.java":`package bench;
import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;
class PublicContractTest {
    @Test void boundary(){ ${m.publicTest} }
}
`
  };
}
