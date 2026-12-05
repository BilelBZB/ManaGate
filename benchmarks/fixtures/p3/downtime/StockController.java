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

    @GetMapping("/api/maintenance/{id}")
    public StockService.Downtime lookup(@PathVariable String id, @RequestParam long from, @RequestParam long to) {
        var rows = repository.find(id);
        return service.duration(rows == null ? java.util.List.of() : rows, from, to);
    }
}
