package bench.holds;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/holds")
public class HoldController {
    private final HoldPolicy policy;

    public HoldController(HoldPolicy policy) {
        this.policy = policy;
    }

    @GetMapping("/preview")
    public int preview(@RequestParam int available, @RequestParam int requested) {
        return policy.reserve(available, requested);
    }
}
