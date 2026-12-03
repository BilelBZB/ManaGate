package bench;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class StockController {
    public record Availability(int available) {}

    @GetMapping("/api/stock")
    public Availability availability(@RequestParam int onHand, @RequestParam int reserved) {
        return new Availability(onHand - reserved);
    }
}
