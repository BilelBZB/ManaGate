import { Observable } from 'rxjs';
export class S { isAuth!: Observable<boolean>; }
export class C {
  constructor(private s: S) {}
  go(): void {
    this.s.isAuth.pipe().subscribe({
      next: v => v,
      error: () => undefined,
    });
    const o: any = 1;
    o.subscribe({ next: 1 });
  }
}
