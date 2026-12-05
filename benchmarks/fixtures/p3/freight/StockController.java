package bench;

import org.springframework.web.bind.annotation.*;

@RestController
public class StockController {
    private final StockRepository repository;
    private final StockService service;

    public StockController(StockRepository repository, StockService service) {
        this.repository = repository;
        this.service = service;
    }

    @GetMapping("/api/freight/{id}")
    public StockService.Quote lookup(@PathVariable String id) {
        var rows = repository.find(id);
        return service.quote(rows == null ? java.util.List.of() : rows);
    }
}
