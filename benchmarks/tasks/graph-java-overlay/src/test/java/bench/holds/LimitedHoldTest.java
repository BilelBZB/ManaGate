package bench.holds;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class LimitedHoldTest {
    @Test void capsReservation() {
        assertEquals(2, new LimitedHold().reserve(2, 4));
    }
    @Test void rejectsNegativeRequest() {
        assertThrows(IllegalArgumentException.class, () -> new LimitedHold().reserve(2, -1));
    }
}
