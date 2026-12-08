import { useEffect, useMemo, useState } from 'react';
import { bestWithDelta } from '../../workout/domain/dashboard';
import { groupSets } from '../../workout/domain/sets';
import { exerciseRecords, exerciseSeries, exercisesByUsage, weeklyVolume } from '../../workout/domain/stats';
import type { SetEntry, Unit } from '../../workout/domain/types';
import { buildCatalog, rankCatalog } from '../../workout/domain/catalog';
import { kgToLb, normalizeName, toKg } from '../../workout/domain/units';
import { fmtDate, fmtNum } from '../format';
import { useServices } from '../services';
import { useToday } from '../useToday';
import { TrendGlyph } from '../shared/TrendGlyph';
import { ExercisePicker } from '../shared/ExercisePicker';
import { ChevronDownIcon } from '../shared/icons';
import { Segmented } from '../shared/Segmented';
import { UNITS } from '../log/SetForm';
import { BarChart, LineChart } from './charts';

const HERO_LABEL = { e1rm: 'Mejor 1RM estimado', weight: 'Más pesado', reps: 'Más repeticiones en una serie' } as const;

const SCOPES = [
  { value: 'exercise' as const, label: 'Este ejercicio' },
  { value: 'all' as const, label: 'Todos los ejercicios' },
];

