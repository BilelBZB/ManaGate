package bench;

import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class PublicContractTest {
    @Test void boundary() {
        var r=new StockService().duration(List.of(new StockRepository.Window(0,20,true)),8,12);
        assertEquals(4L,r.minutes(),"P3_PUBLIC_downtime");
    }
}
