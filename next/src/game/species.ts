import type { Needs } from './utility';

export type SpeciesId = 'lynx' | 'rabbit' | 'fox' | 'wolf';
export type SpeciesKind = 'predator' | 'prey';

export interface SpeciesDef {
  id: SpeciesId;
  label: string;
  latin: string;
  kind: SpeciesKind;
  /** which atlas / spritesheet the renderer should use */
  atlas: 'lynx' | 'legacy';
  legacySprite?: 'lepus_capensis' | 'vulpes_vulpes' | 'canis_lupus';
  walkSpeed: number; // tiles / second
  runSpeed: number;
  stalkSpeed: number;
  detect: number; // tiles (predator)
  strikeRange: number; // tiles (predator)
  captureRange: number; // tiles (predator; old fox end-of-pounce capture is 2.3)
  accent: string;
}

export const SPECIES: Record<SpeciesId, SpeciesDef> = {
  lynx: {
    id: 'lynx', label: '欧亚猞猁', latin: 'Lynx lynx', kind: 'predator', atlas: 'lynx',
    walkSpeed: 2.46, runSpeed: 4.57, stalkSpeed: 0.625, detect: 11, strikeRange: 2.2, captureRange: 4.8, accent: '#b98b54',
  },
  rabbit: {
    id: 'rabbit', label: '草兔', latin: 'Lepus capensis', kind: 'prey', atlas: 'legacy', legacySprite: 'lepus_capensis',
    walkSpeed: 2.05, runSpeed: 4.25, stalkSpeed: 0.6, detect: 0, strikeRange: 0, captureRange: 0, accent: '#c7a178',
  },
  fox: {
    id: 'fox', label: '赤狐', latin: 'Vulpes vulpes', kind: 'predator', atlas: 'legacy', legacySprite: 'vulpes_vulpes',
    walkSpeed: 2.35, runSpeed: 4.9, stalkSpeed: 1.45, detect: 11, strikeRange: 2.9, captureRange: 2.3, accent: '#cf7a4f',
  },
  wolf: {
    id: 'wolf', label: '灰狼', latin: 'Canis lupus', kind: 'predator', atlas: 'legacy', legacySprite: 'canis_lupus',
    walkSpeed: 2.75, runSpeed: 5.1, stalkSpeed: 0.8, detect: 12.5, strikeRange: 2.4, captureRange: 5.0, accent: '#8b9aa5',
  },
};

export interface InitialEntity {
  id: string;
  species: SpeciesId;
  label: string;
  x: number;
  y: number;
  age: number; // seconds of life (old EcoWorld scale)
  needs: Needs;
  rank?: number; // wolves: lower is higher status (old rank 0 = alpha)
  sex?: 'M' | 'F';
  birthCooldown?: number;
}

/** Hand-placed opening diorama; deliberately deterministic (no randomness here). */
export const INITIAL_ENTITIES: InitialEntity[] = [
  { id: 'lynx', species: 'lynx', label: '欧亚猞猁', x: 23.4, y: 15.2, age: 720, needs: { energy: 70, water: 72, health: 100, stress: 0, stamina: 100 } },
  { id: 'rabbit-1', species: 'rabbit', label: '草兔 1', x: 28.6, y: 13.0, age: 500, needs: { energy: 72, water: 68, health: 100, stress: 0, stamina: 100 } },
  { id: 'rabbit-2', species: 'rabbit', label: '草兔 2', x: 39.0, y: 20.3, age: 520, needs: { energy: 68, water: 72, health: 100, stress: 0, stamina: 100 } },
  { id: 'rabbit-3', species: 'rabbit', label: '草兔 3', x: 47.5, y: 12.0, age: 460, needs: { energy: 76, water: 64, health: 100, stress: 0, stamina: 100 } },
  { id: 'fox', species: 'fox', label: '赤狐', x: 43.2, y: 26.0, age: 680, needs: { energy: 60, water: 75, health: 100, stress: 0, stamina: 100 } },
  { id: 'wolf', species: 'wolf', label: '灰狼', x: 51.0, y: 16.4, age: 780, needs: { energy: 62, water: 70, health: 100, stress: 0, stamina: 100 } },
];
