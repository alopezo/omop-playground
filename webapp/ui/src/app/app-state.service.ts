import { Injectable, inject } from '@angular/core';
import { Subject } from 'rxjs';
import { ApiService, Dataset, ConceptSetSummary } from './api.service';

// Estado compartido entre vistas ruteadas: datasets, dataset activo, concept sets.
// Vive en el root injector, así persiste al navegar entre rutas.
const SELECTED_DATASET_KEY = 'omop.selectedDataset';

@Injectable({ providedIn: 'root' })
export class AppState {
  private api = inject(ApiService);

  datasets: Dataset[] = [];
  savedSets: ConceptSetSummary[] = [];
  private loaded = false;

  // Emite cada vez que cambia el dataset activo — para vistas que necesitan reaccionar (ej. Longitudinal
  // reajustando su rango de fechas) incluso si no fueron las que dispararon el cambio.
  datasetChange$ = new Subject<string | undefined>();

  private _selectedDataset = localStorage.getItem(SELECTED_DATASET_KEY) ?? undefined;
  get selectedDataset(): string | undefined { return this._selectedDataset; }
  set selectedDataset(v: string | undefined) {
    if (v === this._selectedDataset) return;
    this._selectedDataset = v;
    if (v) localStorage.setItem(SELECTED_DATASET_KEY, v);
    else localStorage.removeItem(SELECTED_DATASET_KEY);
    this.datasetChange$.next(v);
  }

  init(): void {
    if (this.loaded) return;
    this.loaded = true;
    this.api.getDatasets().subscribe((d) => {
      this.datasets = d;
      if (!this.selectedDataset || !d.some((x) => x.key === this.selectedDataset)) {
        this.selectedDataset = d[0]?.key;
      }
    });
    this.refreshSets();
  }

  refreshSets(): void {
    this.api.listConceptSets().subscribe((s) => {
      this.savedSets = [...s].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    });
  }
}
