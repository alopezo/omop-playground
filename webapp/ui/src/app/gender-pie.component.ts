import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { GenderCount } from './api.service';

// "By gender" reutilizable: filas etiqueta+cantidad con un punto de color, y debajo un pie chart
// en CSS puro (conic-gradient) — mismo look en el dashboard de Datasets y en Cohorts.
@Component({
  selector: 'app-gender-pie',
  imports: [CommonModule],
  template: `
    <h4>By gender</h4>
    <div *ngFor="let g of counts" class="grow">
      <span class="lbl"><span class="dot" [style.background]="genderColor(g.gender)"></span>{{ g.gender }}</span>
      <span class="num">{{ g.n | number }}</span>
    </div>
    <div class="gender-pie" [style.background]="pieBackground()"></div>
  `,
})
export class GenderPieComponent {
  @Input() counts: GenderCount[] = [];

  genderColor(gender: string): string {
    return gender === 'Female' ? '#c0392b' : gender === 'Male' ? '#2980b9' : '#7f8c8d';
  }

  pieBackground(): string {
    const total = this.counts.reduce((sum, g) => sum + g.n, 0);
    if (!total) return '#eef2f7';
    let acc = 0;
    const stops = this.counts.map((g) => {
      const start = (acc / total) * 100;
      acc += g.n;
      const end = (acc / total) * 100;
      return `${this.genderColor(g.gender)} ${start}% ${end}%`;
    });
    return `conic-gradient(${stops.join(', ')})`;
  }
}
