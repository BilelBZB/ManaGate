package bench;

import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class PublicContractTest {
    @Test void boundary() {
        var r=new StockService().quote(List.of(new StockRepository.Parcel("X",1001,20,false)));
        assertEquals(215L,r.cents(),"P3_PUBLIC_freight");
    }
}
