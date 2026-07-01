import { Routes } from '@angular/router';
import { DatasetsComponent } from './datasets.component';
import { ExamplesPageComponent } from './examples-page.component';
import { ConceptSetsComponent } from './concept-sets.component';
import { CohortsComponent } from './cohorts.component';
import { GroupComparisonComponent } from './group-comparison.component';
import { LongitudinalComponent } from './longitudinal.component';
import { TreatmentEffectComponent } from './treatment-effect.component';

export const routes: Routes = [
  { path: '', redirectTo: 'datasets', pathMatch: 'full' },
  { path: 'datasets', component: DatasetsComponent },
  { path: 'examples', component: ExamplesPageComponent },
  { path: 'conceptsets', component: ConceptSetsComponent },
  { path: 'cohorts', component: CohortsComponent },
  { path: 'group-comparison', component: GroupComparisonComponent },
  { path: 'treatment-effect', component: TreatmentEffectComponent },
  { path: 'longitudinal', component: LongitudinalComponent },
  { path: '**', redirectTo: 'datasets' },
];
