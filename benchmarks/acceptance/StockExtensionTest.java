package bench;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class StockExtensionTest {
    @ParameterizedTest
    @CsvSource({"10,3,7,false", "2,5,0,true", "0,0,0,false", "5,5,0,false"})
    void exposesBackordersAndKeepsAvailability(int onHand, int reserved, int expected, boolean backordered) throws Exception {
        MockMvcBuilders.standaloneSetup(new StockController()).build()
            .perform(get("/api/stock").param("onHand", Integer.toString(onHand)).param("reserved", Integer.toString(reserved)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.available").value(expected))
            .andExpect(jsonPath("$.backordered").value(backordered));
    }
}
