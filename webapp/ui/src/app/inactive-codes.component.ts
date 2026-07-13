import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { InactiveCode } from './api.service';

// Códigos ya inactivos que "pegan" en alguno de los criterios de INCLUSIÓN usados para armar
// la cohorte (no en exclusiones — ahí siempre daría cero, es un NOT EXISTS) — normal en una ETL
// incremental: el dato se cargó cuando el código todavía era válido, y la terminología se
// actualizó después. Agrupado por criterio (no por dominio, como TopCodesGridComponent), porque
// lo relevante acá es "¿cuál de mis criterios está usando en parte una variante retirada?".
@Component({
  selector: 'app-inactive-codes',
  imports: [CommonModule],
  template: `
    <h3>{{ title }}</h3>
    <p class="hint" *ngIf="totalPatients">
      {{ affectedPatients | number }} of {{ totalPatients | number }} patients ({{ pct() }}%) matched at least one
      inclusion criterion through a since-retired code — expected for incrementally-loaded data as terminologies
      get updated after the fact.
    </p>
    <ng-container *ngIf="grouped().length; else noneFound">
      <div class="top-codes-grid">
        <div class="top-codes-col" *ngFor="let g of grouped()">
          <h4>{{ g.criterionName }}</h4>
          <ol>
            <li
              *ngFor="let c of g.codes"
              class="tooltip-host"
              [attr.data-tooltip]="c.vocabularyId + ' · ' + c.conceptCode + ' · ' + (c.invalidReason === 'D' ? 'deprecated' : 'updated')"
            >
              <span class="tc-name">{{ c.conceptName }}<span class="ic-repl" *ngIf="c.replacementConceptName"> → {{ c.replacementConceptName }}</span></span>
              <span class="tc-count">{{ c.count | number }}</span>
            </li>
          </ol>
        </div>
      </div>
    </ng-container>
    <ng-template #noneFound><p class="hint">No inactive codes found in your inclusion criteria.</p></ng-template>
  `,
  styles: `
    h3 { margin: 1.25rem 0 0.25rem; font-size: 0.85rem; color: #6b7280; text-transform: uppercase; letter-spacing: 0.03em; }
    .ic-repl { color: #6b7280; font-size: 0.78rem; }
  `,
})
export class InactiveCodesComponent {
  @Input() inactiveCodes: InactiveCode[] = [];
  @Input() affectedPatients = 0;
  @Input() totalPatients = 0;
  @Input() title = 'Inactive codes in your criteria';

  grouped(): { criterionName: string; codes: InactiveCode[] }[] {
    const byName = new Map<string, InactiveCode[]>();
    for (const c of this.inactiveCodes) {
      if (!byName.has(c.criterionName)) byName.set(c.criterionName, []);
      byName.get(c.criterionName)!.push(c);
    }
    return [...byName.entries()].map(([criterionName, codes]) => ({ criterionName, codes }));
  }

  pct(): string {
    return this.totalPatients ? ((this.affectedPatients / this.totalPatients) * 100).toFixed(1) : '0';
  }
}
