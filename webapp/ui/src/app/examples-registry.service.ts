import { Injectable } from '@angular/core';

// Puente entre la página de Examples y el módulo destino: como cada ruta destruye/crea su
// componente, no alcanza con un @Output — se deja el payload acá, taggeado con la ruta destino, y
// el componente que arranca en esa ruta lo "consume" (lee + borra) en su propio ngOnInit.
@Injectable({ providedIn: 'root' })
export class ExamplesRegistry {
  private pending?: { module: string; data: any };

  setPending(module: string, data: any): void {
    this.pending = { module, data };
  }

  // Devuelve el payload solo si corresponde a ESTE módulo, y lo borra (para no reaplicarlo si el
  // usuario vuelve a entrar a la misma ruta sin pasar de nuevo por Examples).
  consumePending(module: string): any | undefined {
    if (this.pending?.module !== module) return undefined;
    const data = this.pending.data;
    this.pending = undefined;
    return data;
  }

  clear(): void {
    this.pending = undefined;
  }
}
