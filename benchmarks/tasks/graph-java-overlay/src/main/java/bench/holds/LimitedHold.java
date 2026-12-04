package bench.holds;

import org.springframework.stereotype.Service;

@Service
public class LimitedHold implements HoldPolicy {
    @Override
    public int reserve(int available, int requested) {
        if (requested < 0) throw new IllegalArgumentException("negative request");
        return Math.min(available, requested);
    }
}
