import {Component, Input} from "@angular/core";

@Component({selector:"bench-stock",standalone:true,template:"<output>{{ label }}</output>"})
export class StockComponent {
  @Input() available: number | null = null;

  get label(): string {
    return this.available ? String(this.available) : "Unknown";
  }
}
