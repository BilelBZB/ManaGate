package bench;

import java.util.List;
import org.springframework.stereotype.Service;

@Service
public class StockService {
    public record Quote(long cents, int zones) {}

    public Quote quote(List<StockRepository.Parcel> rows) {
        return new Quote(rows.stream().mapToLong(p -> p.grams() / 1000 * p.centsPerKilo()).sum(), rows.size());
    }
}
