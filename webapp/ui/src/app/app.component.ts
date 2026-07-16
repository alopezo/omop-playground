import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { AppState } from './app-state.service';
import { ExamplesRegistry } from './examples-registry.service';

@Component({
  selector: 'app-root',
  imports: [CommonModule, FormsModule, RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnInit {
  state = inject(AppState);
  private examplesRegistry = inject(ExamplesRegistry);
  ngOnInit(): void {
    this.state.init();
  }
  // Volver al home limpia el estado de trabajo: descarta cualquier ejemplo pendiente y navega a
  // Datasets (routerLink). Como cada ruta recrea su componente, las demás solapas quedan en blanco
  // al volver a entrar. El dataset activo se conserva (es una elección global, no estado de tab).
  goHome(): void {
    this.examplesRegistry.clear();
  }
}
