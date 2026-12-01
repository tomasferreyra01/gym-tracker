import type { DayTemplate } from './types';

export const DEFAULT_TEMPLATES: DayTemplate[] = [
  {
    dayKey: 'mon',
    title: 'PUSH',
    exercises: [
      'Press plano',
      'Press inclinado mancuernas',
      'Press militar mancuernas',
      'Aperturas / cruce en polea',
      'Vuelos sentado (deltoides post.)',
      'Press francés barra W',
      'Tríceps barra W',
      'Abs',
    ],
  },
  {
    dayKey: 'tue',
    title: 'PULL',
    exercises: [
      'Pull over',
      'Jalón agarre neutro',
      'Remo gironda',
      'Remo T',
      'Vuelos posteriores',
      'Curl martillo',
      'Curl inclinado mancuernas',
      'Dominadas con lastre',
    ],
  },
  {
    dayKey: 'wed',
    title: 'SQUAT',
    exercises: [
      'Sentadilla libre',
      'Prensa',
      'Extensiones cuádriceps',
      'Sillón isquios',
      'Aductor',
      'Gemelos',
      'Elevaciones laterales unilateral sentado',
      'Abs',
    ],
  },
  {
    dayKey: 'thu',
    title: 'UPPER',
    exercises: [
      'Press inclinado con barra',
      'Remo libre',
      'Jalón unilateral',
      'Aperturas polea',
      'Tríceps en polea trasnuca',
      'Francés sentado',
      'Curl de bíceps',
      'Bíceps en polea',
      'Abs',
    ],
  },
  {
    dayKey: 'fri',
    title: 'HAMSTRING',
    exercises: [
      'Curl femoral',
      'Peso muerto',
      'Sillón cuádriceps',
      'Abductor',
      'Elevaciones laterales en polea',
      'Gemelos',
    ],
  },
];
