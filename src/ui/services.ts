import { createContext, useContext } from 'react';
import { createWorkoutService, type WorkoutService } from '../workout/application/workoutService';
import type { Ports } from '../workout/application/ports';
import { openGymDb } from '../workout/infrastructure/db';
import { createIdbPorts } from '../workout/infrastructure/idbRepositories';

export interface Services {
  ports: Ports;
  workout: WorkoutService;
}

/** Composition root: the only place that wires IndexedDB adapters to the application layer. */
export async function createServices(): Promise<Services> {
  const db = await openGymDb();
  const ports = createIdbPorts(db);
  return { ports, workout: createWorkoutService(ports) };
}

export const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const s = useContext(ServicesContext);
  if (!s) throw new Error('ServicesContext missing');
  return s;
}
