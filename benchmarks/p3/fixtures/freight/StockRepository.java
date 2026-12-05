package bench;

import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Repository;

@Repository
public class StockRepository {
    public record Parcel(String zone, long grams, long centsPerKilo, boolean cancelled) {}
    private final Map<String, List<Parcel>> entries;

    public StockRepository() { this(Map.of()); }
    public StockRepository(Map<String, List<Parcel>> entries) { this.entries = Map.copyOf(entries); }
    public List<Parcel> find(String id) { return entries.get(id); }
}
