import type { Task, TaskCategory } from './types';

/** Categorías de tareas (especificación v1.0), en el orden en que se muestran. */
export const TASK_CATEGORIES: { value: TaskCategory; label: string }[] = [
  { value: 'casa', label: 'Casa' }, { value: 'cocina', label: 'Cocina' }, { value: 'ropa', label: 'Ropa' },
  { value: 'limpieza', label: 'Limpieza' }, { value: 'mascotas', label: 'Mascotas' }, { value: 'estudios', label: 'Estudios' },
  { value: 'jardin', label: 'Jardín' }, { value: 'compras', label: 'Compras' }, { value: 'otros', label: 'Otros' },
];
export const categoryLabel = (c: TaskCategory | null | undefined) => TASK_CATEGORIES.find((x) => x.value === c)?.label ?? null;

/** Plantillas de tareas comunes (P5): rellenan el formulario; luego se elige a quién y se ajusta lo que haga falta. */
export interface TaskTemplate {
  title: string;
  icon: string;
  difficulty: 'easy' | 'medium' | 'hard';
  points: number;
  recurrence: Task['recurrence'];
  weekdays: number[];
  category: TaskCategory;
}

export const TASK_TEMPLATES: TaskTemplate[] = [
  { title: 'Hacer la cama', icon: '🛏️', difficulty: 'easy', points: 10, recurrence: 'daily', weekdays: [], category: 'casa' },
  { title: 'Poner y quitar la mesa', icon: '🍽️', difficulty: 'easy', points: 10, recurrence: 'daily', weekdays: [], category: 'cocina' },
  { title: 'Lavarse los dientes', icon: '🪥', difficulty: 'easy', points: 5, recurrence: 'daily', weekdays: [], category: 'otros' },
  { title: 'Preparar la mochila', icon: '🎒', difficulty: 'easy', points: 10, recurrence: 'daily', weekdays: [1, 2, 3, 4, 5], category: 'estudios' },
  { title: 'Hacer los deberes', icon: '📚', difficulty: 'medium', points: 20, recurrence: 'daily', weekdays: [1, 2, 3, 4, 5], category: 'estudios' },
  { title: 'Recoger la habitación', icon: '🧸', difficulty: 'medium', points: 20, recurrence: 'weekly', weekdays: [3, 6], category: 'limpieza' },
  { title: 'Sacar la basura', icon: '🗑️', difficulty: 'easy', points: 10, recurrence: 'weekly', weekdays: [1, 4], category: 'limpieza' },
  { title: 'Dar de comer a la mascota', icon: '🐕', difficulty: 'easy', points: 10, recurrence: 'daily', weekdays: [], category: 'mascotas' },
  { title: 'Doblar y guardar la ropa', icon: '👕', difficulty: 'medium', points: 20, recurrence: 'weekly', weekdays: [6], category: 'ropa' },
  { title: 'Regar las plantas', icon: '🪴', difficulty: 'easy', points: 10, recurrence: 'weekly', weekdays: [7], category: 'jardin' },
  { title: 'Ayudar a hacer la compra', icon: '🛒', difficulty: 'medium', points: 20, recurrence: 'as_needed', weekdays: [], category: 'compras' },
  { title: 'Lavar el coche', icon: '🚗', difficulty: 'hard', points: 40, recurrence: 'as_needed', weekdays: [], category: 'casa' },
];
