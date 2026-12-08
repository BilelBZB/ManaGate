import { BehaviorSubject } from 'rxjs';
export class U {
  private subj = new BehaviorSubject<string | null>(null);
  public cur = this.subj.asObservable();
  public auth = this.cur.pipe();
}
export class D {
  constructor(private readonly u: U) {}
  go(): void {
    this.u.auth.pipe().subscribe({
      next: v => v,
    });
  }
}