/** Container: loads every set once, derives all series/records with the domain stats functions. */
export function ProgressScreen({ active, dataVersion }: { active: boolean; dataVersion: number }) {
  const { ports } = useServices();
  const [sets, setSets] = useState<SetEntry[] | null>(null);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [exercise, setExercise] = useState<string | undefined>();
  const [picking, setPicking] = useState(false);
  const [unit, setUnit] = useState<Unit>('kg');
  const [scope, setScope] = useState<'exercise' | 'all'>('exercise');
  const today = useToday();

  // Reloads when the tab is shown again and when sync changed local data; the chosen exercise is kept.
  useEffect(() => {
    if (!active) return;
    let live = true;
    void Promise.all([ports.sets.listAll(), ports.templates.list()]).then(([all, templates]) => {
      if (!live) return;
      setSets(all);
      setCatalog(rankCatalog(buildCatalog(templates, all), all));
      setExercise((chosen) => chosen ?? exercisesByUsage(all)[0]);
    });
    return () => {
      live = false;
    };
  }, [ports, active, dataVersion]);

  const conv = (kg: number) => (unit === 'kg' ? kg : kgToLb(kg));
  const series = useMemo(() => (sets && exercise ? exerciseSeries(sets, exercise) : []), [sets, exercise]);
  const records = useMemo(() => (sets && exercise ? exerciseRecords(sets, exercise) : undefined), [sets, exercise]);
  const volume = useMemo(() => (sets ? weeklyVolume(sets, scope === 'exercise' ? exercise : undefined).slice(-12) : []), [sets, exercise, scope]);

  if (!sets) return <p className="muted pad">Cargando…</p>;
  if (!exercise) {
    return (
      <div className="screen">
        <header className="screen-head">
          <h1>Progreso</h1>
        </header>
        <p className="empty">Registrá unas series para ver tu progreso.</p>
      </div>
    );
  }

  const u = unit;
  const shown = (kg: number) => fmtNum(+conv(kg).toFixed(1));
  // Bodyweight exercises (every set at weight 0) have no weight to chart: reps tell the story.
  const weighted = series.some((s) => s.topWeightKg > 0);
  // The one number that sums the exercise up: best estimated 1RM, top weight when no session can
  // give an estimate (all high-rep sets), most reps for bodyweight.
  const metric = !weighted ? 'reps' : series.some((s) => s.e1rmKg !== null) ? 'e1rm' : 'weight';
  const best = bestWithDelta(
    series.map((s) => ({ date: s.date, value: metric === 'reps' ? s.topReps : metric === 'e1rm' ? s.e1rmKg : s.topWeightKg })),
    today,
  );
  const amount = (v: number) => (metric === 'reps' ? fmtNum(v) : shown(v));
  /** The drops that followed a record set, if it was a drop set: " → 57.5 × 6 → 45 × 6". */
  const dropsAfter = (id: string) => {
    const main = sets.find((s) => s.id === id);
    if (!main) return '';
    const day = sets.filter((s) => s.date === main.date && normalizeName(s.exercise) === normalizeName(main.exercise));
    const drops = groupSets(day).find((g) => g.main.id === id)?.drops ?? [];
    return drops.map((d) => ` → ${shown(toKg(d.weight, d.unit))} × ${d.reps}`).join('');
  };
  const change = best?.change;
  // The set behind the hero number, shown under it so the Records group does not repeat it.
  const heroSource =
    metric === 'e1rm' && records?.bestE1rm
      ? `${shown(records.bestE1rm.weightKg)} × ${records.bestE1rm.reps}${dropsAfter(records.bestE1rm.id)} · ${fmtDate(records.bestE1rm.date)}`
      : metric === 'weight' && records?.heaviest
        ? `× ${records.heaviest.reps}${dropsAfter(records.heaviest.id)} · ${fmtDate(records.heaviest.date)}`
        : metric === 'reps' && records?.mostReps
          ? fmtDate(records.mostReps.date)
          : undefined;
  // Records other than the hero's own metric, at most two (the group is a two-cell row).
  const otherRecords = [
    metric !== 'e1rm' && records?.bestE1rm && (
      <div className="stat" key="e1rm">
        <span className="stat-label">Mejor 1RM est.</span>
        <span className="stat-value">
          {shown(records.bestE1rm.e1rmKg)}
          <small>{u}</small>
        </span>
        <span className="stat-meta">
          {shown(records.bestE1rm.weightKg)} × {records.bestE1rm.reps}
          {dropsAfter(records.bestE1rm.id)} · {fmtDate(records.bestE1rm.date)}
        </span>
      </div>
    ),
    metric !== 'weight' && records?.heaviest && (
      <div className="stat" key="heaviest">
        <span className="stat-label">Más pesado</span>
        <span className="stat-value">
          {shown(records.heaviest.weightKg)}
          <small>{u}</small>
        </span>
        <span className="stat-meta">
          × {records.heaviest.reps}
          {dropsAfter(records.heaviest.id)} · {fmtDate(records.heaviest.date)}
        </span>
      </div>
    ),
    metric !== 'reps' && records?.mostReps && (
      <div className="stat" key="reps">
        <span className="stat-label">Más repeticiones</span>
        <span className="stat-value">{records.mostReps.reps}</span>
        <span className="stat-meta">
          {records.mostReps.weightKg > 0 ? `${shown(records.mostReps.weightKg)}${u} · ` : ''}
          {fmtDate(records.mostReps.date)}
        </span>
      </div>
    ),
  ]
    .filter(Boolean)
    .slice(0, 2);
  return (
    <div className="screen">
      <header className="screen-head">
        <h1>Progreso</h1>
      </header>
      <div className="screen-bar">
        <button type="button" className="exercise-pick" aria-label={`Ejercicio: ${exercise}. Cambiar`} onClick={() => setPicking(true)}>
          <span className="exercise-pick-name">{exercise}</span>
          <ChevronDownIcon size={18} />
        </button>
        <Segmented small label="Unidad" options={UNITS} value={unit} onChange={setUnit} />
      </div>

      {series.length === 0 && <p className="empty">Todavía no registraste series de {exercise}.</p>}

      {best && (
        <section className="hero progress-hero" aria-label="Mejor marca">
          <span className="hero-label">
            {HERO_LABEL[metric]} {metric !== 'weight' && <span className="pr-badge">PR</span>}
          </span>
          <span className="progress-hero-value">
            {amount(best.current)}
            {metric !== 'reps' && <small>{u}</small>}
          </span>
          {heroSource && <span className="stat-meta">{heroSource}</span>}
          {change !== undefined && (
            <span className={`hero-delta trend-${change > 0 ? 'up' : 'flat'}`}>
              <TrendGlyph trend={change > 0 ? 'up' : 'flat'} size={14} />
              {change > 0 ? `${amount(change)}${metric === 'reps' ? ' reps' : ` ${u}`} en 4 semanas` : 'Sin cambios en 4 semanas'}
            </span>
          )}
        </section>
      )}

      {otherRecords.length > 0 && (
        <section className="section">
          <h2 className="section-label">Récords</h2>
          <div className="group stats">{otherRecords}</div>
        </section>
      )}

      {series.length > 0 && weighted && (
        <section className="section">
          <h2 className="section-label">Fuerza en el tiempo</h2>
          <div className="group chart-group">
            <div className="legend">
              <span className="legend-item s1">Peso máximo</span>
              <span className="legend-item s2">1RM est.</span>
              <span className="legend-unit">{u}</span>
            </div>
            <LineChart
              key={exercise}
              ariaLabel={`Peso máximo y 1RM estimado por sesión de ${exercise}`}
              labels={series.map((s) => fmtDate(s.date))}
              unit={u}
              series={[
                { name: 'Est. 1RM', className: 'series-2', values: series.map((s) => (s.e1rmKg === null ? null : conv(s.e1rmKg))) },
                { name: 'Peso máximo', className: 'series-1', values: series.map((s) => conv(s.topWeightKg)) },
              ]}
            />
          </div>
        </section>
      )}

      {series.length > 0 && !weighted && (
        <section className="section">
          <h2 className="section-label">Repeticiones en el tiempo</h2>
          <div className="group chart-group">
            <div className="legend">
              <span className="legend-item s1">Más repeticiones en una serie</span>
            </div>
            <LineChart
              key={exercise}
              ariaLabel={`Más repeticiones en una serie por sesión de ${exercise}`}
              labels={series.map((s) => fmtDate(s.date))}
              series={[{ name: 'Repeticiones', className: 'series-1', values: series.map((s) => s.topReps) }]}
            />
          </div>
        </section>
      )}

      {records && records.repsAtWeight.length > 0 && (
        <section className="section">
          <h2 className="section-label">Más repeticiones con un peso</h2>
          <dl className="group kv-list">
            {records.repsAtWeight.slice(0, 6).map((r) => (
              <div className="kv" key={`${r.unit}${r.weight}`}>
                <dt>
                  {fmtNum(r.weight)}
                  {r.unit} × {r.reps}
                </dt>
                <dd>{fmtDate(r.date)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {(series.length > 0 || scope === 'all') && (
        <section className="section">
          <h2 className="section-label">Volumen semanal</h2>
          <Segmented small label="Alcance del volumen" options={SCOPES} value={scope} onChange={setScope} />
          <div className="group chart-group">
            {volume.some((v) => v.volumeKg > 0) ? (
              <BarChart ariaLabel="Volumen de entrenamiento semanal" labels={volume.map((v) => fmtDate(v.weekStart))} values={volume.map((v) => conv(v.volumeKg))} />
            ) : (
              <p className="empty">Todavía no hay volumen con peso.</p>
            )}
          </div>
          <p className="section-note">
            {u} × reps · últimas {volume.length} semanas · las semanas empiezan el lunes
          </p>
        </section>
      )}

      {picking && (
        <ExercisePicker
          title="Ejercicio"
          catalog={catalog}
          allowCreate={false}
          onPick={(name) => {
            setExercise(name);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}
