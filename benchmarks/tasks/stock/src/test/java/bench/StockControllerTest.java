package bench;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class StockControllerTest {
    @ParameterizedTest
    @CsvSource({"10,3,7", "2,5,0", "0,0,0","5,5,0"})
    void exposesNonNegativeAvailability(int onHand, int reserved, int expected) throws Exception {
        MockMvcBuilders.standaloneSetup(new StockController()).build()
            .perform(get("/api/stock").param("onHand", Integer.toString(onHand)).param("reserved", Integer.toString(reserved)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.available").value(expected));
    }
}
