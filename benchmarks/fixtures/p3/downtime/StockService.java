package bench;

import java.util.List;
import org.springframework.stereotype.Service;

@Service
public class StockService {
    public record Downtime(long minutes) {}

    public Downtime duration(List<StockRepository.Window> rows, long from, long to) {
        return new Downtime(rows.stream().mapToLong(w -> w.end() - w.start()).sum());
    }
}
