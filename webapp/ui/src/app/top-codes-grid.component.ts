import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TopCode } from './api.service';

// Grid reutilizable de "top 10 códigos por dominio" — usado en el dashboard de Datasets y en el
// resultado de Cohorts. Flow layout: hasta 5 columnas, bajan de a una si no entran (ver
// .top-codes-grid en styles.css). Tooltip propio (no title nativo) con vocabulario + código.
@Component({
  selector: 'app-top-codes-grid',
  imports: [CommonModule],
  template: `
    <h3>{{ title }}</h3>
    <div class="top-codes-grid">
      <div class="top-codes-col" *ngFor="let d of topCodes | keyvalue">
        <h4>{{ d.key }}</h4>
        <ol *ngIf="d.value.length; else noCodes">
          <li *ngFor="let c of d.value" class="tooltip-host" [attr.data-tooltip]="c.vocabularyId + ' · ' + c.conceptCode">
            <span class="tc-name">{{ c.conceptName }}</span><span class="tc-count">{{ c.count | number }}</span>
          </li>
        </ol>
        <ng-template #noCodes><p class="hint">No data.</p></ng-template>
      </div>
    </div>
  `,
  // Margen propio en el h3: no depende de que el panel contenedor tenga la clase .ds-summary
  // (que es la que le da ese espaciado en Datasets) — así se ve bien también en Cohorts.
  styles: `
    h3 { margin: 1.25rem 0 0.25rem; font-size: 0.85rem; color: #6b7280; text-transform: uppercase; letter-spacing: 0.03em; }
  `,
})
export class TopCodesGridComponent {
  @Input() topCodes: Record<string, TopCode[]> = {};
  @Input() title = 'Top 10 codes per domain';
}
