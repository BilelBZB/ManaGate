package bench;

import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Repository;

@Repository
public class StockRepository {
    public record Window(long start, long end, boolean approved) {}
    private final Map<String, List<Window>> entries;

    public StockRepository() { this(Map.of()); }
    public StockRepository(Map<String, List<Window>> entries) { this.entries = Map.copyOf(entries); }
    public List<Window> find(String id) { return entries.get(id); }
}
