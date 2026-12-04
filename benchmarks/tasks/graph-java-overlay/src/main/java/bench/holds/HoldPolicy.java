package bench.holds;

public interface HoldPolicy {
    int reserve(int available, int requested);
}
